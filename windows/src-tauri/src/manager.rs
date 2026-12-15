use crate::activity;
use crate::crypto_backup::{
  decrypt_backup_envelope, encrypt_backup_payload, extract_email_hint_from_cookies,
  format_cookies_export, is_muse_allowed_cookie_domain, normalize_account_proxy,
  parse_cookie_input, parse_legacy_chrome_export, pull_encrypted_webdav, push_encrypted_webdav,
  summarize_cookie_expiry, test_proxy_connection, test_webdav_connection,
};
use crate::group_engine::{
  build_group_member_prompt, build_review_stage_instruction, evaluate_account_quota,
  execute_local_cli_turn, execute_openai_api_turn, execute_plugin_webhook, parse_at_mentions,
  parse_skill_markdown, scan_local_skills_directory, serialize_skill_markdown,
  slugify_skill_name, summarize_latest_round, validate_custom_plugin_manifest, AccountQuotaEval,
  EligibleMember,
};
use crate::models::{
  ensure_builtin_plugins, generate_random_hex, generate_relay_e2ee_key, load_store,
  merge_site_adapters, now_ms, resolve_adapter_for_host, save_store_atomic, AccountBotState,
  AccountPageError, BackupPayload, CookieSpec, DownloadItemRecord, ExternalAgentRecord,
  GroupChatMessage, GroupChatRecord, GroupMemberRole, GroupSharedSkill, ManagerSnapshot, MemberKey,
  clean_workspace_id_list, normalize_workspace_folder, normalize_workspace_icon,
  normalize_workspace_section, normalize_workspace_url, MuseAccountRecord, MuseStoreFile,
  PendingCliConfirmation,
  PluginSlashCommand, QuickPromptRecord, WorkspaceRecord,
  QuotaDetail, RelayState, StoreKeyMaterial,
  SiteAdapterConfig, SiteAdaptersSnapshot, SkillRecord, SyncImportSummary, UpdateState,
  WebDavConfig,
};
use crate::muse_scripts;
use crate::notify::{self, ToastAction};
use crate::updater::{download_and_launch_windows_installer, fetch_latest_github_release};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet, VecDeque};
use std::fs;
use std::future::Future;
use std::path::PathBuf;
use std::pin::Pin;
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, LogicalPosition, LogicalSize, Manager};
use tokio::sync::Mutex;
use url::Url;

const SIDEBAR_WIDTH: f64 = 284.0;
const TOP_BAR_HEIGHT: f64 = 44.0;
const ACCOUNT_SUBBAR_HEIGHT: f64 = 78.0;
const MAX_WARM_VIEWS: usize = 8;
const AUTO_ROUTE_COOLDOWN_MS: i64 = 45_000;
/// Batas waktu menunggu konfirmasi desktop untuk eksekusi CLI; lewat = ditolak.
const CLI_CONFIRM_TIMEOUT_SECS: u64 = 300;
/// Poll balasan anggota grup: 1334 x 450ms ≈ 10 menit. Tugas Muse bisa
/// jauh lebih lama dari batas lama (±3 menit); balasan yang datang setelah
/// poll berhenti tertinggal di chat pribadi dan tidak masuk grup.
const GROUP_POLL_MAX_ITERS: usize = 1334;
const GROUP_POLL_INTERVAL_MS: u64 = 450;
/// Bangunkan webview anggota tiap N iterasi poll (±9 detik) agar halaman
/// tersembunyi tidak tertidur di tengah pekerjaan.
const GROUP_POLL_WAKE_EVERY: usize = 20;
/// Probe kesiapan anggota sebelum kirim: 24 x 750ms ≈ 18 detik.
const GROUP_READY_MAX_ATTEMPTS: usize = 24;
const GROUP_READY_INTERVAL_MS: u64 = 750;

/// Asal pemicu eksekusi CLI lokal dari chat grup (gerbang konfirmasi desktop).
/// Cerminan logika bersama di src/shared/group-engine.ts.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum CliTriggerOrigin {
  /// Pengguna desktop menyebut @NamaCLI/@cli/@semua/@all, memilih chip
  /// target/saluran CLI, atau menekan retry di desktop. Tanpa konfirmasi.
  /// Keputusan: @semua/@all dari desktop = eksplisit (diketik sengaja).
  DesktopExplicit,
  /// Pesan desktop tanpa mention/target; CLI ikut default semua anggota.
  DesktopImplicit,
  /// Pesan dari HP lewat relay (walau menyebut @cli/@semua).
  Relay,
  /// Dipicu agent/tahap lanjutan: review kritik/sintesis, pengganti failover.
  Agent,
}

impl CliTriggerOrigin {
  fn as_str(&self) -> &'static str {
    match self {
      Self::DesktopExplicit => "desktop_explicit",
      Self::DesktopImplicit => "desktop_implicit",
      Self::Relay => "relay",
      Self::Agent => "agent",
    }
  }

  fn label_id(&self) -> &'static str {
    match self {
      Self::DesktopExplicit => "diminta eksplisit dari desktop",
      Self::DesktopImplicit => "pesan desktop tanpa menyebut CLI ini secara khusus",
      Self::Relay => "pesan dari HP lewat relay",
      Self::Agent => "dipicu agent/tahap lanjutan (review atau pengganti failover)",
    }
  }

  fn requires_confirmation(&self, trusted_for_session: bool) -> bool {
    *self != Self::DesktopExplicit && !trusted_for_session
  }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum CliConfirmDecision {
  Deny,
  AllowOnce,
  TrustGroupSession,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum CliGateOutcome {
  Allowed,
  Denied,
  TimedOut,
}

/// Sumber pesan grup: UI desktop atau relay HP. Relay tidak pernah eksplisit.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum GroupSendSource {
  Desktop,
  Relay,
}

struct PendingCliGate {
  info: PendingCliConfirmation,
  trust_key: String,
  responder: tokio::sync::oneshot::Sender<CliConfirmDecision>,
}

/// Kunci "percaya grup ini sesi ini": grup+agent+command/args/workdir persis.
/// Mengubah perintah/args/folder kerja membatalkan kepercayaan.
fn cli_trust_key(group_id: &str, agent: &ExternalAgentRecord) -> String {
  serde_json::json!([
    group_id,
    agent.id,
    agent.command.clone().unwrap_or_default(),
    agent.args,
    agent.workdir.clone().unwrap_or_default(),
  ])
  .to_string()
}

fn cli_command_summary(agent: &ExternalAgentRecord) -> String {
  let mut parts: Vec<String> = Vec::new();
  parts.push(agent.command.clone().unwrap_or_default().trim().to_string());
  for a in &agent.args {
    parts.push(
      a.replace("{{prompt}}", "<prompt>")
        .replace("{prompt}", "<prompt>"),
    );
  }
  let mut summary = parts.join(" ").trim().to_string();
  if let Some(wd) = &agent.workdir {
    if !wd.trim().is_empty() {
      summary.push_str(&format!("  (folder kerja: {})", wd.trim()));
    }
  }
  summary.chars().take(220).collect()
}

fn cli_task_snippet(raw_content: &str) -> String {
  let collapsed = raw_content.split_whitespace().collect::<Vec<_>>().join(" ");
  let mut snippet: String = collapsed.chars().take(280).collect();
  if collapsed.chars().count() > 280 {
    snippet.push('…');
  }
  snippet
}

struct WarmEntry {
  account_id: String,
  webview_label: String,
  ready: bool,
  is_foreground: bool,
  last_used_ms: i64,
}

struct InnerState {
  user_data_dir: PathBuf,
  store_path: PathBuf,
  skills_dir: PathBuf,
  store: MuseStoreFile,
  active_section: String,
  active_account_id: Option<String>,
  active_group_id: Option<String>,
  active_workspace_id: Option<String>,
  modal_open: bool,
  sidebar_collapsed: bool,
  mini_mode: bool,
  pre_mini_size: Option<(f64, f64)>,
  active_zoom: HashMap<String, f64>,
  notice: Option<String>,
  update_state: UpdateState,
  warm_pool: HashMap<String, WarmEntry>,
  account_errors: HashMap<String, String>,
  account_bot_states: HashMap<String, String>,
  syncing_account_ids: HashSet<String>,
  typed_email_hints: HashMap<String, String>,
  busy_members: HashSet<String>,
  in_flight_group_counts: HashMap<String, usize>,
  active_member_turns: HashSet<String>,
  cooldown_until_ms: HashMap<String, i64>,
  last_assigned_ms: HashMap<String, i64>,
  sticky_channel_account: HashMap<String, MemberKey>,
  group_context_synced: HashMap<String, String>,
  downloads: Vec<DownloadItemRecord>,
  pending_dl_by_url: HashMap<String, VecDeque<(String, PathBuf)>>,
  relay_state: RelayState,
  /// Antrean konfirmasi CLI yang sedang ditahan (in-memory saja).
  pending_cli_gates: Vec<PendingCliGate>,
  /// Kunci cli_trust_key yang dipercaya sampai aplikasi ditutup (in-memory).
  trusted_cli_keys: HashSet<String>,
  /// Kunci store v4 (DEK + wrappedKey DPAPI) selama sesi. None = mode
  /// terkunci: persist diblokir agar berkas store asli tidak ditimpa.
  store_key: Option<StoreKeyMaterial>,
  /// Pesan mode terkunci store untuk banner pemulihan renderer.
  store_locked_message: Option<String>,
}

pub struct AppManager {
  inner: Mutex<InnerState>,
}

impl AppManager {
  pub fn new(app_version: &str) -> Self {
    let base = dirs::data_dir()
      .unwrap_or_else(|| PathBuf::from("."))
      .join("MuseSwitcher");
    let skills_dir = base.join("skills");
    let _ = fs::create_dir_all(&skills_dir);
    let store_path = base.join("muse-switcher-store.json");
    let loaded = load_store(&store_path);
    let store = loaded.store;
    let store_key = loaded.key;
    let store_locked_message = loaded.locked_message;
    let active_account_id = store
      .last_active_account_id
      .clone()
      .filter(|id| store.accounts.iter().any(|a| &a.id == id))
      .or_else(|| store.accounts.first().map(|a| a.id.clone()));
    let active_group_id = store.group_chats.first().map(|g| g.id.clone());
    let active_workspace_id = store
      .last_active_workspace_id
      .clone()
      .filter(|id| store.workspaces.iter().any(|w| &w.id == id));

    Self {
      inner: Mutex::new(InnerState {
        user_data_dir: base,
        store_path,
        skills_dir,
        store,
        active_section: "accounts".into(),
        active_account_id,
        active_group_id,
        active_workspace_id,
        modal_open: false,
        sidebar_collapsed: false,
        mini_mode: false,
        pre_mini_size: None,
        active_zoom: HashMap::new(),
        notice: None,
        update_state: UpdateState::initial(app_version),
        warm_pool: HashMap::new(),
        account_errors: HashMap::new(),
        account_bot_states: HashMap::new(),
        syncing_account_ids: HashSet::new(),
        typed_email_hints: HashMap::new(),
        busy_members: HashSet::new(),
        in_flight_group_counts: HashMap::new(),
        active_member_turns: HashSet::new(),
        cooldown_until_ms: HashMap::new(),
        last_assigned_ms: HashMap::new(),
        sticky_channel_account: HashMap::new(),
        group_context_synced: HashMap::new(),
        downloads: Vec::new(),
        pending_dl_by_url: HashMap::new(),
        relay_state: RelayState::idle(17420),
        pending_cli_gates: Vec::new(),
        trusted_cli_keys: HashSet::new(),
        store_key,
        store_locked_message,
      }),
    }
  }

  pub async fn minimize_to_tray_enabled(&self) -> bool {
    self.inner.lock().await.store.settings.minimize_to_tray
  }

  fn make_snapshot_locked(st: &InnerState) -> ManagerSnapshot {
    let adapters = merge_site_adapters(&st.store.site_adapter_overrides);
    let ov_json = if st.store.site_adapter_overrides.is_empty() {
      String::new()
    } else {
      serde_json::to_string_pretty(&st.store.site_adapter_overrides).unwrap_or_default()
    };
    ManagerSnapshot {
      platform: if cfg!(windows) { "win32" } else { "darwin" }.into(),
      app_version: st.update_state.current_version.clone(),
      active_section: st.active_section.clone(),
      accounts: st.store.accounts.clone(),
      active_account_id: st.active_account_id.clone(),
      warm_account_ids: st
        .warm_pool
        .iter()
        .filter(|(k, e)| e.ready || Some((*k).clone()) == st.active_account_id)
        .map(|(k, _)| k.clone())
        .collect(),
      account_errors: st
        .account_errors
        .iter()
        .map(|(k, v)| AccountPageError {
          account_id: k.clone(),
          message: v.clone(),
        })
        .collect(),
      account_bot_states: st
        .account_bot_states
        .iter()
        .map(|(k, v)| AccountBotState {
          account_id: k.clone(),
          status: v.clone(),
        })
        .collect(),
      syncing_account_ids: st.syncing_account_ids.iter().cloned().collect(),
      group_chats: st.store.group_chats.clone(),
      active_group_id: st.active_group_id.clone(),
      external_agents: st.store.external_agents.clone(),
      skills: st.store.skills.clone(),
      plugins: st.store.plugins.clone(),
      quick_prompts: st.store.quick_prompts.clone(),
      workspaces: st.store.workspaces.clone(),
      active_workspace_id: st.active_workspace_id.clone(),
      site_adapters: SiteAdaptersSnapshot {
        adapters,
        has_overrides: !st.store.site_adapter_overrides.is_empty(),
        override_json: ov_json,
      },
      settings: st.store.settings.clone(),
      global_shortcut_active: false,
      global_shortcut_error: None,
      notice: st.notice.clone(),
      user_data_dir: st.user_data_dir.to_string_lossy().to_string(),
      skills_dir: st.skills_dir.to_string_lossy().to_string(),
      update_state: st.update_state.clone(),
      downloads: st.downloads.clone(),
      relay_state: st.relay_state.clone(),
      pending_cli_confirmations: st
        .pending_cli_gates
        .iter()
        .map(|g| g.info.clone())
        .collect(),
      store_locked_message: st.store_locked_message.clone(),
    }
  }

  /// Tulis store ke disk bila tidak terkunci. Mode terkunci (store_key
  /// None) memblokir persist sepenuhnya: berkas asli tidak pernah ditimpa
  /// sampai pemulihan impor/reset berhasil. Error tulis ditampilkan
  /// sebagai notice, bukan mengunci permanen (persist berikutnya mencoba lagi).
  fn persist_locked(st: &mut InnerState) {
    let Some(key) = st.store_key.clone() else {
      return;
    };
    if let Err(e) = save_store_atomic(&st.store, &st.store_path, &key) {
      st.notice = Some(format!("Gagal menyimpan store terenkripsi: {e}"));
    }
  }

  /// Buka mode terkunci setelah pemulihan (impor backup/WebDAV berhasil):
  /// buat DEK baru dan tulis envelope v4 menimpa berkas lama yang tidak
  /// bisa dibuka. Hanya dipanggil setelah payload pemulihan terdekripsi
  /// dan tergabung; kegagalan di sini mengembalikan mode terkunci.
  fn unlock_store_after_recovery(st: &mut InnerState) -> Result<(), String> {
    if st.store_locked_message.is_none() {
      return Ok(());
    }
    let key = StoreKeyMaterial::generate()?;
    save_store_atomic(&st.store, &st.store_path, &key)?;
    crate::store_crypto::remove_pre_v4_backup(&st.store_path);
    st.store_key = Some(key);
    st.store_locked_message = None;
    Ok(())
  }

  fn emit_snapshot_value(app: &AppHandle, snap: &ManagerSnapshot) {
    if let Some(mgr_wv) = app.get_webview("manager") {
      if let Ok(json) = serde_json::to_string(snap) {
        let js = format!("window.__museOnSnapshot && window.__museOnSnapshot({json});");
        let _ = mgr_wv.eval(&js);
      }
    }
  }

  async fn emit_snapshot(&self, app: &AppHandle) -> ManagerSnapshot {
    let snap = {
      let st = self.inner.lock().await;
      Self::make_snapshot_locked(&st)
    };
    Self::emit_snapshot_value(app, &snap);
    snap
  }

  async fn persist_and_emit(&self, app: &AppHandle) -> ManagerSnapshot {
    let snap = {
      let mut st = self.inner.lock().await;
      Self::persist_locked(&mut st);
      Self::make_snapshot_locked(&st)
    };
    Self::emit_snapshot_value(app, &snap);
    snap
  }

  fn stage_bounds_for_window(app: &AppHandle, sidebar_collapsed: bool, mini_mode: bool) -> (f64, f64, f64, f64) {
    let (win_w, win_h) = app
      .get_window("main")
      .and_then(|w| {
        let sz = w.inner_size().ok()?;
        let sf = w.scale_factor().ok().unwrap_or(1.0).max(0.5);
        Some(((sz.width as f64) / sf, (sz.height as f64) / sf))
      })
      .unwrap_or((1360.0, 880.0));
    let left_w = if sidebar_collapsed || mini_mode { 0.0 } else { SIDEBAR_WIDTH };
    let top_inset = if mini_mode { TOP_BAR_HEIGHT } else { TOP_BAR_HEIGHT + ACCOUNT_SUBBAR_HEIGHT };
    let w = (win_w - left_w).max(200.0);
    let h = (win_h - top_inset).max(200.0);
    (left_w, top_inset, w, h)
  }

  fn apply_layout_locked(app: &AppHandle, st: &mut InnerState) {
    let (win_w, win_h) = app
      .get_window("main")
      .and_then(|w| {
        let sz = w.inner_size().ok()?;
        let sf = w.scale_factor().ok().unwrap_or(1.0).max(0.5);
        Some(((sz.width as f64) / sf, (sz.height as f64) / sf))
      })
      .unwrap_or((1360.0, 880.0));

    if let Some(mgr_wv) = app.get_webview("manager") {
      let _ = mgr_wv.set_bounds(tauri::Rect {
        position: LogicalPosition::new(0.0, 0.0).into(),
        size: LogicalSize::new(win_w, win_h).into(),
      });
    }

    let show_stage =
      st.active_section == "accounts" && !st.modal_open && st.active_account_id.is_some();
    let (left_w, top_inset, stage_w, stage_h) =
      Self::stage_bounds_for_window(app, st.sidebar_collapsed, st.mini_mode);

    for (acc_id, entry) in st.warm_pool.iter_mut() {
      let should_show = show_stage && st.active_account_id.as_deref() == Some(acc_id.as_str());
      let Some(wv) = app.get_webview(&entry.webview_label) else {
        continue;
      };
      if should_show {
        let became_fg = !entry.is_foreground;
        let _ = wv.set_bounds(tauri::Rect {
          position: LogicalPosition::new(left_w, top_inset).into(),
          size: LogicalSize::new(stage_w, stage_h).into(),
        });
        let _ = wv.show();
        entry.is_foreground = true;
        let _ = wv.eval("window.__museSetBgSuspended && window.__museSetBgSuspended(false);");
        if became_fg && entry.ready {
          let _ = wv.eval(muse_scripts::FOREGROUND_RESUME_REFLOW_JS);
        }
      } else {
        entry.is_foreground = false;
        let _ = wv.hide();
        let is_group_working = st.busy_members.contains(&format!("muse:{acc_id}"));
        if !is_group_working && st.store.settings.pause_background_connections {
          let _ = wv.eval("window.__museSetBgSuspended && window.__museSetBgSuspended(true);");
        }
      }
    }
  }

  pub async fn recompute_bounds(&self, app: &AppHandle) {
    let mut st = self.inner.lock().await;
    Self::apply_layout_locked(app, &mut st);
  }

  async fn eval_json(wv: &tauri::Webview, js: &str) -> Option<Value> {
    let (tx, rx) = tokio::sync::oneshot::channel::<String>();
    let cell = Arc::new(std::sync::Mutex::new(Some(tx)));
    let inner = Arc::clone(&cell);
    wv.eval_with_callback(js, move |raw| {
      if let Some(sender) = inner.lock().unwrap().take() {
        let _ = sender.send(raw);
      }
    })
    .ok()?;
    let raw = tokio::time::timeout(Duration::from_millis(5000), rx)
      .await
      .ok()?
      .ok()?;
    if let Ok(inner_str) = serde_json::from_str::<String>(&raw) {
      if let Ok(v) = serde_json::from_str::<Value>(&inner_str) {
        return Some(v);
      }
    }
    serde_json::from_str::<Value>(&raw).ok()
  }

  fn unique_downloads_dest(suggested: &str) -> PathBuf {
    let dl_dir = dirs::download_dir().unwrap_or_else(|| std::env::temp_dir());
    let _ = fs::create_dir_all(&dl_dir);
    let clean: String = suggested
      .trim()
      .chars()
      .map(|c| match c {
        '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '_',
        _ => c,
      })
      .collect();
    let safe = if clean.is_empty() {
      format!("muse-file-{}", now_ms())
    } else {
      clean
    };
    let mut candidate = dl_dir.join(&safe);
    if !candidate.exists() {
      return candidate;
    }
    let stem = candidate
      .file_stem()
      .and_then(|s| s.to_str())
      .unwrap_or("muse-file")
      .to_string();
    let ext = candidate
      .extension()
      .and_then(|s| s.to_str())
      .map(|s| s.to_string());
    for n in 1..999 {
      let name = match &ext {
        Some(e) => format!("{stem} ({n}).{e}"),
        None => format!("{stem} ({n})"),
      };
      candidate = dl_dir.join(name);
      if !candidate.exists() {
        return candidate;
      }
    }
    candidate
  }

  fn normalized_proxy_key(acc: &MuseAccountRecord) -> String {
    acc
      .proxy_url
      .as_deref()
      .unwrap_or("")
      .trim()
      .to_lowercase()
  }

  fn effective_warm_limit(st: &InnerState) -> usize {
    if st.store.settings.isolate_same_proxy_keep_alive {
      return 1;
    }
    st.store.settings.same_proxy_warm_limit.clamp(1, MAX_WARM_VIEWS as i32) as usize
  }

  fn release_same_proxy_peers_locked(
    app: &AppHandle,
    st: &mut InnerState,
    target_id: &str,
    reserving: bool,
  ) {
    let Some(target) = st.store.accounts.iter().find(|a| a.id == target_id).cloned() else {
      return;
    };
    let limit = Self::effective_warm_limit(st);
    let tp = Self::normalized_proxy_key(&target);
    let extra = if reserving && !st.warm_pool.contains_key(target_id) {
      1
    } else {
      0
    };
    loop {
      let same_group: Vec<String> = st
        .warm_pool
        .keys()
        .filter(|id| {
          st.store
            .accounts
            .iter()
            .find(|a| &a.id == *id)
            .map(Self::normalized_proxy_key)
            .unwrap_or_default()
            == tp
        })
        .cloned()
        .collect();
      if same_group.len() + extra <= limit {
        break;
      }
      let victim = same_group
        .into_iter()
        .filter(|id| {
          id != target_id
            && st.active_account_id.as_deref() != Some(id.as_str())
            && !st.busy_members.contains(&format!("muse:{id}"))
        })
        .min_by_key(|id| st.warm_pool.get(id).map(|e| e.last_used_ms).unwrap_or(0));
      let Some(vid) = victim else { break };
      if let Some(removed) = st.warm_pool.remove(&vid) {
        if let Some(wv) = app.get_webview(&removed.webview_label) {
          let _ = wv.close();
        }
      }
    }
  }

  async fn ensure_account_view(
    self: &Arc<Self>,
    app: &AppHandle,
    account_id: &str,
    foreground: bool,
  ) -> Result<String, String> {
    let (existing_label, acc, profile_dir, sidebar_collapsed, mini_mode) = {
      let mut st = self.inner.lock().await;
      let acc = st
        .store
        .accounts
        .iter()
        .find(|a| a.id == account_id)
        .cloned()
        .ok_or_else(|| "Akun tidak ada".to_string())?;
      if let Some(entry) = st.warm_pool.get_mut(account_id) {
        entry.last_used_ms = now_ms();
        let lbl = entry.webview_label.clone();
        if foreground {
          Self::apply_layout_locked(app, &mut st);
        }
        return Ok(lbl);
      }
      Self::release_same_proxy_peers_locked(app, &mut st, account_id, true);
      while st.warm_pool.len() >= MAX_WARM_VIEWS {
        let victim = st
          .warm_pool
          .iter()
          .filter(|(k, _)| {
            k.as_str() != account_id
              && st.active_account_id.as_deref() != Some(k.as_str())
              && !st.busy_members.contains(&format!("muse:{k}"))
          })
          .min_by_key(|(_, e)| e.last_used_ms)
          .map(|(k, _)| k.clone());
        let Some(vid) = victim else { break };
        if let Some(rem) = st.warm_pool.remove(&vid) {
          if let Some(wv) = app.get_webview(&rem.webview_label) {
            let _ = wv.close();
          }
        }
      }
      let prof = st.user_data_dir.join("profiles").join(&acc.id);
      let _ = fs::create_dir_all(&prof);
      (None::<String>, acc, prof, st.sidebar_collapsed, st.mini_mode)
    };
    let _ = existing_label;

    let label = format!("acc-{}", acc.id);
    let main_win = app
      .get_window("main")
      .ok_or_else(|| "Jendela utama tidak ada".to_string())?;
    let (left_w, top_inset, stage_w, stage_h) =
      Self::stage_bounds_for_window(app, sidebar_collapsed, mini_mode);

    let url = Url::parse("https://muse.ai/").unwrap();
    let mut builder = tauri::webview::WebviewBuilder::new(
      label.clone(),
      tauri::WebviewUrl::External(url),
    )
    .data_directory(profile_dir)
    .focused(foreground)
    .initialization_script(muse_scripts::BACKGROUND_RAF_INIT_JS)
    .initialization_script(muse_scripts::BACKGROUND_SUSPEND_INIT_JS)
    .initialization_script(muse_scripts::NET_HOOK_INIT_JS)
    .initialization_script(muse_scripts::RUNTIME_INIT_JS);

    if let Some(tz) = acc.timezone.as_deref().filter(|s| !s.trim().is_empty()) {
      builder = builder.initialization_script(&muse_scripts::timezone_override_js(tz));
    }
    if let Some(px) = acc.proxy_url.as_deref().filter(|s| !s.trim().is_empty()) {
      if let Ok(parsed_px) = Url::parse(px) {
        builder = builder.proxy_url(parsed_px);
      }
    }

    let mgr_dl = Arc::clone(self);
    let app_dl = app.clone();
    builder = builder.on_download(move |_wv, event| {
      mgr_dl.handle_download_event(&app_dl, event)
    });

    let mgr_load = Arc::clone(self);
    let app_load = app.clone();
    let acc_id_load = acc.id.clone();
    builder = builder.on_page_load(move |_wv, payload| {
      if matches!(payload.event(), tauri::webview::PageLoadEvent::Finished) {
        let mgr_c = Arc::clone(&mgr_load);
        let app_c = app_load.clone();
        let aid = acc_id_load.clone();
        tauri::async_runtime::spawn(async move {
          {
            let mut st = mgr_c.inner.lock().await;
            if let Some(e) = st.warm_pool.get_mut(&aid) {
              e.ready = true;
            }
          }
          mgr_c.sync_plugins_to_account(&app_c, &aid).await;
          mgr_c.probe_account_view(&app_c, &aid).await;
        });
      }
    });

    let wv = main_win
      .add_child(
        builder,
        LogicalPosition::new(left_w, top_inset),
        LogicalSize::new(stage_w, stage_h),
      )
      .map_err(|e| format!("Gagal membuat tampilan akun: {e}"))?;

    if !foreground {
      let _ = wv.hide();
    }

    {
      let mut st = self.inner.lock().await;
      st.warm_pool.insert(
        acc.id.clone(),
        WarmEntry {
          account_id: acc.id.clone(),
          webview_label: label.clone(),
          ready: false,
          is_foreground: foreground,
          last_used_ms: now_ms(),
        },
      );
      Self::apply_layout_locked(app, &mut st);
    }
    self.emit_snapshot(app).await;
    Ok(label)
  }

  fn handle_download_event(
    self: &Arc<Self>,
    app: &AppHandle,
    event: tauri::webview::DownloadEvent<'_>,
  ) -> bool {
    match event {
      tauri::webview::DownloadEvent::Requested { url, destination } => {
        let suggested = destination
          .file_name()
          .and_then(|n| n.to_str())
          .map(|s| s.to_string())
          .or_else(|| {
            url
              .path_segments()
              .and_then(|s| s.last())
              .filter(|s| !s.is_empty())
              .map(|s| s.to_string())
          })
          .unwrap_or_else(|| format!("muse-file-{}", now_ms()));
        let dest = Self::unique_downloads_dest(&suggested);
        *destination = dest.clone();
        let dl_id = uuid::Uuid::new_v4().to_string();
        let url_key = url.as_str().to_string();
        let fname = dest
          .file_name()
          .and_then(|n| n.to_str())
          .unwrap_or("file")
          .to_string();
        let path_str = dest.to_string_lossy().to_string();

        let mgr = Arc::clone(self);
        let app_c = app.clone();
        tauri::async_runtime::spawn(async move {
          {
            let mut st = mgr.inner.lock().await;
            st.pending_dl_by_url
              .entry(url_key)
              .or_default()
              .push_back((dl_id.clone(), dest.clone()));
            st.downloads.insert(
              0,
              DownloadItemRecord {
                id: dl_id.clone(),
                filename: fname,
                path: path_str,
                received_bytes: 0,
                total_bytes: 0,
                status: "downloading".into(),
                error: None,
                updated_at_ms: now_ms(),
              },
            );
            if st.downloads.len() > 12 {
              st.downloads.truncate(12);
            }
          }
          mgr.emit_snapshot(&app_c).await;
          // Poll on-disk file growth every 180ms while downloading so Telegram-style pill updates live!
          loop {
            tokio::time::sleep(Duration::from_millis(180)).await;
            let mut changed = false;
            let still_active = {
              let mut st = mgr.inner.lock().await;
              if let Some(item) = st.downloads.iter_mut().find(|d| d.id == dl_id) {
                if item.status != "downloading" {
                  false
                } else {
                  if let Ok(meta) = fs::metadata(&item.path) {
                    let sz = meta.len() as i64;
                    if sz != item.received_bytes {
                      item.received_bytes = sz;
                      item.updated_at_ms = now_ms();
                      changed = true;
                    }
                  }
                  true
                }
              } else {
                false
              }
            };
            if changed {
              mgr.emit_snapshot(&app_c).await;
            }
            if !still_active {
              break;
            }
          }
        });
        true
      }
      tauri::webview::DownloadEvent::Finished { url, path, success } => {
        let url_key = url.as_str().to_string();
        let mgr = Arc::clone(self);
        let app_c = app.clone();
        tauri::async_runtime::spawn(async move {
          {
            let mut st = mgr.inner.lock().await;
            let popped = st
              .pending_dl_by_url
              .get_mut(&url_key)
              .and_then(VecDeque::pop_front);
            if let Some((dl_id, planned)) = popped {
              let final_path = path.unwrap_or(planned);
              let final_size = fs::metadata(&final_path).map(|m| m.len() as i64).unwrap_or(0);
              if let Some(item) = st.downloads.iter_mut().find(|d| d.id == dl_id) {
                item.path = final_path.to_string_lossy().to_string();
                if success {
                  item.status = "done".into();
                  item.received_bytes = final_size.max(item.received_bytes);
                  item.total_bytes = final_size.max(item.total_bytes);
                  item.error = None;
                } else if item.status != "canceled" {
                  item.status = "error".into();
                  item.error = Some("Unduhan belum selesai".into());
                }
                item.updated_at_ms = now_ms();
              }
            }
          }
          mgr.emit_snapshot(&app_c).await;
        });
        true
      }
      _ => true,
    }
  }

  async fn sync_plugins_to_account(&self, app: &AppHandle, account_id: &str) {
    let (label, js) = {
      let st = self.inner.lock().await;
      let Some(entry) = st.warm_pool.get(account_id) else {
        return;
      };
      let auto_pl = st.store.plugins.iter().find(|p| p.id == "builtin-auto-approve");
      let auto_enabled =
        st.store.settings.auto_approve || auto_pl.map(|p| p.enabled).unwrap_or(false);
      let cooldown_ms = auto_pl
        .and_then(|p| p.config.get("cooldownMs"))
        .and_then(|v| v.as_i64())
        .unwrap_or(4000);
      let extra_danger = auto_pl
        .and_then(|p| p.config.get("extraDangerKeywords"))
        .and_then(|v| v.as_str())
        .unwrap_or("");
      let slash_enabled = st
        .store
        .plugins
        .iter()
        .find(|p| p.id == "builtin-quick-skill-palette")
        .map(|p| p.enabled)
        .unwrap_or(true);
      let mut slash_items: Vec<PluginSlashCommand> = Vec::new();
      if slash_enabled {
        for sk in &st.store.skills {
          if sk.enabled && sk.scope != "group_chat" {
            slash_items.push(PluginSlashCommand {
              command: sk.slug.clone(),
              title: sk.name.clone(),
              description: sk.description.clone(),
              template: sk.content.clone(),
            });
          }
        }
        for pl in &st.store.plugins {
          if pl.enabled {
            if let Some(cmds) = &pl.slash_commands {
              slash_items.extend(cmds.clone());
            }
          }
        }
      }
      let css_blocks: String = st
        .store
        .plugins
        .iter()
        .filter(|p| p.enabled)
        .filter_map(|p| p.custom_css.as_deref())
        .filter(|c| !c.trim().is_empty())
        .collect::<Vec<_>>()
        .join("\n");
      let js = format!(
        "(() => {{ window.__museAutoApprove = {}; window.__museAutoApproveCooldownMs = {}; window.__museAutoApproveExtraDanger = {}; window.__museSlashEnabled = {}; window.__museSlashItems = {}; let st = document.getElementById('__muse_plugin_css__'); if (!st) {{ st = document.createElement('style'); st.id = '__muse_plugin_css__'; (document.head || document.documentElement).appendChild(st); }} st.textContent = {}; }})();",
        if auto_enabled { "true" } else { "false" },
        cooldown_ms,
        serde_json::to_string(extra_danger).unwrap_or_else(|_| "\"\"".into()),
        if slash_enabled { "true" } else { "false" },
        serde_json::to_string(&slash_items).unwrap_or_else(|_| "[]".into()),
        serde_json::to_string(&css_blocks).unwrap_or_else(|_| "\"\"".into()),
      );
      (entry.webview_label.clone(), js)
    };
    if let Some(wv) = app.get_webview(&label) {
      let _ = wv.eval(&js);
    }
  }

  async fn sync_plugins_to_all(&self, app: &AppHandle) {
    let ids: Vec<String> = self.inner.lock().await.warm_pool.keys().cloned().collect();
    for id in ids {
      self.sync_plugins_to_account(app, &id).await;
    }
  }

  fn total_unread_locked(st: &InnerState) -> i32 {
    st.store.accounts.iter().map(|a| a.unread_count.clamp(0, 99)).sum()
  }

  async fn refresh_taskbar_badge(&self, app: &AppHandle) {
    let total = {
      let st = self.inner.lock().await;
      Self::total_unread_locked(&st)
    };
    notify::update_taskbar_badge(app, total);
  }

  /// Pengguna benar-benar sedang melihat akun ini (jendela tampil+fokus,
  /// section akun, tanpa modal). Dipakai menekan notifikasi/unread.
  async fn is_viewing_account(&self, app: &AppHandle, account_id: &str) -> bool {
    let window_visible = app
      .get_window("main")
      .map(|w| {
        w.is_visible().unwrap_or(false)
          && w.is_focused().unwrap_or(false)
          && !w.is_minimized().unwrap_or(false)
      })
      .unwrap_or(false);
    if !window_visible {
      return false;
    }
    let st = self.inner.lock().await;
    st.active_account_id.as_deref() == Some(account_id)
      && st.active_section == "accounts"
      && !st.modal_open
  }

  /// Buka akun (jalur bersama selectAccount + klik toast): reset unread,
  /// catat aktivitas, perbarui badge taskbar.
  pub async fn open_account(&self, app: &AppHandle, account_id: &str) -> Result<ManagerSnapshot, String> {
    {
      let mut st = self.inner.lock().await;
      let idx = st
        .store
        .accounts
        .iter()
        .position(|a| a.id == account_id)
        .ok_or("Akun tidak ada")?;
      st.store.accounts[idx].unread_count = 0;
      st.store.accounts[idx].last_activity_at_ms = Some(now_ms());
      st.active_account_id = Some(account_id.to_string());
      st.store.last_active_account_id = Some(account_id.to_string());
      st.active_section = "accounts".into();
    }
    let _ = self.ensure_account_view(app, account_id, true).await;
    let snap = self.persist_and_emit(app).await;
    self.refresh_taskbar_badge(app).await;
    Ok(snap)
  }

  pub async fn switch_to_best_quota(&self, app: &AppHandle) -> Result<ManagerSnapshot, String> {
    let best_id = {
      let st = self.inner.lock().await;
      self.pick_best_quota_locked(&st, st.active_account_id.as_deref())
    };
    let target = best_id.ok_or("Belum ada akun lain yang tersedia")?;
    {
      let mut st = self.inner.lock().await;
      st.notice = Some("Otomatis beralih ke akun dengan kuota terbanyak".into());
    }
    self.open_account(app, &target).await
  }

  /// Transisi status bot: catat aktivitas/unread dan kirim toast bila perlu.
  /// Pemicu sama dengan macOS: working->idle (selesai) dan *->needs_auth
  /// (menunggu persetujuan), hanya bila akun tidak sedang dilihat.
  async fn handle_bot_transition(
    &self,
    app: &AppHandle,
    account_id: &str,
    prev: Option<String>,
    next: &str,
  ) {
    let finished = activity::is_reply_finished(prev.as_deref(), next);
    let needs_auth = activity::is_needs_auth(prev.as_deref(), next);
    if !finished && !needs_auth {
      return;
    }
    let viewing = self.is_viewing_account(app, account_id).await;
    let toast = {
      let mut st = self.inner.lock().await;
      let Some(idx) = st.store.accounts.iter().position(|a| a.id == account_id) else {
        return;
      };
      if finished {
        st.store.accounts[idx].last_activity_at_ms = Some(now_ms());
        st.store.accounts[idx].unread_count = activity::next_unread_count(
          st.store.accounts[idx].unread_count,
          prev.as_deref(),
          next,
          viewing,
        );
      }
      let alias = st.store.accounts[idx].alias.clone();
      let muted = st.store.accounts[idx].notifications_muted;
      if viewing || muted || !st.store.settings.desktop_notifications {
        None
      } else if finished {
        Some((
          "Muse selesai membalas".to_string(),
          format!("\u{201c}{alias}\u{201d} selesai membalas. Klik untuk membuka akun itu."),
        ))
      } else {
        Some((
          "Muse menunggu persetujuan".to_string(),
          format!("\u{201c}{alias}\u{201d} menunggu konfirmasi / persetujuan. Klik untuk menangani."),
        ))
      }
    };
    if finished {
      self.persist_and_emit(app).await;
      self.refresh_taskbar_badge(app).await;
    }
    if let Some((title, body)) = toast {
      notify::show_toast(app, &title, &body, ToastAction::OpenAccount(account_id.to_string()));
    }
  }

  /// Peringatan kuota proaktif sesudah detail kuota akun diperbarui:
  /// toast sekali per ambang (80/90) per siklus, klik = pindah akun longgar.
  async fn check_quota_warning(&self, app: &AppHandle, account_id: &str) {
    let toast = {
      let mut st = self.inner.lock().await;
      let Some(idx) = st.store.accounts.iter().position(|a| a.id == account_id) else {
        return;
      };
      let Some(detail) = st.store.accounts[idx].quota_detail.clone() else {
        return;
      };
      let cycle = activity::quota_cycle_key(detail.reset_at_ms, detail.plan_subtext.as_deref());
      let decision = activity::quota_warning_decision(
        detail.plan_used_percent,
        cycle.as_deref(),
        st.store.accounts[idx].quota_warned_cycle_key.as_deref(),
        st.store.accounts[idx].quota_warned_level,
      );
      let marker_changed = st.store.accounts[idx].quota_warned_cycle_key != decision.next_cycle_key
        || st.store.accounts[idx].quota_warned_level != decision.next_warned_level;
      st.store.accounts[idx].quota_warned_cycle_key = decision.next_cycle_key.clone();
      st.store.accounts[idx].quota_warned_level = decision.next_warned_level;
      if marker_changed {
        Self::persist_locked(&mut st);
      }
      let Some(level) = decision.warn_level else {
        return;
      };
      if st.store.accounts[idx].notifications_muted || !st.store.settings.desktop_notifications {
        return;
      }
      let alias = st.store.accounts[idx].alias.clone();
      let pct = detail.plan_used_percent.unwrap_or(level);
      Some((
        format!("Kuota mingguan {alias} terpakai {pct}%"),
        "Klik notifikasi ini untuk pindah ke akun dengan kuota terlonggar.".to_string(),
      ))
    };
    if let Some((title, body)) = toast {
      // Toast bisa senyap di build dev; notice di UI jadi cadangan yang terlihat.
      if !notify::show_toast(app, &title, &body, ToastAction::BestQuotaAccount) {
        let mut st = self.inner.lock().await;
        st.notice = Some(format!("{title}. Gunakan tombol Kuota Terbesar untuk pindah akun."));
        drop(st);
        self.emit_snapshot(app).await;
      }
    }
  }

  pub async fn probe_account_view(&self, app: &AppHandle, account_id: &str) {
    let label = {
      let st = self.inner.lock().await;
      match st.warm_pool.get(account_id) {
        Some(e) => e.webview_label.clone(),
        None => return,
      }
    };
    let Some(wv) = app.get_webview(&label) else {
      return;
    };
    let Some(obj) = Self::eval_json(&wv, muse_scripts::IDENTITY_PROBE_JS).await else {
      return;
    };

    let mut changed = false;
    let mut bot_transition: Option<(Option<String>, String)> = None;
    let mut quota_updated = false;
    {
      let mut st = self.inner.lock().await;
      let Some(idx) = st.store.accounts.iter().position(|a| a.id == account_id) else {
        return;
      };
      if let Some(typed) = obj.get("typed").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) {
        st.typed_email_hints.insert(account_id.into(), typed.into());
      }
      if let Some(pe) = obj.get("pageError").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) {
        if st.account_errors.get(account_id).map(String::as_str) != Some(pe) {
          st.account_errors.insert(account_id.into(), pe.into());
          changed = true;
        }
      } else if st.account_errors.remove(account_id).is_some() {
        changed = true;
      }

      let bot_status = obj
        .get("botStatus")
        .and_then(|v| v.as_str())
        .unwrap_or("idle");
      if st.account_bot_states.get(account_id).map(String::as_str) != Some(bot_status) {
        let prev = st.account_bot_states.get(account_id).cloned();
        st.account_bot_states.insert(account_id.into(), bot_status.into());
        bot_transition = Some((prev, bot_status.to_string()));
        changed = true;
      }

      if obj.get("loggedOut").and_then(|v| v.as_bool()) == Some(true) {
        if st.store.accounts[idx].auth_state != "logged_out" {
          st.store.accounts[idx].auth_state = "logged_out".into();
          changed = true;
        }
      } else if obj.get("auth").and_then(|v| v.as_bool()) == Some(true) {
        if st.store.accounts[idx].auth_state != "authenticated" {
          st.store.accounts[idx].auth_state = "authenticated".into();
          changed = true;
        }
      }

      let email_auth = obj.get("emailAuthoritative").and_then(|v| v.as_bool()) == Some(true);
      let typed = if obj.get("auth").and_then(|v| v.as_bool()) == Some(true) {
        st.typed_email_hints.get(account_id).cloned()
      } else {
        None
      };
      let detected_email = obj
        .get("email")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(String::from)
        .or_else(|| typed.clone());
      if let Some(email) = detected_email {
        let is_authoritative = email_auth || (typed.as_deref() == Some(email.as_str()));
        let can_update = st.store.accounts[idx].email.is_none()
          || (is_authoritative && !st.store.accounts[idx].email_locked);
        if can_update && st.store.accounts[idx].email.as_deref() != Some(email.as_str()) {
          st.store.accounts[idx].email = Some(email.clone());
          if st.store.accounts[idx].auto_alias
            || st.store.accounts[idx].alias.starts_with("待登录账号")
            || st.store.accounts[idx].alias.starts_with("Muse 账号")
            || st.store.accounts[idx].alias.starts_with("Akun menunggu login")
            || st.store.accounts[idx].alias.starts_with("Akun Muse")
          {
            st.store.accounts[idx].alias = email;
            st.store.accounts[idx].auto_alias = true;
          }
          changed = true;
        }
      }

      if let Some(dn) = obj.get("displayName").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) {
        if st.store.accounts[idx].display_name.as_deref() != Some(dn) {
          st.store.accounts[idx].display_name = Some(dn.into());
          changed = true;
        }
      }
      if let Some(av) = obj.get("avatar").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) {
        if st.store.accounts[idx].avatar_url.as_deref() != Some(av) {
          st.store.accounts[idx].avatar_url = Some(av.into());
          changed = true;
        }
      }
      if let Some(qd_val) = obj.get("quotaDetail").filter(|v| !v.is_null()) {
        if let Ok(qd) = serde_json::from_value::<QuotaDetail>(qd_val.clone()) {
          if st.store.accounts[idx].quota_detail.as_ref() != Some(&qd) {
            st.store.accounts[idx].quota_text = obj
              .get("quotaText")
              .and_then(|v| v.as_str())
              .map(String::from)
              .or_else(|| Some(qd.plan_value.clone()));
            st.store.accounts[idx].quota_percent =
              obj.get("quotaPct").and_then(|v| v.as_i64()).map(|n| n as i32);
            st.store.accounts[idx].quota_detail = Some(qd);
            st.store.accounts[idx].last_synced_at_ms = Some(now_ms());
            quota_updated = true;
            changed = true;
          }
        }
      }
    }
    if changed {
      self.persist_and_emit(app).await;
    }
    if let Some((prev, next)) = bot_transition {
      self.handle_bot_transition(app, account_id, prev, &next).await;
    }
    let _ = quota_updated;
    // Dicek tiap probe (penanda siklus mencegah pengulangan), agar kuota
    // yang sudah menipis sejak aplikasi dibuka tetap diperingatkan sekali.
    self.check_quota_warning(app, account_id).await;
  }

  pub async fn probe_background_bot_status(&self, app: &AppHandle, account_id: &str) {
    let label = {
      let st = self.inner.lock().await;
      match st.warm_pool.get(account_id) {
        Some(e) if e.ready => e.webview_label.clone(),
        _ => return,
      }
    };
    let Some(wv) = app.get_webview(&label) else {
      return;
    };
    let Some(val) = Self::eval_json(&wv, muse_scripts::LIGHT_BOT_STATUS_PROBE_JS).await else {
      return;
    };
    let Some(status) = val.as_str() else { return };
    let transition = {
      let mut st = self.inner.lock().await;
      if st.account_bot_states.get(account_id).map(String::as_str) != Some(status) {
        let prev = st.account_bot_states.get(account_id).cloned();
        st.account_bot_states.insert(account_id.into(), status.into());
        Some(prev)
      } else {
        None
      }
    };
    if let Some(prev) = transition {
      self.emit_snapshot(app).await;
      self.handle_bot_transition(app, account_id, prev, status).await;
    }
  }

  pub async fn run_startup_tasks(self: &Arc<Self>, app: &AppHandle) {
    let (active, relay_cfg) = {
      let st = self.inner.lock().await;
      (st.active_account_id.clone(), st.store.settings.relay.clone())
    };
    if let Some(aid) = active {
      let _ = self.ensure_account_view(app, &aid, true).await;
    }
    self.refresh_taskbar_badge(app).await;
    if relay_cfg.enabled {
      crate::relay::apply_relay_config(Arc::clone(self), app.clone(), relay_cfg);
    }

    // 5s live probe loop (foreground + lightweight background needs_auth check)
    let mgr_probe = Arc::clone(self);
    let app_probe = app.clone();
    tauri::async_runtime::spawn(async move {
      loop {
        tokio::time::sleep(Duration::from_secs(5)).await;
        let (fg, bg_ids) = {
          let st = mgr_probe.inner.lock().await;
          let fg = st.active_account_id.clone();
          let bgs: Vec<String> = st
            .warm_pool
            .iter()
            .filter(|(k, e)| Some((*k).clone()) != fg && e.ready)
            .map(|(k, _)| k.clone())
            .collect();
          (fg, bgs)
        };
        if let Some(id) = fg {
          mgr_probe.probe_account_view(&app_probe, &id).await;
        }
        for bg in bg_ids {
          mgr_probe.probe_background_bot_status(&app_probe, &bg).await;
        }
      }
    });

    // Startup 3.5s silent update check + 30-minute background polling
    let mgr_upd = Arc::clone(self);
    let app_upd = app.clone();
    tauri::async_runtime::spawn(async move {
      tokio::time::sleep(Duration::from_millis(3500)).await;
      loop {
        let enabled = mgr_upd.inner.lock().await.store.settings.auto_check_updates;
        if enabled {
          let _ = mgr_upd.perform_update_check(&app_upd, true).await;
        }
        tokio::time::sleep(Duration::from_secs(1800)).await;
      }
    });
  }

  pub async fn perform_update_check(&self, app: &AppHandle, silent: bool) -> ManagerSnapshot {
    let ver = {
      let mut st = self.inner.lock().await;
      if st.update_state.status == "downloading" || st.update_state.status == "installing" {
        return Self::make_snapshot_locked(&st);
      }
      st.update_state.status = "checking".into();
      st.update_state.message = Some("Memeriksa versi terbaru GitHub…".into());
      st.update_state.current_version.clone()
    };
    self.emit_snapshot(app).await;
    let res = fetch_latest_github_release(&ver).await;
    {
      let mut st = self.inner.lock().await;
      st.update_state = res.clone();
      if !silent {
        if res.has_update {
          st.notice = Some(format!(
            "Versi baru v{} ditemukan, klik \"Perbarui\" di kanan atas untuk menginstal otomatis",
            res.latest_version.as_deref().unwrap_or("")
          ));
        } else if let Some(msg) = &res.message {
          st.notice = Some(msg.clone());
        }
      }
    }
    self.emit_snapshot(app).await
  }

  pub async fn dispatch(
    self: &Arc<Self>,
    app: &AppHandle,
    method: &str,
    args: Vec<Value>,
  ) -> Result<Value, String> {
    let arg0 = args.first().cloned().unwrap_or(Value::Null);
    let arg1 = args.get(1).cloned().unwrap_or(Value::Null);
    let arg2 = args.get(2).cloned().unwrap_or(Value::Null);

    match method {
      "getSnapshot" => {
        let st = self.inner.lock().await;
        Ok(serde_json::to_value(Self::make_snapshot_locked(&st)).unwrap_or(Value::Null))
      }

      "setSection" => {
        let sec = arg0.as_str().unwrap_or("accounts").to_string();
        let active_to_open = {
          let mut st = self.inner.lock().await;
          st.active_section = sec.clone();
          if sec == "accounts" {
            st.active_account_id.clone()
          } else {
            None
          }
        };
        if let Some(aid) = active_to_open {
          let _ = self.ensure_account_view(app, &aid, true).await;
        }
        {
          let mut st = self.inner.lock().await;
          Self::apply_layout_locked(app, &mut st);
        }
        Ok(serde_json::to_value(self.emit_snapshot(app).await).unwrap())
      }

      "setModalOpen" => {
        let open = arg0.as_bool().unwrap_or(false);
        {
          let mut st = self.inner.lock().await;
          st.modal_open = open;
          Self::apply_layout_locked(app, &mut st);
        }
        Ok(Value::Bool(true))
      }

      "setSidebarCollapsed" => {
        let collapsed = arg0.as_bool().unwrap_or(false);
        {
          let mut st = self.inner.lock().await;
          st.sidebar_collapsed = collapsed;
          Self::apply_layout_locked(app, &mut st);
        }
        Ok(Value::Bool(true))
      }

      "startWindowDrag" => {
        if let Some(win) = app.get_window("main") {
          let _ = win.start_dragging();
        }
        Ok(Value::Bool(true))
      }

      "toggleWindowZoom" => {
        if let Some(win) = app.get_window("main") {
          if win.is_maximized().unwrap_or(false) {
            let _ = win.unmaximize();
          } else {
            let _ = win.maximize();
          }
        }
        Ok(Value::Bool(true))
      }

      "setMiniMode" => {
        let next = arg0.as_bool().unwrap_or(false);
        let mut st = self.inner.lock().await;
        if next != st.mini_mode {
          st.mini_mode = next;
          if let Some(win) = app.get_window("main") {
            if next {
              if let (Ok(sz), Ok(sf)) = (win.inner_size(), win.scale_factor()) {
                let sf = sf.max(0.5);
                st.pre_mini_size = Some(((sz.width as f64) / sf, (sz.height as f64) / sf));
              }
              let _ = win.unmaximize();
              let _ = win.set_min_size(Some(tauri::Size::Logical(LogicalSize::new(360.0, 500.0))));
              let _ = win.set_size(tauri::Size::Logical(LogicalSize::new(420.0, 680.0)));
              let _ = win.set_always_on_top(true);
            } else {
              let _ = win.set_always_on_top(false);
              let _ = win.set_min_size(Some(tauri::Size::Logical(LogicalSize::new(980.0, 640.0))));
              let (rw, rh) = st.pre_mini_size.unwrap_or((1360.0, 880.0));
              let _ = win.set_size(tauri::Size::Logical(LogicalSize::new(rw, rh)));
            }
          }
          Self::apply_layout_locked(app, &mut st);
        }
        Ok(json!({ "mini": st.mini_mode }))
      }

      "setActiveMuseZoom" => {
        let delta = arg0.as_f64().unwrap_or(0.0);
        let (acc_id, next_zoom) = {
          let mut st = self.inner.lock().await;
          let Some(id) = st.active_account_id.clone() else {
            return Ok(json!({ "zoomPercent": 100 }));
          };
          let cur = st.active_zoom.get(&id).copied().unwrap_or(1.0);
          let next = if delta == 0.0 { 1.0 } else { (cur + delta).clamp(0.6, 1.8) };
          st.active_zoom.insert(id.clone(), next);
          (id, next)
        };
        if let Some(wv) = self.active_muse_webview(app).await {
          let _ = wv.eval(&format!("document.documentElement.style.zoom = '{next_zoom:.2}';"));
        }
        let _ = acc_id;
        Ok(json!({ "zoomPercent": (next_zoom * 100.0).round() as i64 }))
      }

      "scanScheduledTasks" => {
        let targets: Vec<(String, String, String)> = {
          let st = self.inner.lock().await;
          st.store
            .accounts
            .iter()
            .filter_map(|acc| {
              let entry = st.warm_pool.get(&acc.id)?;
              if !entry.ready {
                return None;
              }
              Some((acc.id.clone(), acc.alias.clone(), entry.webview_label.clone()))
            })
            .collect()
        };
        let mut results: Vec<Value> = Vec::new();
        for (acc_id, alias, label) in targets {
          let Some(wv) = app.get_webview(&label) else { continue };
          let val = Self::eval_json(&wv, muse_scripts::SCAN_SCHEDULED_TASKS_JS)
            .await
            .unwrap_or(Value::Null);
          let Some(arr) = val.get("tasks").and_then(|v| v.as_array()) else { continue };
          for (idx, item) in arr.iter().enumerate() {
            results.push(json!({
              "id": format!("{acc_id}_{idx}"),
              "accountId": acc_id,
              "accountAlias": alias,
              "title": item.get("title").and_then(|v| v.as_str()).unwrap_or(""),
              "schedule": item.get("schedule").and_then(|v| v.as_str()).unwrap_or(""),
              "status": item.get("status").and_then(|v| v.as_str()).unwrap_or(""),
            }));
          }
        }
        Ok(Value::Array(results))
      }

      "createAccount" => {
        let raw_alias = arg0.get("alias").and_then(|v| v.as_str()).unwrap_or("").trim();
        let note = arg0.get("note").and_then(|v| v.as_str()).unwrap_or("").chars().take(120).collect::<String>();
        let proxy_url = normalize_account_proxy(arg0.get("proxyUrl").and_then(|v| v.as_str()))?;
        let timezone = arg0
          .get("timezone")
          .and_then(|v| v.as_str())
          .map(str::trim)
          .filter(|s| !s.is_empty())
          .map(String::from);
        let tags: Vec<String> = arg0
          .get("tags")
          .and_then(|v| v.as_array())
          .map(|arr| arr.iter().filter_map(|x| x.as_str().map(|s| s.trim().to_string())).filter(|s| !s.is_empty()).collect())
          .unwrap_or_default();
        let pinned = arg0.get("pinned").and_then(|v| v.as_bool()).unwrap_or(false);
        let ck_raw = arg0.get("cookieText").and_then(|v| v.as_str()).unwrap_or("").trim();
        let cookies = if ck_raw.is_empty() { vec![] } else { parse_cookie_input(ck_raw)? };
        let email_hint = if cookies.is_empty() { None } else { extract_email_hint_from_cookies(&cookies) };
        let (exp_ms, sess_only) = summarize_cookie_expiry(&cookies);

        let id = uuid::Uuid::new_v4().to_string();
        let new_id = {
          let mut st = self.inner.lock().await;
          let count = st.store.accounts.len() + 1;
          let alias = if !raw_alias.is_empty() {
            raw_alias.chars().take(48).collect()
          } else if let Some(em) = &email_hint {
            em.clone()
          } else if cookies.is_empty() {
            format!("Akun menunggu login {count}")
          } else {
            format!("Akun Muse {count}")
          };
          st.store.accounts.push(MuseAccountRecord {
            id: id.clone(),
            alias,
            email: email_hint,
            display_name: None,
            note,
            created_at_ms: now_ms(),
            auto_alias: raw_alias.is_empty(),
            proxy_url,
            timezone,
            avatar_url: None,
            quota_text: None,
            quota_percent: None,
            quota_detail: None,
            auth_state: if cookies.is_empty() { "unknown".into() } else { "authenticated".into() },
            cookie_expires_at_ms: exp_ms,
            cookie_session_only: sess_only,
            last_synced_at_ms: None,
            pinned,
            tags,
            email_locked: false,
            notifications_muted: false,
            unread_count: 0,
            last_activity_at_ms: None,
            quota_warned_cycle_key: None,
            quota_warned_level: 0,
          });
          st.active_account_id = Some(id.clone());
          st.store.last_active_account_id = Some(id.clone());
          st.active_section = "accounts".into();
          st.notice = Some("Kontainer akun Muse terisolasi telah dibuat".into());
          id
        };
        let _ = self.ensure_account_view(app, &new_id, true).await;
        if !cookies.is_empty() {
          self.inject_cookies_via_js(app, &new_id, &cookies).await;
        }
        Ok(serde_json::to_value(self.persist_and_emit(app).await).unwrap())
      }

      "selectAccount" => {
        let id = arg0.as_str().ok_or("ID akun tidak disertakan")?.to_string();
        let snap = self.open_account(app, &id).await?;
        Ok(serde_json::to_value(snap).unwrap())
      }

      "updateAccount" => {
        let id = arg0.get("accountId").and_then(|v| v.as_str()).ok_or("accountId tidak disertakan")?.to_string();
        let mut needs_recreate = false;
        let mut imported_cookies: Vec<CookieSpec> = vec![];
        {
          let mut st = self.inner.lock().await;
          let idx = st.store.accounts.iter().position(|a| a.id == id).ok_or("Akun tidak ada")?;
          if let Some(a) = arg0.get("alias").and_then(|v| v.as_str()).map(str::trim).filter(|s| !s.is_empty()) {
            let next: String = a.chars().take(48).collect();
            if next != st.store.accounts[idx].alias && !next.starts_with("待登录账号") && !next.starts_with("Akun menunggu login") {
              st.store.accounts[idx].alias = next;
              st.store.accounts[idx].auto_alias = false;
            }
          }
          if let Some(n) = arg0.get("note").and_then(|v| v.as_str()) {
            st.store.accounts[idx].note = n.chars().take(120).collect();
          }
          if arg0.get("email").is_some() {
            let raw_em = arg0.get("email").and_then(|v| v.as_str()).unwrap_or("").trim().to_lowercase();
            if raw_em.is_empty() {
              st.store.accounts[idx].email = None;
              st.store.accounts[idx].email_locked = false;
            } else if st.store.accounts[idx].email.as_deref() != Some(raw_em.as_str()) {
              st.store.accounts[idx].email = Some(raw_em.chars().take(120).collect());
              st.store.accounts[idx].email_locked = true;
            }
          }
          if let Some(tags_arr) = arg0.get("tags").and_then(|v| v.as_array()) {
            st.store.accounts[idx].tags = tags_arr
              .iter()
              .filter_map(|x| x.as_str().map(|s| s.trim().to_string()))
              .filter(|s| !s.is_empty())
              .collect();
          }
          if let Some(pin) = arg0.get("pinned").and_then(|v| v.as_bool()) {
            st.store.accounts[idx].pinned = pin;
          }
          if arg0.get("proxyUrl").is_some() {
            let np = normalize_account_proxy(arg0.get("proxyUrl").and_then(|v| v.as_str()))?;
            if st.store.accounts[idx].proxy_url != np {
              st.store.accounts[idx].proxy_url = np;
              needs_recreate = true;
            }
          }
          if arg0.get("timezone").is_some() {
            let ntz = arg0
              .get("timezone")
              .and_then(|v| v.as_str())
              .map(str::trim)
              .filter(|s| !s.is_empty())
              .map(String::from);
            if st.store.accounts[idx].timezone != ntz {
              st.store.accounts[idx].timezone = ntz;
              needs_recreate = true;
            }
          }
          if let Some(ck) = arg0.get("cookieText").and_then(|v| v.as_str()).map(str::trim).filter(|s| !s.is_empty()) {
            let parsed = parse_cookie_input(ck)?;
            let (exp, sess) = summarize_cookie_expiry(&parsed);
            st.store.accounts[idx].cookie_expires_at_ms = exp;
            st.store.accounts[idx].cookie_session_only = sess;
            st.store.accounts[idx].auth_state = "authenticated".into();
            if st.store.accounts[idx].email.is_none() {
              st.store.accounts[idx].email = extract_email_hint_from_cookies(&parsed);
            }
            imported_cookies = parsed;
          }
          if needs_recreate {
            if let Some(rem) = st.warm_pool.remove(&id) {
              if let Some(wv) = app.get_webview(&rem.webview_label) {
                let _ = wv.close();
              }
            }
          }
          st.notice = Some("Konfigurasi akun tersimpan".into());
        }
        if needs_recreate || !imported_cookies.is_empty() {
          let is_fg = self.inner.lock().await.active_account_id.as_deref() == Some(id.as_str());
          let _ = self.ensure_account_view(app, &id, is_fg).await;
          if !imported_cookies.is_empty() {
            self.inject_cookies_via_js(app, &id, &imported_cookies).await;
          }
        }
        Ok(serde_json::to_value(self.persist_and_emit(app).await).unwrap())
      }

      "togglePinAccount" => {
        let id = arg0.as_str().ok_or("ID akun tidak disertakan")?;
        {
          let mut st = self.inner.lock().await;
          if let Some(a) = st.store.accounts.iter_mut().find(|a| a.id == id) {
            a.pinned = !a.pinned;
          }
        }
        Ok(serde_json::to_value(self.persist_and_emit(app).await).unwrap())
      }

      "toggleAccountMute" => {
        let id = arg0.as_str().ok_or("ID akun tidak disertakan")?;
        {
          let mut st = self.inner.lock().await;
          if let Some(a) = st.store.accounts.iter_mut().find(|a| a.id == id) {
            a.notifications_muted = !a.notifications_muted;
          }
        }
        Ok(serde_json::to_value(self.persist_and_emit(app).await).unwrap())
      }

      "deleteAccount" => {
        let id = arg0.as_str().ok_or("ID akun tidak disertakan")?.to_string();
        let prof_dir = {
          let mut st = self.inner.lock().await;
          if let Some(rem) = st.warm_pool.remove(&id) {
            if let Some(wv) = app.get_webview(&rem.webview_label) {
              let _ = wv.close();
            }
          }
          st.store.accounts.retain(|a| a.id != id);
          for g in &mut st.store.group_chats {
            g.members.retain(|m| !(m.kind == "muse" && m.id == id));
          }
          if st.active_account_id.as_deref() == Some(id.as_str()) {
            st.active_account_id = st.store.accounts.first().map(|a| a.id.clone());
            st.store.last_active_account_id = st.active_account_id.clone();
          }
          st.account_errors.remove(&id);
          st.account_bot_states.remove(&id);
          st.notice = Some("Akun beserta direktori data terisolasinya telah dihapus".into());
          st.user_data_dir.join("profiles").join(&id)
        };
        let _ = fs::remove_dir_all(prof_dir);
        {
          let mut st = self.inner.lock().await;
          Self::apply_layout_locked(app, &mut st);
        }
        Ok(serde_json::to_value(self.persist_and_emit(app).await).unwrap())
      }

      "reorderAccounts" => {
        if let Some(ids) = arg0.as_array() {
          let order: Vec<String> = ids.iter().filter_map(|v| v.as_str().map(String::from)).collect();
          let mut st = self.inner.lock().await;
          let mut map: HashMap<String, MuseAccountRecord> = st
            .store
            .accounts
            .drain(..)
            .map(|a| (a.id.clone(), a))
            .collect();
          for id in order {
            if let Some(a) = map.remove(&id) {
              st.store.accounts.push(a);
            }
          }
          for (_, rem) in map {
            st.store.accounts.push(rem);
          }
        }
        Ok(serde_json::to_value(self.persist_and_emit(app).await).unwrap())
      }

      "clearAccountSession" => {
        let id = arg0.as_str().ok_or("ID akun tidak disertakan")?.to_string();
        let prof_dir = {
          let mut st = self.inner.lock().await;
          if let Some(rem) = st.warm_pool.remove(&id) {
            if let Some(wv) = app.get_webview(&rem.webview_label) {
              let _ = wv.close();
            }
          }
          if let Some(a) = st.store.accounts.iter_mut().find(|a| a.id == id) {
            a.email = None;
            a.email_locked = false;
            a.avatar_url = None;
            a.quota_text = None;
            a.quota_percent = None;
            a.quota_detail = None;
            a.auth_state = "logged_out".into();
            a.cookie_expires_at_ms = None;
            a.cookie_session_only = false;
          }
          st.notice = Some("Sesi akun ini telah dibersihkan, silakan login kembali".into());
          st.user_data_dir.join("profiles").join(&id)
        };
        let _ = fs::remove_dir_all(&prof_dir);
        let is_fg = self.inner.lock().await.active_account_id.as_deref() == Some(id.as_str());
        let _ = self.ensure_account_view(app, &id, is_fg).await;
        Ok(serde_json::to_value(self.persist_and_emit(app).await).unwrap())
      }

      "refreshAccountQuota" => {
        let target_id = arg0.as_str().filter(|s| !s.is_empty()).map(String::from);
        let ids: Vec<String> = {
          let st = self.inner.lock().await;
          if let Some(t) = target_id {
            vec![t]
          } else {
            st.warm_pool.keys().cloned().collect()
          }
        };
        for id in ids {
          if let Some(lbl) = self.inner.lock().await.warm_pool.get(&id).map(|e| e.webview_label.clone()) {
            if let Some(wv) = app.get_webview(&lbl) {
              let _ = wv.eval("window.__museRefreshBackendQuota && window.__museRefreshBackendQuota(true);");
            }
          }
          tokio::time::sleep(Duration::from_millis(400)).await;
          self.probe_account_view(app, &id).await;
        }
        Ok(serde_json::to_value(self.emit_snapshot(app).await).unwrap())
      }

      "copyAccountCookies" => {
        let id = arg0.as_str().ok_or("ID akun tidak disertakan")?;
        let fmt = arg1.as_str().unwrap_or("netscape");
        let label = self.ensure_account_view(app, id, false).await?;
        let mut specs: Vec<CookieSpec> = Vec::new();
        if let Some(wv) = app.get_webview(&label) {
          if let Some(val) = Self::eval_json(&wv, "JSON.stringify(document.cookie || '')").await {
            if let Some(raw) = val.as_str() {
              if let Ok(parsed) = parse_cookie_input(raw) {
                specs = parsed;
              }
            }
          }
        }
        let formatted = format_cookies_export(&specs, fmt);
        if let Ok(mut cb) = arboard::Clipboard::new() {
          let _ = cb.set_text(formatted);
        }
        {
          let mut st = self.inner.lock().await;
          st.notice = Some(format!("{} Cookie telah disalin ({fmt})", specs.len()));
        }
        self.emit_snapshot(app).await;
        Ok(json!({ "count": specs.len(), "format": fmt }))
      }

      "testProxy" => {
        let raw = arg0.as_str().unwrap_or("");
        let res = test_proxy_connection(raw).await;
        Ok(serde_json::to_value(res).unwrap())
      }

      "reloadActiveMuse" => {
        if let Some(wv) = self.active_muse_webview(app).await {
          let _ = wv.eval("location.reload();");
        }
        Ok(Value::Bool(true))
      }

      "navigateActiveMuse" => {
        let action = arg0.as_str().unwrap_or("home");
        if let Some(wv) = self.active_muse_webview(app).await {
          match action {
            "back" => { let _ = wv.eval("history.back();"); }
            "forward" => { let _ = wv.eval("history.forward();"); }
            _ => { let _ = wv.eval("location.href = 'https://muse.ai/';"); }
          }
        }
        Ok(Value::Bool(true))
      }

      "copyActiveMuseUrl" => {
        let url_str = self
          .active_muse_webview(app)
          .await
          .and_then(|wv| wv.url().ok())
          .map(|u| u.to_string())
          .unwrap_or_else(|| "https://muse.ai/".into());
        if let Ok(mut cb) = arboard::Clipboard::new() {
          let _ = cb.set_text(url_str.clone());
        }
        {
          let mut st = self.inner.lock().await;
          st.notice = Some("Tautan halaman Muse saat ini telah disalin".into());
        }
        self.emit_snapshot(app).await;
        Ok(json!({ "url": url_str }))
      }

      "switchToBestQuotaAccount" => {
        let snap = self.switch_to_best_quota(app).await?;
        Ok(serde_json::to_value(snap).unwrap())
      }

      "continueConversationOnBestAccount" => {
        let mut excerpt = String::new();
        if let Some(wv) = self.active_muse_webview(app).await {
          if let Some(val) = Self::eval_json(&wv, muse_scripts::EXPORT_CONVERSATION_JS).await {
            if let Some(msgs) = val.get("messages").and_then(|m| m.as_array()) {
              let recent: Vec<String> = msgs
                .iter()
                .rev()
                .take(8)
                .rev()
                .filter_map(|m| {
                  let role = m.get("role").and_then(|r| r.as_str()).unwrap_or("Pesan");
                  let txt = m.get("text").and_then(|t| t.as_str()).unwrap_or("");
                  if txt.is_empty() { None } else { Some(format!("【{role}】{}", txt.chars().take(600).collect::<String>())) }
                })
                .collect();
              excerpt = recent.join("\n\n");
            }
          }
        }
        let best_id = {
          let st = self.inner.lock().await;
          self.pick_best_quota_locked(&st, st.active_account_id.as_deref())
        }
        .ok_or("Belum ada akun lain yang tersedia untuk melanjutkan obrolan")?;
        let handoff = format!(
          "Lanjutkan dari konteks di bawah ini untuk membantu saya (ini konteks percakapan yang baru diserahkan dari akun Muse lain):\n\n{excerpt}\n\nKonfirmasikan secara singkat bahwa Anda memahami konteksnya, lalu tunggu instruksi saya berikutnya."
        );
        if let Ok(mut cb) = arboard::Clipboard::new() {
          let _ = cb.set_text(handoff.clone());
        }
        {
          let mut st = self.inner.lock().await;
          st.active_account_id = Some(best_id.clone());
          st.store.last_active_account_id = Some(best_id.clone());
          st.active_section = "accounts".into();
          st.notice = Some("Beralih ke akun dengan kuota terbanyak dan konteks serah terima telah diisi".into());
        }
        let lbl = self.ensure_account_view(app, &best_id, true).await?;
        tokio::time::sleep(Duration::from_millis(600)).await;
        if let Some(wv) = app.get_webview(&lbl) {
          let _ = wv.eval(&muse_scripts::build_inject_composer_js(&handoff, false));
        }
        Ok(serde_json::to_value(self.persist_and_emit(app).await).unwrap())
      }

      "upsertQuickPrompt" => {
        let id = arg0.get("id").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).map(String::from);
        let label = arg0.get("label").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
        let content = arg0.get("content").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
        if label.is_empty() || content.is_empty() {
          return Err("Judul dan isi tidak boleh kosong".into());
        }
        {
          let mut st = self.inner.lock().await;
          if let Some(eid) = id {
            if let Some(p) = st.store.quick_prompts.iter_mut().find(|x| x.id == eid) {
              p.label = label;
              p.content = content;
            }
          } else {
            st.store.quick_prompts.push(QuickPromptRecord {
              id: uuid::Uuid::new_v4().to_string(),
              label,
              content,
            });
          }
          st.notice = Some("Prompt cepat tersimpan".into());
        }
        Ok(serde_json::to_value(self.persist_and_emit(app).await).unwrap())
      }

      "deleteQuickPrompt" => {
        let id = arg0.as_str().ok_or("ID prompt tidak disertakan")?;
        {
          let mut st = self.inner.lock().await;
          st.store.quick_prompts.retain(|p| p.id != id);
          st.notice = Some("Prompt cepat telah dihapus".into());
        }
        Ok(serde_json::to_value(self.persist_and_emit(app).await).unwrap())
      }

      "upsertWorkspace" => {
        let name_raw = arg0.get("name").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
        if name_raw.is_empty() {
          return Err("Nama workspace tidak boleh kosong".into());
        }
        let name: String = name_raw.chars().take(60).collect();
        let note: String = arg0
          .get("note")
          .and_then(|v| v.as_str())
          .unwrap_or("")
          .trim()
          .chars()
          .take(500)
          .collect();
        let section = normalize_workspace_section(arg0.get("section").and_then(|v| v.as_str()));
        let icon = normalize_workspace_icon(arg0.get("icon").and_then(|v| v.as_str()));
        // Tautan hanya http/https; skema lain ditolak saat simpan.
        let raw_url = arg0.get("projectUrl").and_then(|v| v.as_str()).unwrap_or("").trim();
        let project_url = if raw_url.is_empty() {
          String::new()
        } else {
          normalize_workspace_url(Some(raw_url))
            .ok_or("Tautan proyek harus diawali http:// atau https://")?
        };
        let folder_path = normalize_workspace_folder(arg0.get("folderPath").and_then(|v| v.as_str()));
        let apply_skills = arg0.get("applySkills").and_then(|v| v.as_bool()).unwrap_or(false);
        let raw_skill_ids: Vec<String> = arg0
          .get("skillIds")
          .and_then(|v| v.as_array())
          .map(|a| a.iter().filter_map(|v| v.as_str().map(String::from)).collect())
          .unwrap_or_default();
        let raw_prompt_ids: Vec<String> = arg0
          .get("quickPromptIds")
          .and_then(|v| v.as_array())
          .map(|a| a.iter().filter_map(|v| v.as_str().map(String::from)).collect())
          .unwrap_or_default();
        let raw_account_id = arg0
          .get("accountId")
          .and_then(|v| v.as_str())
          .map(str::trim)
          .filter(|s| !s.is_empty())
          .map(String::from);
        let raw_group_id = arg0
          .get("groupId")
          .and_then(|v| v.as_str())
          .map(str::trim)
          .filter(|s| !s.is_empty())
          .map(String::from);
        let edit_id = arg0
          .get("id")
          .and_then(|v| v.as_str())
          .filter(|s| !s.is_empty())
          .map(String::from);
        {
          let mut st = self.inner.lock().await;
          // Referensi yang tidak ada dinormalisasi hilang (skill hanya global).
          let account_id = raw_account_id
            .filter(|id| st.store.accounts.iter().any(|a| &a.id == id));
          let group_id = raw_group_id
            .filter(|id| st.store.group_chats.iter().any(|g| &g.id == id));
          let global_skill_ids: HashSet<&str> = st
            .store
            .skills
            .iter()
            .filter(|sk| sk.scope != "group_chat")
            .map(|sk| sk.id.as_str())
            .collect();
          let skill_ids: Vec<String> = clean_workspace_id_list(&raw_skill_ids)
            .into_iter()
            .filter(|id| global_skill_ids.contains(id.as_str()))
            .collect();
          let prompt_ids: HashSet<&str> =
            st.store.quick_prompts.iter().map(|q| q.id.as_str()).collect();
          let quick_prompt_ids: Vec<String> = clean_workspace_id_list(&raw_prompt_ids)
            .into_iter()
            .filter(|id| prompt_ids.contains(id.as_str()))
            .collect();
          let existing = edit_id
            .as_ref()
            .and_then(|eid| st.store.workspaces.iter().position(|w| &w.id == eid));
          if let Some(idx) = existing {
            let w = &mut st.store.workspaces[idx];
            w.name = name.clone();
            w.account_id = account_id;
            w.group_id = group_id;
            w.section = section;
            w.note = note;
            w.icon = icon;
            w.skill_ids = skill_ids;
            w.apply_skills = apply_skills;
            w.quick_prompt_ids = quick_prompt_ids;
            w.project_url = project_url;
            w.folder_path = folder_path;
            w.updated_at_ms = now_ms();
          } else {
            let ts = now_ms();
            st.store.workspaces.push(WorkspaceRecord {
              id: format!("ws-{}", &uuid::Uuid::new_v4().to_string()[..8]),
              name: name.clone(),
              account_id,
              group_id,
              section,
              note,
              icon,
              skill_ids,
              apply_skills,
              quick_prompt_ids,
              project_url,
              folder_path,
              created_at_ms: ts,
              updated_at_ms: ts,
              last_used_at_ms: None,
            });
          }
          st.notice = Some(format!("Workspace «{name}» disimpan"));
        }
        Ok(serde_json::to_value(self.persist_and_emit(app).await).unwrap())
      }

      "deleteWorkspace" => {
        let id = arg0.as_str().ok_or("ID workspace tidak disertakan")?.to_string();
        {
          let mut st = self.inner.lock().await;
          st.store.workspaces.retain(|w| w.id != id);
          if st.active_workspace_id.as_deref() == Some(id.as_str()) {
            st.active_workspace_id = None;
          }
          if st.store.last_active_workspace_id.as_deref() == Some(id.as_str()) {
            st.store.last_active_workspace_id = None;
          }
          st.notice = Some("Workspace dihapus".into());
        }
        Ok(serde_json::to_value(self.persist_and_emit(app).await).unwrap())
      }

      // Aktivasi Mode Proyek / Workspace: pindah akun (bila masih ada),
      // jadikan grup tujuan aktif (bila masih ada), terapkan preset skill
      // global bila apply_skills (skill scope group_chat tidak disentuh),
      // lalu navigasi ke halaman tujuan. Referensi terhapus dilewati
      // dengan pemberitahuan dan dinormalisasi; workspace tidak dihapus.
      // Tidak menjalankan CLI/prompt/file apa pun.
      "activateWorkspace" => {
        let id = arg0.as_str().ok_or("ID workspace tidak disertakan")?.to_string();
        let (account_to_open, applied_skills) = {
          let mut st = self.inner.lock().await;
          let idx = st
            .store
            .workspaces
            .iter()
            .position(|w| w.id == id)
            .ok_or("Workspace tidak ditemukan")?;
          let ws = st.store.workspaces[idx].clone();
          let mut missing: Vec<&str> = Vec::new();
          let mut account_to_open: Option<String> = None;
          if let Some(acc_id) = &ws.account_id {
            if st.store.accounts.iter().any(|a| &a.id == acc_id) {
              st.active_account_id = Some(acc_id.clone());
              st.store.last_active_account_id = Some(acc_id.clone());
              account_to_open = Some(acc_id.clone());
            } else {
              missing.push("akun");
              st.store.workspaces[idx].account_id = None;
            }
          }
          if let Some(gid) = &ws.group_id {
            if st.store.group_chats.iter().any(|g| &g.id == gid) {
              st.active_group_id = Some(gid.clone());
            } else {
              missing.push("grup");
              st.store.workspaces[idx].group_id = None;
            }
          }
          // Preset skill: enabled persis preset yang masih ada, global lain mati.
          let global_skill_ids: HashSet<String> = st
            .store
            .skills
            .iter()
            .filter(|sk| sk.scope != "group_chat")
            .map(|sk| sk.id.clone())
            .collect();
          let preset = clean_workspace_id_list(&ws.skill_ids);
          let mut applied_skills = false;
          if ws.apply_skills {
            if preset.iter().any(|id| !global_skill_ids.contains(id)) {
              missing.push("skill");
            }
            let enable: HashSet<&str> = preset
              .iter()
              .filter(|id| global_skill_ids.contains(*id))
              .map(|id| id.as_str())
              .collect();
            for sk in st.store.skills.iter_mut() {
              if sk.scope != "group_chat" {
                sk.enabled = enable.contains(sk.id.as_str());
              }
            }
            applied_skills = true;
          }
          // Normalisasi referensi preset + nilai tautan/folder/ikon.
          let prompt_ids: HashSet<String> =
            st.store.quick_prompts.iter().map(|q| q.id.clone()).collect();
          let w = &mut st.store.workspaces[idx];
          w.skill_ids = preset
            .into_iter()
            .filter(|id| global_skill_ids.contains(id))
            .collect();
          w.quick_prompt_ids = clean_workspace_id_list(&w.quick_prompt_ids.clone())
            .into_iter()
            .filter(|id| prompt_ids.contains(id))
            .collect();
          w.icon = normalize_workspace_icon(Some(&w.icon.clone()));
          w.project_url = normalize_workspace_url(Some(&w.project_url.clone())).unwrap_or_default();
          w.folder_path = normalize_workspace_folder(Some(&w.folder_path.clone()));
          st.active_section = normalize_workspace_section(Some(&ws.section));
          st.active_workspace_id = Some(ws.id.clone());
          st.store.last_active_workspace_id = Some(ws.id.clone());
          st.store.workspaces[idx].last_used_at_ms = Some(now_ms());
          st.notice = Some(if missing.is_empty() {
            format!("Workspace «{}» dibuka", ws.name)
          } else {
            format!(
              "Workspace «{}» dibuka; {} tujuannya sudah dihapus, langkah itu dilewati",
              ws.name,
              missing.join(", ")
            )
          });
          Self::apply_layout_locked(app, &mut st);
          (account_to_open, applied_skills)
        };
        if let Some(aid) = account_to_open {
          let _ = self.ensure_account_view(app, &aid, true).await;
          let mut st = self.inner.lock().await;
          Self::apply_layout_locked(app, &mut st);
        }
        if applied_skills {
          self.sync_plugins_to_all(app).await;
        }
        Ok(serde_json::to_value(self.persist_and_emit(app).await).unwrap())
      }

      // Buka tautan proyek tersimpan di browser bawaan. Nilai dibaca dari
      // store berdasarkan id (bukan dari renderer) dan divalidasi ulang
      // http/https. Hanya atas klik eksplisit pengguna.
      "openWorkspaceLink" => {
        let id = arg0.as_str().ok_or("ID workspace tidak disertakan")?.to_string();
        let url = {
          let st = self.inner.lock().await;
          st.store
            .workspaces
            .iter()
            .find(|w| w.id == id)
            .and_then(|w| normalize_workspace_url(Some(&w.project_url)))
        };
        match url {
          Some(u) => Ok(Value::Bool(open::that(u).is_ok())),
          None => Ok(Value::Bool(false)),
        }
      }

      // Buka folder proyek tersimpan di Explorer/Finder. Hanya direktori
      // yang benar-benar ada; tanpa shell, tanpa menjalankan file apa pun.
      "openWorkspaceFolder" => {
        let id = arg0.as_str().ok_or("ID workspace tidak disertakan")?.to_string();
        let folder = {
          let st = self.inner.lock().await;
          st.store
            .workspaces
            .iter()
            .find(|w| w.id == id)
            .map(|w| normalize_workspace_folder(Some(&w.folder_path)))
            .unwrap_or_default()
        };
        if folder.is_empty() || !PathBuf::from(&folder).is_dir() {
          return Ok(Value::Bool(false));
        }
        #[cfg(windows)]
        {
          let ok = std::process::Command::new("explorer")
            .arg(&folder)
            .spawn()
            .is_ok();
          Ok(Value::Bool(ok))
        }
        #[cfg(not(windows))]
        {
          Ok(Value::Bool(open::that(PathBuf::from(&folder)).is_ok()))
        }
      }

      "openMetaAccountCenter" => {
        let id = arg0.as_str().ok_or("ID akun tidak disertakan")?.to_string();
        {
          let mut st = self.inner.lock().await;
          if let Some(a) = st.store.accounts.iter_mut().find(|a| a.id == id) {
            a.email_locked = false;
          }
          st.active_account_id = Some(id.clone());
          st.active_section = "accounts".into();
          st.notice = Some("Pusat Akun Meta telah dibuka (email login sebenarnya akan disinkronkan otomatis)".into());
        }
        let lbl = self.ensure_account_view(app, &id, true).await?;
        if let Some(wv) = app.get_webview(&lbl) {
          let _ = wv.eval("location.href = 'https://accountscenter.meta.com/';");
        }
        Ok(serde_json::to_value(self.persist_and_emit(app).await).unwrap())
      }

      "openMuseSpaces" => {
        let id = arg0.as_str().ok_or("ID akun tidak disertakan")?.to_string();
        {
          let mut st = self.inner.lock().await;
          st.active_account_id = Some(id.clone());
          st.active_section = "accounts".into();
        }
        let lbl = self.ensure_account_view(app, &id, true).await?;
        if let Some(wv) = app.get_webview(&lbl) {
          let _ = wv.eval("location.href = 'https://muse.ai/spaces';");
        }
        Ok(serde_json::to_value(self.persist_and_emit(app).await).unwrap())
      }

      "openExternalUrl" => {
        if let Some(u) = arg0.as_str().filter(|s| !s.is_empty()) {
          let _ = open::that(u);
        }
        Ok(Value::Bool(true))
      }

      "revealDownload" => {
        let p = arg0.as_str().unwrap_or("").trim();
        if !p.is_empty() && PathBuf::from(p).exists() {
          #[cfg(windows)]
          {
            let _ = std::process::Command::new("explorer")
              .arg(format!("/select,{p}"))
              .spawn();
          }
          #[cfg(not(windows))]
          {
            let _ = open::that(PathBuf::from(p).parent().unwrap_or(std::path::Path::new(".")));
          }
        } else {
          let dl = dirs::download_dir().unwrap_or_else(|| PathBuf::from("."));
          let _ = open::that(dl);
        }
        Ok(Value::Bool(true))
      }

      "cancelDownload" => {
        let id = arg0.as_str().unwrap_or("");
        {
          let mut st = self.inner.lock().await;
          if let Some(d) = st.downloads.iter_mut().find(|x| x.id == id) {
            d.status = "canceled".into();
            d.updated_at_ms = now_ms();
          }
        }
        Ok(serde_json::to_value(self.emit_snapshot(app).await).unwrap())
      }

      "clearFinishedDownloads" => {
        {
          let mut st = self.inner.lock().await;
          st.downloads.retain(|d| d.status == "downloading");
        }
        Ok(serde_json::to_value(self.emit_snapshot(app).await).unwrap())
      }

      "updateRelayConfig" => {
        let cfg = {
          let mut st = self.inner.lock().await;
          if let Some(en) = arg0.get("enabled").and_then(|v| v.as_bool()) {
            st.store.settings.relay.enabled = en;
          }
          if let Some(p) = arg0.get("port").and_then(|v| v.as_u64()) {
            if (1024..=65535).contains(&p) {
              st.store.settings.relay.port = p as u16;
            }
          }
          if let Some(u) = arg0.get("relayUrl").and_then(|v| v.as_str()) {
            let trimmed = u.trim();
            if trimmed.is_empty() {
              st.store.settings.relay.relay_url.clear();
            } else if let Some((ws_base, _)) = crate::relay::normalize_relay_base_url(trimmed) {
              st.store.settings.relay.relay_url = ws_base;
            } else {
              st.store.settings.relay.relay_url = trimmed.to_string();
            }
          }
          if let Some(m) = arg0.get("mobileBaseUrl").and_then(|v| v.as_str()) {
            let trimmed = m.trim();
            st.store.settings.relay.mobile_base_url = if trimmed.is_empty() {
              "https://henset11.github.io/muse-hub/mobile/".into()
            } else {
              trimmed.to_string()
            };
          }
          st.notice = Some(if st.store.settings.relay.enabled {
            "Koneksi ponsel (Muse Relay) telah diaktifkan".into()
          } else {
            "Koneksi ponsel telah dinonaktifkan".into()
          });
          st.store.settings.relay.clone()
        };
        crate::relay::apply_relay_config(Arc::clone(self), app.clone(), cfg);
        Ok(serde_json::to_value(self.persist_and_emit(app).await).unwrap())
      }

      "testRelayEndpoint" => {
        let raw_url = arg0
          .as_str()
          .map(|s| s.trim().to_string())
          .filter(|s| !s.is_empty())
          .unwrap_or_else(|| {
            // fallback handled below if empty
            String::new()
          });
        let target = if raw_url.is_empty() {
          self.inner.lock().await.store.settings.relay.relay_url.clone()
        } else {
          raw_url
        };
        Ok(crate::relay::test_relay_endpoint(&target).await)
      }

      "resetRelaySecrets" => {
        let cfg = {
          let mut st = self.inner.lock().await;
          st.store.settings.relay.token = generate_random_hex(16);
          st.store.settings.relay.room_id = generate_random_hex(12);
          st.store.settings.relay.e2ee_key = generate_relay_e2ee_key();
          st.notice = Some("Kunci pemasangan telah direset, perangkat lama perlu memindai kode lagi untuk memasangkan".into());
          st.store.settings.relay.clone()
        };
        crate::relay::apply_relay_config(Arc::clone(self), app.clone(), cfg);
        Ok(serde_json::to_value(self.persist_and_emit(app).await).unwrap())
      }

      "injectTextToActiveMuse" => {
        let text = arg0.as_str().unwrap_or("");
        let auto_sub = arg1.as_bool().unwrap_or(false);
        let Some(wv) = self.active_muse_webview(app).await else {
          return Ok(json!({ "ok": false, "error": "Belum ada akun Muse yang dipilih" }));
        };
        let js = muse_scripts::build_inject_composer_js(text, auto_sub);
        let res = Self::eval_json(&wv, &js)
          .await
          .unwrap_or_else(|| json!({ "ok": false, "error": "Injeksi gagal" }));
        Ok(res)
      }

      "readActiveMuseLatestReply" => {
        let active_id = { self.inner.lock().await.active_account_id.clone() };
        let Some(wv) = self.active_muse_webview(app).await else {
          return Ok(json!({ "ok": false, "text": "", "error": "Belum ada akun Muse yang dipilih" }));
        };
        let val = Self::eval_json(&wv, muse_scripts::RELAY_READ_CHAT_JS)
          .await
          .unwrap_or(Value::Null);
        let msgs = val.get("messages").and_then(|v| v.as_array()).cloned().unwrap_or_default();
        let latest = msgs
          .iter()
          .rev()
          .find(|m| m.get("role").and_then(|v| v.as_str()) == Some("assistant"))
          .or_else(|| msgs.last());
        let text = latest
          .and_then(|m| m.get("content").and_then(|v| v.as_str()))
          .unwrap_or("")
          .trim()
          .to_string();
        Ok(json!({ "ok": !text.is_empty(), "text": text, "accountId": active_id }))
      }

      "exportActiveConversation" => {
        let Some(wv) = self.active_muse_webview(app).await else {
          return Err("Buka sesi akun Muse terlebih dahulu".into());
        };
        let val = Self::eval_json(&wv, muse_scripts::EXPORT_CONVERSATION_JS)
          .await
          .unwrap_or(Value::Null);
        let msgs = val.get("messages").and_then(|v| v.as_array()).cloned().unwrap_or_default();
        if msgs.is_empty() {
          return Err("Tidak ada pesan percakapan yang dapat diekspor terdeteksi di halaman saat ini".into());
        }
        let mut md = format!("# Ekspor percakapan Muse\n\n");
        for m in &msgs {
          let role = m.get("role").and_then(|v| v.as_str()).unwrap_or("Pesan");
          let txt = m.get("text").and_then(|v| v.as_str()).unwrap_or("");
          md.push_str(&format!("## {role}\n\n{txt}\n\n"));
        }
        if let Some(save_path) = rfd::FileDialog::new()
          .set_file_name("muse-conversation.md")
          .add_filter("Markdown", &["md"])
          .save_file()
        {
          fs::write(&save_path, md).map_err(|e| format!("Gagal menyimpan: {e}"))?;
          {
            let mut st = self.inner.lock().await;
            st.notice = Some(format!("{} percakapan telah diekspor", msgs.len()));
          }
          self.emit_snapshot(app).await;
          return Ok(json!({ "savedPath": save_path.to_string_lossy(), "messageCount": msgs.len() }));
        }
        Ok(json!({ "savedPath": Value::Null, "messageCount": msgs.len() }))
      }

      // ---- Group Chat ----
      "selectGroupChat" => {
        let gid = arg0.as_str().map(String::from);
        {
          let mut st = self.inner.lock().await;
          st.active_group_id = gid;
          st.active_section = "groups".into();
          Self::apply_layout_locked(app, &mut st);
        }
        Ok(serde_json::to_value(self.emit_snapshot(app).await).unwrap())
      }

      "createGroupChat" => {
        let name = arg0.as_str().unwrap_or("").trim().to_string();
        let members: Vec<MemberKey> = serde_json::from_value(arg1).unwrap_or_default();
        if name.is_empty() || members.is_empty() {
          return Err("Nama dan anggota chat grup tidak boleh kosong".into());
        }
        {
          let mut st = self.inner.lock().await;
          let gid = uuid::Uuid::new_v4().to_string();
          st.store.group_chats.insert(
            0,
            GroupChatRecord {
              id: gid.clone(),
              name,
              members,
              created_at_ms: now_ms(),
              messages: vec![],
              shared_context: String::new(),
              shared_skills: vec![],
              member_roles: vec![],
              workflow_mode: "parallel".into(),
              max_relay_hops: 2,
              thread_bindings: HashMap::new(),
            },
          );
          st.active_group_id = Some(gid);
          st.active_section = "groups".into();
          Self::apply_layout_locked(app, &mut st);
        }
        Ok(serde_json::to_value(self.persist_and_emit(app).await).unwrap())
      }

      "updateGroupChat" => {
        let gid = arg0.as_str().ok_or("ID chat grup tidak disertakan")?;
        let name = arg1.as_str().unwrap_or("").trim().to_string();
        let members: Vec<MemberKey> = serde_json::from_value(arg2).unwrap_or_default();
        {
          let mut st = self.inner.lock().await;
          let g = st.store.group_chats.iter_mut().find(|x| x.id == gid).ok_or("Chat grup tidak ada")?;
          if !name.is_empty() { g.name = name; }
          if !members.is_empty() { g.members = members; }
        }
        Ok(serde_json::to_value(self.persist_and_emit(app).await).unwrap())
      }

      "deleteGroupChat" => {
        let gid = arg0.as_str().ok_or("ID chat grup tidak disertakan")?;
        {
          let mut st = self.inner.lock().await;
          st.store.group_chats.retain(|g| g.id != gid);
          if st.active_group_id.as_deref() == Some(gid) {
            st.active_group_id = st.store.group_chats.first().map(|g| g.id.clone());
          }
        }
        Ok(serde_json::to_value(self.persist_and_emit(app).await).unwrap())
      }

      "updateGroupKnowledge" => {
        let gid = arg0.get("groupId").and_then(|v| v.as_str()).ok_or("groupId tidak disertakan")?;
        let ctx = arg0.get("sharedContext").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let skills: Vec<GroupSharedSkill> = serde_json::from_value(arg0.get("sharedSkills").cloned().unwrap_or(json!([]))).unwrap_or_default();
        let roles: Vec<GroupMemberRole> = serde_json::from_value(arg0.get("memberRoles").cloned().unwrap_or(json!([]))).unwrap_or_default();
        {
          let mut st = self.inner.lock().await;
          let g = st.store.group_chats.iter_mut().find(|x| x.id == gid).ok_or("Chat grup tidak ada")?;
          g.shared_context = ctx;
          g.shared_skills = skills;
          g.member_roles = roles;
        }
        Ok(serde_json::to_value(self.persist_and_emit(app).await).unwrap())
      }

      "appendGroupSharedContext" => {
        let gid = arg0.as_str().ok_or("ID chat grup tidak disertakan")?;
        let snippet = arg1.as_str().unwrap_or("").trim();
        if !snippet.is_empty() {
          let mut st = self.inner.lock().await;
          if let Some(g) = st.store.group_chats.iter_mut().find(|x| x.id == gid) {
            if !g.shared_context.trim().is_empty() {
              g.shared_context.push_str("\n\n");
            }
            g.shared_context.push_str(snippet);
          }
        }
        Ok(serde_json::to_value(self.persist_and_emit(app).await).unwrap())
      }

      "pinLatestRoundConclusion" => {
        let gid = arg0.as_str().ok_or("ID chat grup tidak disertakan")?;
        {
          let mut st = self.inner.lock().await;
          let g = st.store.group_chats.iter_mut().find(|x| x.id == gid).ok_or("Chat grup tidak ada")?;
          let summary = summarize_latest_round(g).ok_or("Belum ada balasan lengkap yang dapat disimpan saat ini")?;
          if !g.shared_context.trim().is_empty() {
            g.shared_context.push_str("\n\n");
          }
          g.shared_context.push_str(&summary);
          st.notice = Some("Kesimpulan putaran ini telah disimpan ke konteks bersama chat grup".into());
        }
        Ok(serde_json::to_value(self.persist_and_emit(app).await).unwrap())
      }

      "updateGroupWorkflow" => {
        let gid = arg0.as_str().ok_or("ID chat grup tidak disertakan")?;
        let mode = arg1.as_str().unwrap_or("parallel").to_string();
        let hops = arg2.as_i64().unwrap_or(2).clamp(1, 5) as i32;
        {
          let mut st = self.inner.lock().await;
          let g = st.store.group_chats.iter_mut().find(|x| x.id == gid).ok_or("Chat grup tidak ada")?;
          g.workflow_mode = mode;
          g.max_relay_hops = hops;
        }
        Ok(serde_json::to_value(self.persist_and_emit(app).await).unwrap())
      }

      "startGroupNewTopic" => {
        let gid = arg0.as_str().ok_or("ID chat grup tidak disertakan")?;
        let keep_ctx = arg1.as_bool().unwrap_or(true);
        {
          let mut st = self.inner.lock().await;
          let g = st.store.group_chats.iter_mut().find(|x| x.id == gid).ok_or("Chat grup tidak ada")?;
          g.messages.clear();
          g.thread_bindings.clear();
          if !keep_ctx {
            g.shared_context.clear();
          }
          st.group_context_synced.retain(|k, _| !k.starts_with(&format!("{gid}|")));
        }
        Ok(serde_json::to_value(self.persist_and_emit(app).await).unwrap())
      }

      "resetGroupThreadBindings" => {
        let gid = arg0.as_str().ok_or("ID chat grup tidak disertakan")?;
        {
          let mut st = self.inner.lock().await;
          let g = st.store.group_chats.iter_mut().find(|x| x.id == gid).ok_or("Chat grup tidak ada")?;
          g.thread_bindings.clear();
          st.group_context_synced.retain(|k, _| !k.starts_with(&format!("{gid}|")));
          st.notice = Some("Ikatan percakapan grup dikosongkan; kiriman berikutnya membuka percakapan segar di tiap akun".into());
        }
        Ok(serde_json::to_value(self.persist_and_emit(app).await).unwrap())
      }

      "sendGroupMessage" => {
        let gid = arg0.get("groupId").and_then(|v| v.as_str()).ok_or("groupId tidak disertakan")?.to_string();
        let content = arg0.get("content").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
        let targets: Option<Vec<MemberKey>> = arg0.get("targetMembers").and_then(|v| serde_json::from_value(v.clone()).ok());
        let auto_ch: Option<Vec<String>> = arg0.get("autoChannels").and_then(|v| serde_json::from_value(v.clone()).ok());
        let snap = self
          .send_group_message(app, gid, content, targets, auto_ch, GroupSendSource::Desktop)
          .await?;
        Ok(serde_json::to_value(snap).unwrap())
      }

      "retryGroupMessage" => {
        let gid = arg0.as_str().ok_or("groupId tidak disertakan")?.to_string();
        let mid = arg1.as_str().ok_or("messageId tidak disertakan")?.to_string();
        let snap = self.retry_group_message(app, gid, mid).await?;
        Ok(serde_json::to_value(snap).unwrap())
      }

      // Jawaban modal konfirmasi CLI dari UI desktop saja. Keputusan tidak
      // dikenal / id basi (sudah timeout) diperlakukan fail-closed: tidak
      // ada eksekusi yang dilepas.
      "respondCliConfirmation" => {
        let cid = arg0.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let decision = match arg0.get("decision").and_then(|v| v.as_str()).unwrap_or("") {
          "allow_once" => CliConfirmDecision::AllowOnce,
          "trust_group_session" => CliConfirmDecision::TrustGroupSession,
          _ => CliConfirmDecision::Deny,
        };
        let snap = self.respond_cli_confirmation(app, &cid, decision).await;
        Ok(serde_json::to_value(snap).unwrap())
      }

      // ---- External Agents ----
      "upsertExternalAgent" => {
        let id = arg0.get("id").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).map(String::from);
        let kind = arg0.get("kind").and_then(|v| v.as_str()).unwrap_or("openai_api").to_string();
        let name = arg0.get("name").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
        if name.is_empty() { return Err("Nama tidak boleh kosong".into()); }
        let rec = ExternalAgentRecord {
          id: id.clone().unwrap_or_else(|| uuid::Uuid::new_v4().to_string()),
          kind,
          name,
          created_at_ms: now_ms(),
          base_url: arg0.get("baseUrl").and_then(|v| v.as_str()).map(String::from),
          api_key: arg0.get("apiKey").and_then(|v| v.as_str()).map(String::from),
          model: arg0.get("model").and_then(|v| v.as_str()).map(String::from),
          command: arg0.get("command").and_then(|v| v.as_str()).map(String::from),
          args: arg0.get("args").and_then(|v| serde_json::from_value(v.clone()).ok()).unwrap_or_default(),
          workdir: arg0.get("workdir").and_then(|v| v.as_str()).map(String::from),
        };
        {
          let mut st = self.inner.lock().await;
          if let Some(idx) = st.store.external_agents.iter().position(|e| e.id == rec.id) {
            st.store.external_agents[idx] = rec;
          } else {
            st.store.external_agents.insert(0, rec);
          }
        }
        Ok(serde_json::to_value(self.persist_and_emit(app).await).unwrap())
      }

      "deleteExternalAgent" => {
        let id = arg0.as_str().ok_or("ID anggota eksternal tidak disertakan")?;
        {
          let mut st = self.inner.lock().await;
          st.store.external_agents.retain(|e| e.id != id);
          for g in &mut st.store.group_chats {
            g.members.retain(|m| m.id != id);
          }
        }
        Ok(serde_json::to_value(self.persist_and_emit(app).await).unwrap())
      }

      // ---- Skills & Plugins ----
      "upsertSkill" => {
        let id = arg0.get("id").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).map(String::from);
        let name = arg0.get("name").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
        if name.is_empty() { return Err("Nama Skill tidak boleh kosong".into()); }
        let raw_slug = arg0.get("slug").and_then(|v| v.as_str()).unwrap_or("").trim();
        let slug = if raw_slug.is_empty() { slugify_skill_name(&name) } else { slugify_skill_name(raw_slug) };
        let rec = SkillRecord {
          id: id.unwrap_or_else(|| uuid::Uuid::new_v4().to_string()),
          name,
          slug,
          description: arg0.get("description").and_then(|v| v.as_str()).unwrap_or("").to_string(),
          category: arg0.get("category").and_then(|v| v.as_str()).unwrap_or("Kustom").to_string(),
          content: arg0.get("content").and_then(|v| v.as_str()).unwrap_or("").to_string(),
          enabled: arg0.get("enabled").and_then(|v| v.as_bool()).unwrap_or(true),
          scope: arg0.get("scope").and_then(|v| v.as_str()).unwrap_or("global").to_string(),
          source_path: None,
          plugin_id: None,
          updated_at_ms: now_ms(),
        };
        {
          let mut st = self.inner.lock().await;
          if let Some(idx) = st.store.skills.iter().position(|s| s.id == rec.id) {
            st.store.skills[idx] = rec;
          } else {
            st.store.skills.insert(0, rec);
          }
        }
        self.sync_plugins_to_all(app).await;
        Ok(serde_json::to_value(self.persist_and_emit(app).await).unwrap())
      }

      "toggleSkill" => {
        let id = arg0.as_str().ok_or("ID Skill tidak disertakan")?;
        let en = arg1.as_bool().unwrap_or(true);
        {
          let mut st = self.inner.lock().await;
          if let Some(s) = st.store.skills.iter_mut().find(|x| x.id == id) {
            s.enabled = en;
          }
        }
        self.sync_plugins_to_all(app).await;
        Ok(serde_json::to_value(self.persist_and_emit(app).await).unwrap())
      }

      "deleteSkill" => {
        let id = arg0.as_str().ok_or("ID Skill tidak disertakan")?;
        {
          let mut st = self.inner.lock().await;
          st.store.skills.retain(|s| s.id != id);
        }
        self.sync_plugins_to_all(app).await;
        Ok(serde_json::to_value(self.persist_and_emit(app).await).unwrap())
      }

      "importSkillMarkdownFiles" => {
        let mut imported = 0usize;
        if let Some(files) = rfd::FileDialog::new()
          .add_filter("Markdown", &["md", "markdown"])
          .pick_files()
        {
          let mut st = self.inner.lock().await;
          for f in files {
            if let Ok(raw) = fs::read_to_string(&f) {
              let fb = f.file_stem().and_then(|s| s.to_str()).unwrap_or("skill");
              let rec = parse_skill_markdown(&raw, fb, Some(f.to_string_lossy().to_string()));
              if let Some(idx) = st.store.skills.iter().position(|s| s.slug == rec.slug) {
                st.store.skills[idx] = rec;
              } else {
                st.store.skills.insert(0, rec);
              }
              imported += 1;
            }
          }
          st.notice = Some(format!("{imported} SKILL.md telah diimpor"));
        }
        self.sync_plugins_to_all(app).await;
        let snap = self.persist_and_emit(app).await;
        Ok(json!({ "snapshot": snap, "imported": imported }))
      }

      "scanLocalSkillsFolder" => {
        let target_dir = arg0
          .as_str()
          .filter(|s| !s.is_empty())
          .map(PathBuf::from)
          .or_else(|| rfd::FileDialog::new().pick_folder());
        let Some(dir) = target_dir else {
          let snap = self.emit_snapshot(app).await;
          return Ok(json!({ "snapshot": snap, "imported": 0, "dirPath": Value::Null }));
        };
        let found = scan_local_skills_directory(&dir);
        let count = found.len();
        {
          let mut st = self.inner.lock().await;
          for rec in found {
            if let Some(idx) = st.store.skills.iter().position(|s| s.slug == rec.slug) {
              st.store.skills[idx] = rec;
            } else {
              st.store.skills.insert(0, rec);
            }
          }
          st.store.settings.skills_watch_dir = dir.to_string_lossy().to_string();
          st.notice = Some(format!("{count} Skill telah diimpor dari pemindaian direktori"));
        }
        self.sync_plugins_to_all(app).await;
        let snap = self.persist_and_emit(app).await;
        Ok(json!({ "snapshot": snap, "imported": count, "dirPath": dir.to_string_lossy() }))
      }

      "exportSkillMarkdown" => {
        let id = arg0.as_str().ok_or("ID Skill tidak disertakan")?;
        let sk = self
          .inner
          .lock()
          .await
          .store
          .skills
          .iter()
          .find(|s| s.id == id)
          .cloned()
          .ok_or("Skill tidak ada")?;
        if let Some(path) = rfd::FileDialog::new()
          .set_file_name(&format!("{}-SKILL.md", sk.slug))
          .save_file()
        {
          fs::write(&path, serialize_skill_markdown(&sk)).map_err(|e| e.to_string())?;
          return Ok(json!({ "savedPath": path.to_string_lossy() }));
        }
        Ok(json!({ "savedPath": Value::Null }))
      }

      "attachSkillToGroup" => {
        let sid = arg0.as_str().ok_or("skillId tidak disertakan")?;
        let gid = arg1.as_str().ok_or("groupId tidak disertakan")?;
        {
          let mut st = self.inner.lock().await;
          let sk = st.store.skills.iter().find(|s| s.id == sid).cloned().ok_or("Skill tidak ada")?;
          let g = st.store.group_chats.iter_mut().find(|x| x.id == gid).ok_or("Chat grup tidak ada")?;
          if let Some(existing) = g.shared_skills.iter_mut().find(|x| x.name == sk.name) {
            existing.content = sk.content;
            existing.enabled = true;
          } else {
            g.shared_skills.push(GroupSharedSkill {
              id: uuid::Uuid::new_v4().to_string(),
              name: sk.name.clone(),
              description: sk.description,
              content: sk.content,
              enabled: true,
              global_skill_id: Some(sk.id),
            });
          }
          st.notice = Some(format!("\"{}\" telah dipasang ke chat grup", sk.name));
        }
        Ok(serde_json::to_value(self.persist_and_emit(app).await).unwrap())
      }

      "togglePlugin" => {
        let pid = arg0.as_str().ok_or("pluginId tidak disertakan")?;
        let en = arg1.as_bool().unwrap_or(true);
        {
          let mut st = self.inner.lock().await;
          let pl = st.store.plugins.iter_mut().find(|p| p.id == pid).ok_or("Plugin tidak ada")?;
          pl.enabled = en;
          if pid == "builtin-auto-approve" {
            st.store.settings.auto_approve = en;
          }
          for sk in &mut st.store.skills {
            if sk.plugin_id.as_deref() == Some(pid) {
              sk.enabled = en;
            }
          }
        }
        self.sync_plugins_to_all(app).await;
        Ok(serde_json::to_value(self.persist_and_emit(app).await).unwrap())
      }

      "updatePluginConfig" => {
        let pid = arg0.as_str().ok_or("pluginId tidak disertakan")?;
        {
          let mut st = self.inner.lock().await;
          let pl = st.store.plugins.iter_mut().find(|p| p.id == pid).ok_or("Plugin tidak ada")?;
          if let Some(obj) = arg1.as_object() {
            for (k, v) in obj {
              pl.config.insert(k.clone(), v.clone());
            }
          }
          if let Some(css) = arg2.as_str() {
            pl.custom_css = Some(css.to_string());
          }
          if pid == "builtin-quota-keepalive" {
            if let Some(iv) = pl.config.get("intervalMins").and_then(|v| v.as_i64()) {
              st.store.settings.silent_sync_interval_mins = iv.clamp(0, 120) as i32;
            }
          }
        }
        self.sync_plugins_to_all(app).await;
        Ok(serde_json::to_value(self.persist_and_emit(app).await).unwrap())
      }

      "installCustomPlugin" => {
        let raw = arg0.as_str().unwrap_or("");
        let pl = validate_custom_plugin_manifest(raw)?;
        {
          let mut st = self.inner.lock().await;
          if let Some(idx) = st.store.plugins.iter().position(|p| p.id == pl.id) {
            st.store.plugins[idx] = pl.clone();
          } else {
            st.store.plugins.push(pl.clone());
          }
          if let Some(bundled) = &pl.bundled_skills {
            st.store.skills.retain(|s| s.plugin_id.as_deref() != Some(pl.id.as_str()));
            for bs in bundled {
              st.store.skills.insert(
                0,
                SkillRecord {
                  id: uuid::Uuid::new_v4().to_string(),
                  name: bs.name.clone(),
                  slug: bs.slug.clone().unwrap_or_else(|| slugify_skill_name(&bs.name)),
                  description: bs.description.clone(),
                  category: bs.category.clone().unwrap_or_else(|| pl.name.clone()),
                  content: bs.content.clone(),
                  enabled: pl.enabled,
                  scope: "global".into(),
                  source_path: None,
                  plugin_id: Some(pl.id.clone()),
                  updated_at_ms: now_ms(),
                },
              );
            }
          }
          st.notice = Some(format!("Plugin \"{}\" telah terpasang", pl.name));
        }
        self.sync_plugins_to_all(app).await;
        Ok(serde_json::to_value(self.persist_and_emit(app).await).unwrap())
      }

      "importPluginJsonFile" => {
        if let Some(path) = rfd::FileDialog::new().add_filter("JSON", &["json"]).pick_file() {
          let raw = fs::read_to_string(&path).map_err(|e| e.to_string())?;
          let pl = validate_custom_plugin_manifest(&raw)?;
          let snap = Box::pin(self.dispatch(app, "installCustomPlugin", vec![Value::String(raw)])).await?;
          return Ok(json!({ "snapshot": snap, "pluginName": pl.name }));
        }
        let snap = self.emit_snapshot(app).await;
        Ok(json!({ "snapshot": snap, "pluginName": Value::Null }))
      }

      "exportPluginJson" => {
        let pid = arg0.as_str().ok_or("pluginId tidak disertakan")?;
        let pl = self.inner.lock().await.store.plugins.iter().find(|p| p.id == pid).cloned().ok_or("Plugin tidak ada")?;
        if let Some(path) = rfd::FileDialog::new().set_file_name(&format!("{}.muse-plugin.json", pl.id)).save_file() {
          fs::write(&path, serde_json::to_string_pretty(&pl).unwrap()).map_err(|e| e.to_string())?;
          return Ok(json!({ "savedPath": path.to_string_lossy() }));
        }
        Ok(json!({ "savedPath": Value::Null }))
      }

      "deletePlugin" => {
        let pid = arg0.as_str().ok_or("pluginId tidak disertakan")?;
        {
          let mut st = self.inner.lock().await;
          let idx = st.store.plugins.iter().position(|p| p.id == pid).ok_or("Plugin tidak ada")?;
          if st.store.plugins[idx].builtin {
            return Err("Plugin bawaan tidak dapat dihapus".into());
          }
          st.store.plugins.remove(idx);
          st.store.skills.retain(|s| s.plugin_id.as_deref() != Some(pid));
        }
        self.sync_plugins_to_all(app).await;
        Ok(serde_json::to_value(self.persist_and_emit(app).await).unwrap())
      }

      "runPluginWebhook" => {
        let pid = arg0.as_str().ok_or("pluginId tidak disertakan")?;
        let wid = arg1.as_str().ok_or("webhookId tidak disertakan")?;
        let input = arg2.as_str().unwrap_or("");
        let (action, acc_name) = {
          let st = self.inner.lock().await;
          let pl = st.store.plugins.iter().find(|p| p.id == pid && p.enabled).ok_or("Plugin belum diaktifkan")?;
          let act = pl
            .webhooks
            .as_ref()
            .and_then(|w| w.iter().find(|x| x.id == wid))
            .cloned()
            .ok_or("Webhook tidak ada")?;
          let acc = st
            .store
            .accounts
            .iter()
            .find(|a| Some(a.id.as_str()) == st.active_account_id.as_deref())
            .map(|a| a.alias.clone())
            .unwrap_or_default();
          (act, acc)
        };
        let out = execute_plugin_webhook(&action, input, &acc_name, "https://muse.ai/").await?;
        if action.insert_mode.as_deref() == Some("copy") {
          if let Ok(mut cb) = arboard::Clipboard::new() {
            let _ = cb.set_text(out.clone());
          }
        }
        Ok(json!({ "output": out }))
      }

      // ---- Settings & Adapters ----
      "saveSiteAdapterOverrides" => {
        let raw = arg0.as_str().unwrap_or("").trim();
        let arr: Vec<SiteAdapterConfig> = if raw.is_empty() {
          vec![]
        } else {
          serde_json::from_str(raw).map_err(|_| "Format JSON adaptasi situs tidak valid".to_string())?
        };
        {
          let mut st = self.inner.lock().await;
          st.store.site_adapter_overrides = arr;
          st.notice = Some("Aturan adaptasi situs telah diperbarui".into());
        }
        Ok(serde_json::to_value(self.persist_and_emit(app).await).unwrap())
      }

      "resetSiteAdapterOverrides" => {
        {
          let mut st = self.inner.lock().await;
          st.store.site_adapter_overrides.clear();
          st.notice = Some("Aturan adaptasi situs Muse bawaan telah dipulihkan".into());
        }
        Ok(serde_json::to_value(self.persist_and_emit(app).await).unwrap())
      }

      "updateSettings" => {
        {
          let mut st = self.inner.lock().await;
          if let Some(t) = arg0.get("theme").and_then(|v| v.as_str()) {
            st.store.settings.theme = t.into();
          }
          if let Some(m) = arg0.get("minimizeToTray").and_then(|v| v.as_bool()) {
            st.store.settings.minimize_to_tray = m;
          }
          if let Some(a) = arg0.get("autoApprove").and_then(|v| v.as_bool()) {
            st.store.settings.auto_approve = a;
            if let Some(p) = st.store.plugins.iter_mut().find(|p| p.id == "builtin-auto-approve") {
              p.enabled = a;
            }
          }
          if let Some(lim) = arg0.get("sameProxyWarmLimit").and_then(|v| v.as_i64()) {
            let c = lim.clamp(1, MAX_WARM_VIEWS as i64) as i32;
            st.store.settings.same_proxy_warm_limit = c;
            st.store.settings.isolate_same_proxy_keep_alive = c <= 1;
          } else if let Some(iso) = arg0.get("isolateSameProxyKeepAlive").and_then(|v| v.as_bool()) {
            st.store.settings.isolate_same_proxy_keep_alive = iso;
            st.store.settings.same_proxy_warm_limit = if iso { 1 } else { st.store.settings.same_proxy_warm_limit.max(2) };
          }
          if let Some(pbg) = arg0.get("pauseBackgroundConnections").and_then(|v| v.as_bool()) {
            st.store.settings.pause_background_connections = pbg;
          }
          if let Some(dn) = arg0.get("desktopNotifications").and_then(|v| v.as_bool()) {
            st.store.settings.desktop_notifications = dn;
          }
          if let Some(mode) = arg0.get("accountSortMode").and_then(|v| v.as_str()) {
            st.store.settings.account_sort_mode =
              if mode == "activity" { "activity".into() } else { "manual".into() };
          }
          if let Some(iv) = arg0.get("silentSyncIntervalMins").and_then(|v| v.as_i64()) {
            st.store.settings.silent_sync_interval_mins = iv.clamp(0, 120) as i32;
          }
          if let Some(acu) = arg0.get("autoCheckUpdates").and_then(|v| v.as_bool()) {
            st.store.settings.auto_check_updates = acu;
          }
        }
        self.sync_plugins_to_all(app).await;
        Ok(serde_json::to_value(self.persist_and_emit(app).await).unwrap())
      }

      "checkForUpdates" => {
        let silent = arg0.as_bool().unwrap_or(false);
        Ok(serde_json::to_value(self.perform_update_check(app, silent).await).unwrap())
      }

      "installUpdate" => {
        let (dl_url, asset_name, checksum_url, exp_size) = {
          let mut st = self.inner.lock().await;
          let url = st
            .update_state
            .download_url
            .clone()
            .filter(|u| !u.is_empty())
            .ok_or("Release saat ini belum menyertakan installer Windows, klik \"Buka GitHub\" untuk mengunduh manual")?;
          let asset_name = st.update_state.asset_name.clone();
          let checksum_url = st.update_state.checksum_url.clone();
          let sz = st.update_state.asset_size;
          st.update_state.status = "downloading".into();
          st.update_state.progress = 0.05;
          st.update_state.message = Some("Mengunduh installer Windows…".into());
          (url, asset_name, checksum_url, sz)
        };
        self.emit_snapshot(app).await;
        let mgr_prog = Arc::clone(self);
        let app_prog = app.clone();
        let res = download_and_launch_windows_installer(
          &dl_url,
          asset_name.as_deref(),
          checksum_url.as_deref(),
          exp_size,
          move |prog, msg| {
            let m = Arc::clone(&mgr_prog);
            let a = app_prog.clone();
            tauri::async_runtime::spawn(async move {
              {
                let mut st = m.inner.lock().await;
                st.update_state.status = if prog >= 1.0 { "installing".into() } else { "downloading".into() };
                st.update_state.progress = prog;
                st.update_state.message = Some(msg);
              }
              m.emit_snapshot(&a).await;
            });
          },
        )
        .await;
        match res {
          Ok(_) => {
            let snap = self.emit_snapshot(app).await;
            let app_exit = app.clone();
            tauri::async_runtime::spawn(async move {
              tokio::time::sleep(Duration::from_millis(800)).await;
              app_exit.exit(0);
            });
            Ok(serde_json::to_value(snap).unwrap())
          }
          Err(e) => {
            {
              let mut st = self.inner.lock().await;
              st.update_state.status = "error".into();
              st.update_state.message = Some(e.clone());
            }
            self.emit_snapshot(app).await;
            Err(e)
          }
        }
      }

      // ---- Backup & WebDAV ----
      "exportEncryptedBackup" => {
        let pass = arg0.as_str().unwrap_or("");
        let payload = self.build_backup_payload().await;
        let env = encrypt_backup_payload(&payload, pass)?;
        if let Some(path) = rfd::FileDialog::new()
          .set_file_name("muse-switcher-backup.musebackup")
          .save_file()
        {
          fs::write(&path, serde_json::to_string_pretty(&env).unwrap()).map_err(|e| e.to_string())?;
          {
            let mut st = self.inner.lock().await;
            st.notice = Some(format!("{} akun telah diekspor terenkripsi", env.summary.account_count));
          }
          self.emit_snapshot(app).await;
          return Ok(json!({
            "savedPath": path.to_string_lossy(),
            "accountCount": env.summary.account_count,
            "cookieAccountCount": env.summary.cookie_account_count
          }));
        }
        Ok(json!({ "savedPath": Value::Null, "accountCount": env.summary.account_count, "cookieAccountCount": env.summary.cookie_account_count }))
      }

      "importEncryptedBackup" => {
        let pass = arg0.as_str().unwrap_or("");
        if let Some(path) = rfd::FileDialog::new().pick_file() {
          let raw = fs::read(&path).map_err(|e| e.to_string())?;
          let payload = decrypt_backup_envelope(&raw, pass)?;
          let summary = self.merge_backup_payload(app, payload).await;
          // Pemulihan mode terkunci: impor yang berhasil membuka kunci
          // dengan DEK baru (berkas lama yang tak terbaca digantikan).
          {
            let mut st = self.inner.lock().await;
            Self::unlock_store_after_recovery(&mut st)?;
          }
          let snap = self.persist_and_emit(app).await;
          return Ok(json!({ "snapshot": snap, "summary": summary }));
        }
        let snap = self.emit_snapshot(app).await;
        Ok(json!({ "snapshot": snap, "summary": Value::Null }))
      }

      "importLegacyChromeExport" => {
        if let Some(path) = rfd::FileDialog::new().add_filter("JSON", &["json"]).pick_file() {
          let raw = fs::read_to_string(&path).map_err(|e| e.to_string())?;
          let accounts = parse_legacy_chrome_export(&raw)?;
          let count = accounts.len();
          {
            let mut st = self.inner.lock().await;
            for item in accounts {
              let (exp, sess) = summarize_cookie_expiry(&item.cookies);
              st.store.accounts.push(MuseAccountRecord {
                id: uuid::Uuid::new_v4().to_string(),
                alias: item.alias,
                email: extract_email_hint_from_cookies(&item.cookies),
                display_name: None,
                note: item.note,
                created_at_ms: item.saved_at,
                auto_alias: false,
                proxy_url: None,
                timezone: None,
                avatar_url: None,
                quota_text: None,
                quota_percent: None,
                quota_detail: None,
                auth_state: if item.cookies.is_empty() { "unknown".into() } else { "authenticated".into() },
                cookie_expires_at_ms: exp,
                cookie_session_only: sess,
                last_synced_at_ms: None,
                pinned: false,
                tags: vec![],
                email_locked: false,
                notifications_muted: false,
                unread_count: 0,
                last_activity_at_ms: None,
                quota_warned_cycle_key: None,
                quota_warned_level: 0,
              });
            }
            if st.active_account_id.is_none() {
              st.active_account_id = st.store.accounts.first().map(|a| a.id.clone());
            }
            st.notice = Some(format!("{count} akun versi lama telah diimpor"));
          }
          let snap = self.persist_and_emit(app).await;
          return Ok(json!({ "snapshot": snap, "imported": count }));
        }
        let snap = self.emit_snapshot(app).await;
        Ok(json!({ "snapshot": snap, "imported": 0 }))
      }

      "testWebDav" => {
        let cfg: WebDavConfig = serde_json::from_value(arg0).map_err(|_| "Konfigurasi WebDAV tidak valid")?;
        {
          let mut st = self.inner.lock().await;
          st.store.settings.webdav = cfg.clone();
          Self::persist_locked(&mut st);
        }
        Ok(serde_json::to_value(test_webdav_connection(&cfg).await?).unwrap())
      }

      "pushWebDav" => {
        let cfg: WebDavConfig = serde_json::from_value(arg0).map_err(|_| "Konfigurasi WebDAV tidak valid")?;
        let pass = arg1.as_str().unwrap_or("");
        {
          let mut st = self.inner.lock().await;
          st.store.settings.webdav = cfg.clone();
          Self::persist_locked(&mut st);
        }
        let payload = self.build_backup_payload().await;
        let res = push_encrypted_webdav(&cfg, &payload, pass).await?;
        {
          let mut st = self.inner.lock().await;
          st.notice = Some(format!("{} akun telah diunggah terenkripsi ke WebDAV", res.account_count));
        }
        self.emit_snapshot(app).await;
        Ok(serde_json::to_value(res).unwrap())
      }

      "pullWebDav" => {
        let cfg: WebDavConfig = serde_json::from_value(arg0).map_err(|_| "Konfigurasi WebDAV tidak valid")?;
        let pass = arg1.as_str().unwrap_or("");
        {
          let mut st = self.inner.lock().await;
          st.store.settings.webdav = cfg.clone();
          Self::persist_locked(&mut st);
        }
        let payload = pull_encrypted_webdav(&cfg, pass).await?;
        let summary = self.merge_backup_payload(app, payload).await;
        // Pemulihan mode terkunci lewat WebDAV, sama seperti impor backup.
        {
          let mut st = self.inner.lock().await;
          Self::unlock_store_after_recovery(&mut st)?;
        }
        let snap = self.persist_and_emit(app).await;
        Ok(json!({ "snapshot": snap, "summary": summary }))
      }

      // Reset eksplisit store yang terkunci. Hanya jalan dari banner
      // pemulihan setelah konfirmasi UI; argumen wajib persis "RESET"
      // agar tidak bisa terpicu tidak sengaja. Berkas lama yang tidak
      // bisa dibuka dihapus dan diganti envelope v4 baru berisi store
      // default di memori (akun/grup/pengaturan lama hilang).
      "resetLockedStore" => {
        if arg0.as_str() != Some("RESET") {
          return Err("Reset store dibatalkan: konfirmasi tidak valid".into());
        }
        {
          let mut st = self.inner.lock().await;
          if st.store_locked_message.is_none() {
            return Err("Store tidak sedang terkunci; reset tidak diperlukan".into());
          }
          let key = StoreKeyMaterial::generate()?;
          save_store_atomic(&st.store, &st.store_path, &key)?;
          crate::store_crypto::remove_pre_v4_backup(&st.store_path);
          st.store_key = Some(key);
          st.store_locked_message = None;
          st.notice = Some(
            "Store lama yang terkunci telah direset. Store baru terenkripsi (v4) telah dibuat."
              .into(),
          );
        }
        let snap = self.persist_and_emit(app).await;
        Ok(serde_json::to_value(snap).unwrap())
      }

      _ => Err(format!("Metode tidak dikenal: {method}")),
    }
  }

  async fn active_muse_webview(&self, app: &AppHandle) -> Option<tauri::Webview> {
    let label = {
      let st = self.inner.lock().await;
      let id = st.active_account_id.as_ref()?;
      st.warm_pool.get(id)?.webview_label.clone()
    };
    app.get_webview(&label)
  }

  async fn inject_cookies_via_js(&self, app: &AppHandle, account_id: &str, cookies: &[CookieSpec]) {
    let label = {
      let st = self.inner.lock().await;
      match st.warm_pool.get(account_id) {
        Some(e) => e.webview_label.clone(),
        None => return,
      }
    };
    if let Some(wv) = app.get_webview(&label) {
      let mut stmts = String::new();
      for c in cookies {
        if !c.http_only && is_muse_allowed_cookie_domain(&c.domain) {
          let line = format!("{}={}; path={}; secure", c.name, c.value, c.path);
          if let Ok(js_str) = serde_json::to_string(&line) {
            stmts.push_str(&format!("try{{document.cookie={js_str};}}catch(_){{}}"));
          }
        }
      }
      if !stmts.is_empty() {
        let _ = wv.eval(&format!("(() => {{{stmts}}})();"));
      }
    }
  }

  fn pick_best_quota_locked(&self, st: &InnerState, excluding: Option<&str>) -> Option<String> {
    let mut cands: Vec<(MuseAccountRecord, AccountQuotaEval)> = st
      .store
      .accounts
      .iter()
      .filter(|a| {
        Some(a.id.as_str()) != excluding
          && a.auth_state != "logged_out"
          && !st.account_errors.contains_key(&a.id)
      })
      .map(|a| (a.clone(), evaluate_account_quota(a)))
      .collect();
    cands.sort_by_key(|(_, e)| (e.tier, e.effective_used_percent));
    cands.first().map(|(a, _)| a.id.clone())
  }

  async fn build_backup_payload(&self) -> BackupPayload {
    let st = self.inner.lock().await;
    BackupPayload {
      version: 1,
      exported_at_ms: now_ms(),
      accounts: st.store.accounts.clone(),
      account_cookies: HashMap::new(),
      group_chats: st.store.group_chats.clone(),
      external_agents: st.store.external_agents.clone(),
      skills: st.store.skills.clone(),
      plugins: st.store.plugins.clone(),
      workspaces: st.store.workspaces.clone(),
      site_adapter_overrides: st.store.site_adapter_overrides.clone(),
    }
  }

  async fn merge_backup_payload(&self, app: &AppHandle, payload: BackupPayload) -> SyncImportSummary {
    let mut s = SyncImportSummary {
      added_accounts: 0,
      updated_accounts: 0,
      imported_cookie_accounts: 0,
      merged_groups: 0,
      merged_workspaces: 0,
      merged_external_agents: 0,
      merged_skills: 0,
      merged_plugins: 0,
    };
    {
      let mut st = self.inner.lock().await;
      for acc in payload.accounts {
        if let Some(ex) = st.store.accounts.iter_mut().find(|a| a.id == acc.id) {
          if ex.email.is_none() { ex.email = acc.email; }
          if ex.proxy_url.is_none() { ex.proxy_url = acc.proxy_url; }
          if ex.timezone.is_none() { ex.timezone = acc.timezone; }
          s.updated_accounts += 1;
        } else {
          st.store.accounts.push(acc);
          s.added_accounts += 1;
        }
      }
      for e in payload.external_agents {
        if !st.store.external_agents.iter().any(|x| x.id == e.id) {
          st.store.external_agents.push(e);
          s.merged_external_agents += 1;
        }
      }
      for g in payload.group_chats {
        if !st.store.group_chats.iter().any(|x| x.id == g.id) {
          st.store.group_chats.push(g);
          s.merged_groups += 1;
        }
      }
      // Simpan pasangan id/slug skill payload untuk pemetaan referensi
      // workspace setelah merge (payload.skills dipindahkan loop berikut).
      let payload_skill_refs: Vec<(String, String)> = payload
        .skills
        .iter()
        .map(|sk| (sk.id.clone(), sk.slug.clone()))
        .collect();
      for sk in payload.skills {
        if !st.store.skills.iter().any(|x| x.slug == sk.slug) {
          st.store.skills.push(sk);
          s.merged_skills += 1;
        }
      }
      for pl in payload.plugins {
        if !pl.builtin && !st.store.plugins.iter().any(|x| x.id == pl.id) {
          st.store.plugins.push(pl);
          s.merged_plugins += 1;
        }
      }
      st.store.plugins = ensure_builtin_plugins(st.store.plugins.clone());
      // Workspace di-merge setelah akun/grup/skill agar referensinya bisa
      // dinormalisasi terhadap koleksi hasil merge. Skill yang slug-nya
      // sudah ada lokal dipetakan dari id payload ke id lokal.
      let skill_id_remap: HashMap<String, String> = payload_skill_refs
        .iter()
        .filter_map(|(pid, slug)| {
          st.store
            .skills
            .iter()
            .find(|x| &x.slug == slug)
            .map(|local| (pid.clone(), local.id.clone()))
        })
        .collect();
      for mut w in payload.workspaces {
        if w.id.is_empty()
          || w.name.trim().is_empty()
          || st.store.workspaces.iter().any(|x| x.id == w.id)
        {
          continue;
        }
        w.name = w.name.trim().chars().take(60).collect();
        w.note = w.note.chars().take(500).collect();
        w.section = normalize_workspace_section(Some(&w.section));
        w.icon = normalize_workspace_icon(Some(&w.icon));
        w.project_url = normalize_workspace_url(Some(&w.project_url)).unwrap_or_default();
        w.folder_path = normalize_workspace_folder(Some(&w.folder_path));
        if let Some(acc_id) = &w.account_id {
          if !st.store.accounts.iter().any(|a| &a.id == acc_id) {
            w.account_id = None;
          }
        }
        if let Some(gid) = &w.group_id {
          if !st.store.group_chats.iter().any(|g| &g.id == gid) {
            w.group_id = None;
          }
        }
        let global_skill_ids: HashSet<&str> = st
          .store
          .skills
          .iter()
          .filter(|sk| sk.scope != "group_chat")
          .map(|sk| sk.id.as_str())
          .collect();
        let remapped: Vec<String> = w
          .skill_ids
          .iter()
          .map(|id| skill_id_remap.get(id).cloned().unwrap_or_else(|| id.clone()))
          .collect();
        w.skill_ids = clean_workspace_id_list(&remapped)
          .into_iter()
          .filter(|id| global_skill_ids.contains(id.as_str()))
          .collect();
        let prompt_ids: HashSet<&str> =
          st.store.quick_prompts.iter().map(|q| q.id.as_str()).collect();
        w.quick_prompt_ids = clean_workspace_id_list(&w.quick_prompt_ids)
          .into_iter()
          .filter(|id| prompt_ids.contains(id.as_str()))
          .collect();
        st.store.workspaces.push(w);
        s.merged_workspaces += 1;
      }
      if st.active_account_id.is_none() {
        st.active_account_id = st.store.accounts.first().map(|a| a.id.clone());
      }
    }
    self.sync_plugins_to_all(app).await;
    s
  }

  // ---- Group Chat Engine ----
  fn eligible_members_locked(st: &InnerState, group: &GroupChatRecord) -> Vec<EligibleMember> {
    let mut out = Vec::new();
    for m in &group.members {
      if m.kind == "muse" {
        if let Some(acc) = st.store.accounts.iter().find(|a| a.id == m.id) {
          if acc.auth_state != "logged_out" && !st.account_errors.contains_key(&acc.id) {
            out.push(EligibleMember {
              key: m.clone(),
              alias: acc.alias.clone(),
            });
          }
        }
      } else if let Some(ext) = st.store.external_agents.iter().find(|e| e.id == m.id) {
        out.push(EligibleMember {
          key: m.clone(),
          alias: ext.name.clone(),
        });
      }
    }
    out
  }

  /// Reserve anggota tujuan grup di muka (semua mode) agar webview mereka
  /// tidak ter-evict dari warm pool (batas akun jaringan sama) dan tidak
  /// disuspend selama pekerjaan berjalan. Setiap reserve WAJIB dipasangkan
  /// dengan release_group_members di semua jalur keluar.
  ///
  /// Hitungan memakai in_flight_group_counts yang sama dengan
  /// run_single_member_turn: reserve menaikkan hitungan, turn menaikkan
  /// lagi lalu menurunkannya sendiri, release menurunkan sisa reserve.
  /// Jadi busy_members baru lepas setelah keduanya selesai, tanpa
  /// double-count yang menggantung.
  async fn reserve_group_members(&self, keys: &[MemberKey]) {
    if keys.is_empty() {
      return;
    }
    let mut st = self.inner.lock().await;
    for k in keys {
      let busy_key = k.key_id();
      *st.in_flight_group_counts.entry(busy_key.clone()).or_insert(0) += 1;
      st.busy_members.insert(busy_key);
    }
  }

  async fn release_group_members(&self, app: &AppHandle, keys: &[MemberKey]) {
    if keys.is_empty() {
      return;
    }
    let mut st = self.inner.lock().await;
    for k in keys {
      let busy_key = k.key_id();
      if let Some(c) = st.in_flight_group_counts.get_mut(&busy_key) {
        *c = c.saturating_sub(1);
        if *c == 0 {
          st.in_flight_group_counts.remove(&busy_key);
          st.busy_members.remove(&busy_key);
        }
      }
    }
    // Terapkan ulang layout: anggota yang selesai boleh disuspend lagi
    // sesuai pengaturan akun latar.
    Self::apply_layout_locked(app, &mut st);
  }

  /// URL thread grup yang boleh disimpan/dinavigasikan: hanya https di
  /// muse.ai (atau subdomainnya) dan berbentuk URL thread menurut pola
  /// adapter, bukan halaman awal/login/pengaturan.
  fn valid_group_thread_url(raw: &str, adapter: &SiteAdapterConfig) -> Option<String> {
    let mut url = Url::parse(raw.trim()).ok()?;
    if url.scheme() != "https" {
      return None;
    }
    let host = url.host_str()?.to_lowercase();
    if host != "muse.ai" && !host.ends_with(".muse.ai") {
      return None;
    }
    let path = url.path().to_lowercase();
    if path.len() <= 1
      || path.starts_with("/login")
      || path.starts_with("/signin")
      || path.starts_with("/signup")
      || path.starts_with("/auth")
      || path.starts_with("/settings")
      || path.starts_with("/profile")
      || path.starts_with("/account")
      || path.starts_with("/blocked")
    {
      return None;
    }
    if !adapter.thread_url_patterns.is_empty() {
      let path_and_query = match url.query() {
        Some(q) => format!("{path}?{q}"),
        None => path.clone(),
      };
      let is_thread = adapter
        .thread_url_patterns
        .iter()
        .any(|pat| !pat.trim().is_empty() && path_and_query.contains(&pat.trim().to_lowercase()));
      if !is_thread {
        return None;
      }
    }
    url.set_fragment(None);
    Some(url.to_string())
  }

  fn same_group_url(a: &str, b: &str) -> bool {
    a.trim().trim_end_matches('/') == b.trim().trim_end_matches('/')
  }

  /// Simpan URL thread akun anggota untuk grup ini (kunci key_id anggota)
  /// setelah kirim sukses. "Topik Baru" mengosongkan ikatan ini.
  async fn capture_group_thread_binding(
    &self,
    group_id: &str,
    member: &EligibleMember,
    raw_url: &str,
    adapter: &SiteAdapterConfig,
  ) {
    let Some(url) = Self::valid_group_thread_url(raw_url, adapter) else {
      return;
    };
    let mut st = self.inner.lock().await;
    if let Some(g) = st.store.group_chats.iter_mut().find(|g| g.id == group_id) {
      g.thread_bindings.insert(member.key.key_id(), url);
    }
  }

  fn pick_auto_channel_locked(
    st: &InnerState,
    group: &GroupChatRecord,
    channel: &str,
    eligible: &[EligibleMember],
    excluded: &[MemberKey],
  ) -> Result<EligibleMember, String> {
    let now = now_ms();
    let mut usable: Vec<(EligibleMember, bool, bool, AccountQuotaEval, i64)> = Vec::new();
    for m in eligible.iter().filter(|m| m.key.kind == channel && !excluded.contains(&m.key)) {
      let ev = if m.key.kind == "muse" {
        let Some(acc) = st.store.accounts.iter().find(|a| a.id == m.key.id) else { continue };
        evaluate_account_quota(acc)
      } else {
        AccountQuotaEval { depleted: false, sticky_ok: true, tier: 3, effective_used_percent: 50 }
      };
      if ev.depleted { continue; }
      let k = m.key.key_id();
      usable.push((
        m.clone(),
        st.cooldown_until_ms.get(&k).copied().unwrap_or(0) > now,
        st.busy_members.contains(&k),
        ev,
        st.last_assigned_ms.get(&k).copied().unwrap_or(0),
      ));
    }
    if usable.is_empty() {
      return Err(format!("Belum ada anggota yang tersedia di kanal \"{channel}\""));
    }
    let sticky_k = format!("{}:{channel}", group.id);
    if let Some(sk) = st.sticky_channel_account.get(&sticky_k) {
      if let Some(hit) = usable.iter().find(|u| &u.0.key == sk && !u.1 && !u.2 && u.3.sticky_ok) {
        return Ok(hit.0.clone());
      }
    }
    usable.sort_by_key(|u| (u.1, u.2, u.3.tier, u.3.effective_used_percent, u.4));
    Ok(usable[0].0.clone())
  }

  /// Gerbang konfirmasi desktop sebelum CLI lokal dijalankan. Menahan
  /// eksekusi secara async tanpa memegang Mutex InnerState saat menunggu.
  async fn confirm_cli_execution(
    self: &Arc<Self>,
    app: &AppHandle,
    group_id: &str,
    member: &EligibleMember,
    agent: &ExternalAgentRecord,
    raw_content: &str,
    origin: CliTriggerOrigin,
  ) -> CliGateOutcome {
    let trust_key = cli_trust_key(group_id, agent);
    let (tx, rx) = tokio::sync::oneshot::channel::<CliConfirmDecision>();
    {
      let mut st = self.inner.lock().await;
      let trusted = st.trusted_cli_keys.contains(&trust_key);
      if !origin.requires_confirmation(trusted) {
        return CliGateOutcome::Allowed;
      }
      let group_name = st
        .store
        .group_chats
        .iter()
        .find(|g| g.id == group_id)
        .map(|g| g.name.clone())
        .unwrap_or_default();
      st.pending_cli_gates.push(PendingCliGate {
        info: PendingCliConfirmation {
          id: uuid::Uuid::new_v4().to_string(),
          group_id: group_id.to_string(),
          group_name,
          agent_name: member.alias.clone(),
          command_summary: cli_command_summary(agent),
          task_snippet: cli_task_snippet(raw_content),
          origin: origin.as_str().to_string(),
          created_at_ms: now_ms(),
        },
        trust_key,
        responder: tx,
      });
    }
    self.emit_snapshot(app).await;
    match tokio::time::timeout(Duration::from_secs(CLI_CONFIRM_TIMEOUT_SECS), rx).await {
      Ok(Ok(CliConfirmDecision::AllowOnce)) | Ok(Ok(CliConfirmDecision::TrustGroupSession)) => {
        CliGateOutcome::Allowed
      }
      Ok(Ok(CliConfirmDecision::Deny)) | Ok(Err(_)) => CliGateOutcome::Denied,
      Err(_) => {
        // Timeout = tolak. Buang antrean basi agar modal tidak menggantung.
        let mut st = self.inner.lock().await;
        st.pending_cli_gates.retain(|g| !g.responder.is_closed());
        drop(st);
        self.emit_snapshot(app).await;
        CliGateOutcome::TimedOut
      }
    }
  }

  async fn respond_cli_confirmation(
    self: &Arc<Self>,
    app: &AppHandle,
    confirmation_id: &str,
    decision: CliConfirmDecision,
  ) -> ManagerSnapshot {
    {
      let mut st = self.inner.lock().await;
      if let Some(pos) = st
        .pending_cli_gates
        .iter()
        .position(|g| g.info.id == confirmation_id)
      {
        let gate = st.pending_cli_gates.remove(pos);
        if decision == CliConfirmDecision::TrustGroupSession {
          st.trusted_cli_keys.insert(gate.trust_key.clone());
          // Lepas juga antrean lain dengan kunci persis sama.
          let mut i = 0;
          while i < st.pending_cli_gates.len() {
            if st.pending_cli_gates[i].trust_key == gate.trust_key {
              let other = st.pending_cli_gates.remove(i);
              let _ = other.responder.send(CliConfirmDecision::AllowOnce);
            } else {
              i += 1;
            }
          }
        }
        let _ = gate.responder.send(decision);
      }
    }
    self.emit_snapshot(app).await
  }

  async fn send_group_message(
    self: &Arc<Self>,
    app: &AppHandle,
    group_id: String,
    content: String,
    target_members: Option<Vec<MemberKey>>,
    auto_channels: Option<Vec<String>>,
    source: GroupSendSource,
  ) -> Result<ManagerSnapshot, String> {
    if content.is_empty() {
      return Err("Isi pesan tidak boleh kosong".into());
    }
    let (workflow_mode, jobs) = {
      let mut st = self.inner.lock().await;
      let g_idx = st.store.group_chats.iter().position(|g| g.id == group_id).ok_or("Chat grup tidak ditemukan")?;
      let g_clone = st.store.group_chats[g_idx].clone();
      let eligible = Self::eligible_members_locked(&st, &g_clone);
      if eligible.is_empty() {
        return Err("Chat grup saat ini tidak memiliki anggota online yang tersedia".into());
      }
      let parsed = parse_at_mentions(&content, &eligible);
      // Tuple ketiga = dituju eksplisit (@Nama/@saluran/@semua/chip target).
      // Fallback "semua anggota" adalah satu-satunya jalur implisit.
      let mut dispatch_list: Vec<(EligibleMember, Option<String>, bool)> = Vec::new();
      if parsed.mention_all {
        dispatch_list = eligible.iter().cloned().map(|m| (m, None, true)).collect();
      } else {
        let explicit = if !parsed.keys.is_empty() { parsed.keys } else { target_members.unwrap_or_default() };
        for k in explicit {
          if let Some(hit) = eligible.iter().find(|m| m.key == k) {
            if !dispatch_list.iter().any(|(d, _, _)| d.key == k) {
              dispatch_list.push((hit.clone(), None, true));
            }
          }
        }
        let mut all_ch = auto_channels.unwrap_or_default();
        for ch in parsed.channels {
          if !all_ch.contains(&ch) { all_ch.push(ch); }
        }
        for ch in all_ch {
          if !dispatch_list.iter().any(|(d, _, _)| d.key.kind == ch) {
            let excl: Vec<MemberKey> = dispatch_list.iter().map(|(d, _, _)| d.key.clone()).collect();
            let picked = Self::pick_auto_channel_locked(&st, &g_clone, &ch, &eligible, &excl)?;
            st.last_assigned_ms.insert(picked.key.key_id(), now_ms());
            dispatch_list.push((picked, Some(ch), true));
          }
        }
        if dispatch_list.is_empty() {
          dispatch_list = eligible.iter().cloned().map(|m| (m, None, false)).collect();
        }
      }

      let ts = now_ms();
      let targets: Vec<MemberKey> = dispatch_list.iter().map(|(m, _, _)| m.key.clone()).collect();
      st.store.group_chats[g_idx].messages.push(GroupChatMessage {
        id: uuid::Uuid::new_v4().to_string(),
        role: "user".into(),
        sender: None,
        sender_name: "Saya".into(),
        content: content.clone(),
        created_at_ms: ts,
        status: "done".into(),
        targets,
        error: None,
        stage_label: None,
        hop_depth: 0,
        auto_routed_channel: None,
      });

      let total = dispatch_list.len();
      let mut jobs: Vec<(EligibleMember, String, Option<String>, CliTriggerOrigin)> = Vec::new();
      for (idx, (m, auto_ch, explicitly_targeted)) in dispatch_list.into_iter().enumerate() {
        let origin = match source {
          GroupSendSource::Relay => CliTriggerOrigin::Relay,
          GroupSendSource::Desktop if explicitly_targeted => CliTriggerOrigin::DesktopExplicit,
          GroupSendSource::Desktop => CliTriggerOrigin::DesktopImplicit,
        };
        let stage = if g_clone.workflow_mode == "review" && total >= 2 {
          if idx == 0 { Some("Draf awal".into()) }
          else if idx == total - 1 && total >= 3 { Some("Kesimpulan akhir".into()) }
          else { Some("Tinjauan silang".into()) }
        } else {
          None
        };
        let mid = uuid::Uuid::new_v4().to_string();
        st.store.group_chats[g_idx].messages.push(GroupChatMessage {
          id: mid.clone(),
          role: "assistant".into(),
          sender: Some(m.key.clone()),
          sender_name: m.alias.clone(),
          content: String::new(),
          created_at_ms: ts + (idx as i64) + 1,
          status: "queued".into(),
          targets: vec![],
          error: None,
          stage_label: stage,
          hop_depth: 0,
          auto_routed_channel: auto_ch.clone(),
        });
        jobs.push((m, mid, auto_ch, origin));
      }
      (g_clone.workflow_mode, jobs)
    };
    let snap = self.persist_and_emit(app).await;

    // Reserve semua anggota tujuan di muka untuk semua mode, agar webview
    // mereka tidak ter-evict warm-pool / disuspend di tengah pekerjaan.
    // Tiap spawn me-release kuncinya sendiri di semua jalur keluar.
    let reserve_keys: Vec<MemberKey> = jobs.iter().map(|(m, _, _, _)| m.key.clone()).collect();
    self.reserve_group_members(&reserve_keys).await;

    let mgr = Arc::clone(self);
    let app_c = app.clone();
    if workflow_mode == "review" && jobs.len() >= 2 {
      tauri::async_runtime::spawn(async move {
        mgr.run_review_pipeline(&app_c, &group_id, &content, jobs).await;
        mgr.release_group_members(&app_c, &reserve_keys).await;
      });
    } else if workflow_mode == "a2a_relay" {
      // Estafet A2A: anggota awal yang sudah dituju dianggap visited,
      // sama seperti macOS; @mention di balasan meneruskan ke anggota
      // lain yang belum visited.
      let visited = reserve_keys.clone();
      for (member, msg_id, auto_ch, origin) in jobs {
        let m_c = Arc::clone(&mgr);
        let a_c = app_c.clone();
        let gid_c = group_id.clone();
        let raw_c = content.clone();
        let visited_c = visited.clone();
        let release_key = vec![member.key.clone()];
        tauri::async_runtime::spawn(async move {
          m_c
            .run_a2a_chain(&a_c, &gid_c, member, &msg_id, &raw_c, &raw_c, 0, visited_c, auto_ch, origin)
            .await;
          m_c.release_group_members(&a_c, &release_key).await;
        });
      }
    } else {
      for (member, msg_id, auto_ch, origin) in jobs {
        let m_c = Arc::clone(&mgr);
        let a_c = app_c.clone();
        let gid_c = group_id.clone();
        let raw_c = content.clone();
        let release_key = vec![member.key.clone()];
        tauri::async_runtime::spawn(async move {
          let _ = m_c
            .run_member_turn_with_failover(&a_c, &gid_c, member, &msg_id, &raw_c, None, 0, auto_ch, origin)
            .await;
          m_c.release_group_members(&a_c, &release_key).await;
        });
      }
    }
    Ok(snap)
  }

  async fn retry_group_message(
    self: &Arc<Self>,
    app: &AppHandle,
    group_id: String,
    message_id: String,
  ) -> Result<ManagerSnapshot, String> {
    let (member, raw_content, auto_ch) = {
      let mut st = self.inner.lock().await;
      let g_idx = st.store.group_chats.iter().position(|g| g.id == group_id).ok_or("Chat grup tidak ditemukan")?;
      let m_idx = st.store.group_chats[g_idx]
        .messages
        .iter()
        .position(|m| m.id == message_id && m.role == "assistant")
        .ok_or("Pesan yang dapat dicoba lagi tidak ditemukan")?;
      let sender = st.store.group_chats[g_idx].messages[m_idx].sender.clone().ok_or("Pengirim tidak disertakan")?;
      let alias = st.store.group_chats[g_idx].messages[m_idx].sender_name.clone();
      let auto_ch = st.store.group_chats[g_idx].messages[m_idx].auto_routed_channel.clone();
      let user_content = st.store.group_chats[g_idx].messages[..m_idx]
        .iter()
        .rev()
        .find(|m| m.role == "user")
        .map(|m| m.content.clone())
        .unwrap_or_default();
      if user_content.is_empty() {
        return Err("Pertanyaan asli tidak disertakan".into());
      }
      st.store.group_chats[g_idx].messages[m_idx].status = "queued".into();
      st.store.group_chats[g_idx].messages[m_idx].content.clear();
      st.store.group_chats[g_idx].messages[m_idx].error = None;
      (EligibleMember { key: sender, alias }, user_content, auto_ch)
    };
    let snap = self.persist_and_emit(app).await;
    let reserve_keys = vec![member.key.clone()];
    self.reserve_group_members(&reserve_keys).await;
    let mgr = Arc::clone(self);
    let app_c = app.clone();
    tauri::async_runtime::spawn(async move {
      let _ = mgr
        .run_member_turn_with_failover(
          &app_c,
          &group_id,
          member,
          &message_id,
          &raw_content,
          None,
          0,
          auto_ch,
          CliTriggerOrigin::DesktopExplicit,
        )
        .await;
      mgr.release_group_members(&app_c, &reserve_keys).await;
    });
    Ok(snap)
  }

  async fn update_msg(
    &self,
    app: &AppHandle,
    group_id: &str,
    msg_id: &str,
    status: Option<&str>,
    content: Option<String>,
    error: Option<Option<String>>,
    persist: bool,
  ) {
    {
      let mut st = self.inner.lock().await;
      if let Some(g) = st.store.group_chats.iter_mut().find(|g| g.id == group_id) {
        if let Some(m) = g.messages.iter_mut().find(|m| m.id == msg_id) {
          if let Some(s) = status { m.status = s.into(); }
          if let Some(c) = content { m.content = c; }
          if let Some(e) = error { m.error = e; }
        }
      }
    }
    if persist {
      self.persist_and_emit(app).await;
    } else {
      self.emit_snapshot(app).await;
    }
  }

  /// Rantai Estafet A2A (port runA2aChain macOS): balasan anggota yang
  /// menyebut @anggota lain diteruskan sebagai handoff ke anggota itu,
  /// sampai batas maxRelayHops. Maksimal 2 tujuan per hop, anggota yang
  /// sudah visited tidak dituju lagi. Hop lanjutan ber-origin Agent
  /// sehingga gerbang konfirmasi CLI tetap berlaku.
  #[allow(clippy::too_many_arguments)]
  fn run_a2a_chain<'a>(
    self: &'a Arc<Self>,
    app: &'a AppHandle,
    group_id: &'a str,
    member: EligibleMember,
    msg_id: &'a str,
    raw_content: &'a str,
    original_brief: &'a str,
    hop_depth: i32,
    visited: Vec<MemberKey>,
    auto_ch: Option<String>,
    origin: CliTriggerOrigin,
  ) -> Pin<Box<dyn Future<Output = ()> + Send + 'a>> {
    Box::pin(async move {
      let Some((done_member, reply)) = self
        .run_member_turn_with_failover(app, group_id, member, msg_id, raw_content, None, hop_depth, auto_ch, origin)
        .await
      else {
        return;
      };
      let (max_hops, eligible) = {
        let st = self.inner.lock().await;
        let Some(g) = st.store.group_chats.iter().find(|g| g.id == group_id) else {
          return;
        };
        (g.max_relay_hops, Self::eligible_members_locked(&st, g))
      };
      if hop_depth >= max_hops {
        return;
      }
      let parsed = parse_at_mentions(&reply, &eligible);
      let next_keys: Vec<MemberKey> = parsed
        .keys
        .into_iter()
        .filter(|k| !visited.contains(k))
        .take(2)
        .collect();
      for nk in next_keys {
        let Some(next_m) = eligible.iter().find(|m| m.key == nk).cloned() else {
          continue;
        };
        let next_msg_id = uuid::Uuid::new_v4().to_string();
        {
          let mut st = self.inner.lock().await;
          let Some(g) = st.store.group_chats.iter_mut().find(|g| g.id == group_id) else {
            return;
          };
          g.messages.push(GroupChatMessage {
            id: next_msg_id.clone(),
            role: "assistant".into(),
            sender: Some(next_m.key.clone()),
            sender_name: next_m.alias.clone(),
            content: String::new(),
            created_at_ms: now_ms(),
            status: "queued".into(),
            targets: vec![],
            error: None,
            stage_label: Some(format!("Estafet A2A #{}", hop_depth + 1)),
            hop_depth: hop_depth + 1,
            auto_routed_channel: None,
          });
        }
        self.persist_and_emit(app).await;
        let handoff = format!(
          "Anggota sebelumnya “{}” meneruskan estafet kepadamu:\n---\n{}\n---\nBrief/pekerjaan asli:\n{}",
          done_member.alias,
          reply.chars().take(3200).collect::<String>(),
          original_brief
        );
        let mut next_visited = visited.clone();
        next_visited.push(nk);
        // Reserve anggota hop ini selama rantainya berjalan.
        let reserve_keys = vec![next_m.key.clone()];
        self.reserve_group_members(&reserve_keys).await;
        self
          .run_a2a_chain(
            app,
            group_id,
            next_m,
            &next_msg_id,
            &handoff,
            original_brief,
            hop_depth + 1,
            next_visited,
            None,
            CliTriggerOrigin::Agent,
          )
          .await;
        self.release_group_members(app, &reserve_keys).await;
      }
    })
  }

  async fn run_review_pipeline(
    self: &Arc<Self>,
    app: &AppHandle,
    group_id: &str,
    raw_content: &str,
    jobs: Vec<(EligibleMember, String, Option<String>, CliTriggerOrigin)>,
  ) {
    let draft_job = &jobs[0];
    let draft_instr = build_review_stage_instruction("draft", "", &draft_job.0.alias, &[]);
    let Some((draft_m, draft_reply)) = self
      .run_member_turn_with_failover(
        app,
        group_id,
        draft_job.0.clone(),
        &draft_job.1,
        raw_content,
        Some(&draft_instr),
        0,
        draft_job.2.clone(),
        draft_job.3,
      )
      .await
    else {
      for rest in jobs.iter().skip(1) {
        self.update_msg(app, group_id, &rest.1, Some("error"), None, Some(Some("Draf gagal, tinjauan dilewati".into())), true).await;
      }
      return;
    };
    let has_synth = jobs.len() >= 3;
    let crit_slice = if has_synth { &jobs[1..jobs.len() - 1] } else { &jobs[1..] };
    let crit_instr = build_review_stage_instruction("critique", &draft_reply, &draft_m.alias, &[]);
    let mut critiques = Vec::new();
    for cj in crit_slice {
      if let Some((cm, cr)) = self
        .run_member_turn_with_failover(app, group_id, cj.0.clone(), &cj.1, raw_content, Some(&crit_instr), 0, cj.2.clone(), CliTriggerOrigin::Agent)
        .await
      {
        critiques.push((cm.alias, cr));
      }
    }
    if has_synth {
      if let Some(synth_job) = jobs.last() {
        let synth_instr = build_review_stage_instruction("synthesis", &draft_reply, &draft_m.alias, &critiques);
        let _ = self
          .run_member_turn_with_failover(app, group_id, synth_job.0.clone(), &synth_job.1, raw_content, Some(&synth_instr), 0, synth_job.2.clone(), CliTriggerOrigin::Agent)
          .await;
      }
    }
  }

  #[allow(clippy::too_many_arguments)]
  async fn run_member_turn_with_failover(
    self: &Arc<Self>,
    app: &AppHandle,
    group_id: &str,
    member: EligibleMember,
    msg_id: &str,
    raw_content: &str,
    stage_instr: Option<&str>,
    hop_depth: i32,
    auto_ch: Option<String>,
    origin: CliTriggerOrigin,
  ) -> Option<(EligibleMember, String)> {
    if let Some(reply) = self
      .run_single_member_turn(app, group_id, &member, msg_id, raw_content, stage_instr, hop_depth, origin)
      .await
    {
      let mut st = self.inner.lock().await;
      st.sticky_channel_account.insert(format!("{group_id}:{}", member.key.kind), member.key.clone());
      st.cooldown_until_ms.remove(&member.key.key_id());
      return Some((member, reply));
    }
    {
      let mut st = self.inner.lock().await;
      st.cooldown_until_ms.insert(member.key.key_id(), now_ms() + AUTO_ROUTE_COOLDOWN_MS);
    }
    let ch = auto_ch?;
    let next_m = {
      let mut st = self.inner.lock().await;
      let g = st.store.group_chats.iter().find(|g| g.id == group_id)?.clone();
      let eligible = Self::eligible_members_locked(&st, &g);
      let picked = Self::pick_auto_channel_locked(&st, &g, &ch, &eligible, &[member.key.clone()]).ok()?;
      st.last_assigned_ms.insert(picked.key.key_id(), now_ms());
      if let Some(gr) = st.store.group_chats.iter_mut().find(|g| g.id == group_id) {
        if let Some(m) = gr.messages.iter_mut().find(|m| m.id == msg_id) {
          m.sender = Some(picked.key.clone());
          m.sender_name = picked.alias.clone();
          m.status = "queued".into();
          m.content.clear();
          m.error = None;
        }
      }
      picked
    };
    self.persist_and_emit(app).await;
    // Pengganti failover dipilih sistem, bukan pengguna: origin agent.
    // Reserve pengganti selama turn-nya agar tidak ter-evict/disuspend.
    let reserve_keys = vec![next_m.key.clone()];
    self.reserve_group_members(&reserve_keys).await;
    let reply2 = self
      .run_single_member_turn(app, group_id, &next_m, msg_id, raw_content, stage_instr, hop_depth, CliTriggerOrigin::Agent)
      .await;
    self.release_group_members(app, &reserve_keys).await;
    if let Some(reply2) = reply2 {
      return Some((next_m, reply2));
    }
    None
  }

  #[allow(clippy::too_many_arguments)]
  async fn run_single_member_turn(
    self: &Arc<Self>,
    app: &AppHandle,
    group_id: &str,
    member: &EligibleMember,
    msg_id: &str,
    raw_content: &str,
    stage_instr: Option<&str>,
    hop_depth: i32,
    origin: CliTriggerOrigin,
  ) -> Option<String> {
    let busy_key = member.key.key_id();
    {
      let mut st = self.inner.lock().await;
      *st.in_flight_group_counts.entry(busy_key.clone()).or_insert(0) += 1;
      st.busy_members.insert(busy_key.clone());
    }
    loop {
      let acquired = {
        let mut st = self.inner.lock().await;
        if !st.active_member_turns.contains(&busy_key) {
          st.active_member_turns.insert(busy_key.clone());
          true
        } else {
          false
        }
      };
      if acquired { break; }
      tokio::time::sleep(Duration::from_millis(250)).await;
    }

    let result = self
      .execute_member_turn_inner(app, group_id, member, msg_id, raw_content, stage_instr, hop_depth, origin)
      .await;

    {
      let mut st = self.inner.lock().await;
      st.active_member_turns.remove(&busy_key);
      if let Some(c) = st.in_flight_group_counts.get_mut(&busy_key) {
        *c = c.saturating_sub(1);
        if *c == 0 {
          st.in_flight_group_counts.remove(&busy_key);
          st.busy_members.remove(&busy_key);
        }
      }
      Self::apply_layout_locked(app, &mut st);
    }
    result
  }

  #[allow(clippy::too_many_arguments)]
  async fn execute_member_turn_inner(
    self: &Arc<Self>,
    app: &AppHandle,
    group_id: &str,
    member: &EligibleMember,
    msg_id: &str,
    raw_content: &str,
    stage_instr: Option<&str>,
    hop_depth: i32,
    origin: CliTriggerOrigin,
  ) -> Option<String> {
    let (prompts, fp, sync_key, ext_agent, adapter_overrides) = {
      let st = self.inner.lock().await;
      let g = st.store.group_chats.iter().find(|g| g.id == group_id)?.clone();
      let eligible = Self::eligible_members_locked(&st, &g);
      let role = g.member_roles.iter().find(|r| r.member == member.key).map(|r| r.role.as_str()).unwrap_or("");
      let skills_fp = g.shared_skills.iter().filter(|s| s.enabled).map(|s| s.name.as_str()).collect::<Vec<_>>().join(",");
      let fp = format!("{}|{skills_fp}|{role}", g.shared_context);
      let sync_key = format!("{group_id}|{}", member.key.key_id());
      let include_k = member.key.kind != "muse" || st.group_context_synced.get(&sync_key).map(String::as_str) != Some(fp.as_str());
      let prompts = build_group_member_prompt(&g, &member.key, &member.alias, &eligible, raw_content, stage_instr, include_k, hop_depth);
      let ext = st.store.external_agents.iter().find(|e| e.id == member.key.id).cloned();
      (prompts, fp, sync_key, ext, st.store.site_adapter_overrides.clone())
    };

    self.update_msg(app, group_id, msg_id, Some("sending"), None, Some(None), false).await;

    if member.key.kind == "api" || member.key.kind == "cli" {
      let Some(ext) = ext_agent else {
        self.update_msg(app, group_id, msg_id, Some("error"), None, Some(Some("Anggota eksternal telah dihapus".into())), true).await;
        return None;
      };
      if ext.kind != "openai_api" {
        // Satu-satunya choke point eksekusi CLI lokal di Windows.
        match self
          .confirm_cli_execution(app, group_id, member, &ext, raw_content, origin)
          .await
        {
          CliGateOutcome::Allowed => {}
          CliGateOutcome::Denied => {
            self
              .update_msg(
                app,
                group_id,
                msg_id,
                Some("error"),
                None,
                Some(Some(format!(
                  "Eksekusi CLI lokal ditolak di desktop ({}). Perintah tidak dijalankan.",
                  origin.label_id()
                ))),
                true,
              )
              .await;
            return None;
          }
          CliGateOutcome::TimedOut => {
            self
              .update_msg(
                app,
                group_id,
                msg_id,
                Some("error"),
                None,
                Some(Some(format!(
                  "Konfirmasi CLI lokal tidak dijawab dalam 5 menit sehingga ditolak otomatis ({}). Perintah tidak dijalankan.",
                  origin.label_id()
                ))),
                true,
              )
              .await;
            return None;
          }
        }
      }
      let res = if ext.kind == "openai_api" {
        execute_openai_api_turn(&ext, &prompts.system_prompt, &prompts.user_prompt, |_| {}).await
      } else {
        execute_local_cli_turn(&ext, &prompts.combined_web_prompt, |_| {}).await
      };
      match res {
        Ok(reply) => {
          self.update_msg(app, group_id, msg_id, Some("done"), Some(reply.clone()), Some(None), true).await;
          return Some(reply);
        }
        Err(e) => {
          self.update_msg(app, group_id, msg_id, Some("error"), None, Some(Some(e)), true).await;
          return None;
        }
      }
    }

    // Pre-warm anggota: buat/bangunkan webview-nya walau halaman akun
    // belum pernah dibuka pengguna. Reserve di muka (dispatcher) menjaga
    // webview ini tidak ter-evict/disuspend selama pekerjaan.
    let label = match self.ensure_account_view(app, &member.key.id, false).await {
      Ok(l) => l,
      Err(e) => {
        self.update_msg(app, group_id, msg_id, Some("error"), None, Some(Some(e)), true).await;
        return None;
      }
    };
    let Some(wv) = app.get_webview(&label) else {
      self
        .update_msg(
          app,
          group_id,
          msg_id,
          Some("error"),
          None,
          Some(Some(format!(
            "Halaman akun {} tidak tersedia; buka halaman akun itu sekali di Muse Hub, lalu coba lagi dari grup.",
            member.alias
          ))),
          true,
        )
        .await;
      return None;
    };
    let _ = wv.eval("window.__museSetBgSuspended && window.__museSetBgSuspended(false);");
    let muse_adapter = resolve_adapter_for_host(&adapter_overrides, "muse.ai");

    // Ikatan thread grup: kembali ke thread yang sama di akun ini agar
    // konteks grup tidak tercampur chat lain yang sedang terbuka.
    let bound_url = {
      let st = self.inner.lock().await;
      st.store
        .group_chats
        .iter()
        .find(|g| g.id == group_id)
        .and_then(|g| g.thread_bindings.get(&member.key.key_id()).cloned())
    }
    .and_then(|raw| Self::valid_group_thread_url(&raw, &muse_adapter));
    if let Some(target_url) = bound_url {
      let current_url = wv.url().map(|u| u.to_string()).unwrap_or_default();
      if !Self::same_group_url(&current_url, &target_url) {
        {
          let mut st = self.inner.lock().await;
          if let Some(entry) = st.warm_pool.get_mut(&member.key.id) {
            entry.ready = false;
          }
        }
        let target_json = serde_json::to_string(&target_url).unwrap_or_else(|_| "\"\"".into());
        let _ = wv.eval(&format!("location.href = {target_json};"));
      }
    }

    // Tunggu halaman selesai dimuat (termasuk setelah navigasi thread).
    for _ in 0..40 {
      if self.inner.lock().await.warm_pool.get(&member.key.id).map(|e| e.ready).unwrap_or(false) {
        break;
      }
      tokio::time::sleep(Duration::from_millis(350)).await;
    }

    let host = wv.url().ok().and_then(|u| u.host_str().map(String::from)).unwrap_or_else(|| "muse.ai".into());
    let adapter = resolve_adapter_for_host(&adapter_overrides, &host);

    // Verifikasi kesiapan dengan retry terbatas. Bila tidak siap, anggota
    // ini berakhir dengan alasan jelas; anggota lain tetap jalan.
    let readiness_js = muse_scripts::build_group_readiness_js(&adapter);
    let mut ready = false;
    let mut last_status = String::from("no_composer");
    let mut last_error = String::new();
    let mut probe_none_streak = 0;
    for attempt in 0..GROUP_READY_MAX_ATTEMPTS {
      let _ = wv.eval("window.__museSetBgSuspended && window.__museSetBgSuspended(false);");
      let _ = Self::eval_json(&wv, muse_scripts::WAKE_GROUP_WEBVIEW_JS).await;
      let probe = Self::eval_json(&wv, &readiness_js).await;
      if probe.is_none() {
        // Halaman tidak menjawab sama sekali; jangan tunggu penuh.
        probe_none_streak += 1;
        if probe_none_streak >= 6 {
          last_status = "no_response".into();
          last_error = "halaman akun tidak menjawab probe kesiapan".into();
          break;
        }
      } else {
        probe_none_streak = 0;
      }
      if let Some(v) = probe {
        if v.get("ready").and_then(|b| b.as_bool()) == Some(true) {
          ready = true;
          break;
        }
        last_status = v.get("status").and_then(|s| s.as_str()).unwrap_or("error").to_string();
        last_error = v.get("error").and_then(|s| s.as_str()).unwrap_or("").to_string();
        // Login/otorisasi tidak akan beres sendiri dengan menunggu.
        if last_status == "needs_auth" || last_status == "logged_out" {
          break;
        }
      }
      if attempt + 1 < GROUP_READY_MAX_ATTEMPTS {
        tokio::time::sleep(Duration::from_millis(GROUP_READY_INTERVAL_MS)).await;
      }
    }
    if !ready {
      let final_st = if last_status == "needs_auth" || last_status == "logged_out" {
        "needs_auth"
      } else {
        "error"
      };
      let detail = if last_error.trim().is_empty() {
        "halaman akun belum siap menerima pesan grup".to_string()
      } else {
        last_error
      };
      self
        .update_msg(
          app,
          group_id,
          msg_id,
          Some(final_st),
          None,
          Some(Some(format!(
            "Akun {} belum siap: {detail}. Buka halaman akun ini sekali di Muse Hub untuk login/otorisasi atau memeriksa koneksinya, lalu coba lagi dari grup.",
            member.alias
          ))),
          true,
        )
        .await;
      return None;
    }

    let job_id = format!("job_{}", &uuid::Uuid::new_v4().to_string()[..8]);
    let send_js = muse_scripts::build_group_send_js(&adapter, &job_id, &prompts.combined_web_prompt);

    let mut send_obj = Value::Null;
    for attempt in 0..10 {
      if let Some(v) = Self::eval_json(&wv, &send_js).await {
        let ok = v.get("ok").and_then(|b| b.as_bool()).unwrap_or(false);
        let st = v.get("status").and_then(|s| s.as_str()).unwrap_or("error").to_string();
        send_obj = v;
        if ok || (st != "no_composer" && st != "retry_soon") || attempt == 9 {
          break;
        }
      }
      tokio::time::sleep(Duration::from_millis(500)).await;
    }

    if send_obj.get("ok").and_then(|b| b.as_bool()) != Some(true) {
      let st = send_obj.get("status").and_then(|s| s.as_str()).unwrap_or("error");
      let final_st = if st == "needs_auth" || st == "logged_out" { "needs_auth" } else { "error" };
      let err = send_obj.get("error").and_then(|s| s.as_str()).unwrap_or("Gagal mengirim").to_string();
      self
        .update_msg(
          app,
          group_id,
          msg_id,
          Some(final_st),
          None,
          Some(Some(format!(
            "{err} (akun {}). Buka halaman akun ini sekali di Muse Hub, lalu coba lagi dari grup.",
            member.alias
          ))),
          true,
        )
        .await;
      return None;
    }

    // Verifikasi submit: send_js hanya menjadwalkan klik kirim. Pastikan
    // pesan benar-benar terkirim (composer kosong/prompt muncul/generating)
    // sebelum menunggu balasan; submit ulang terbatas bila belum, tanpa
    // mengirim prompt dua kali bila sudah terkirim.
    let submit_check_js = muse_scripts::build_group_submit_check_js(&job_id);
    let retry_submit_js = muse_scripts::build_group_retry_submit_js(&job_id);
    let mut submitted = false;
    let mut submit_status = String::new();
    let mut retries = 0;
    for check in 0..12 {
      tokio::time::sleep(Duration::from_millis(600)).await;
      if let Some(v) = Self::eval_json(&wv, &submit_check_js).await {
        if v.get("submitted").and_then(|b| b.as_bool()) == Some(true) {
          submitted = true;
          break;
        }
        submit_status = v.get("status").and_then(|s| s.as_str()).unwrap_or("").to_string();
        if submit_status == "job_lost" {
          break;
        }
      }
      // Masa tenggang ±3,6 detik lalu ±5,4 detik: coba submit ulang.
      // Cukup lama agar submit pertama yang lambat tidak terkirim dua kali.
      if (check == 5 || check == 8) && retries < 2 {
        retries += 1;
        if let Some(v) = Self::eval_json(&wv, &retry_submit_js).await {
          if v.get("submitted").and_then(|b| b.as_bool()) == Some(true) {
            submitted = true;
            break;
          }
          submit_status = v.get("status").and_then(|s| s.as_str()).unwrap_or("").to_string();
          if submit_status == "composer_busy" || submit_status == "job_lost" {
            break;
          }
        }
      }
    }
    if !submitted {
      let err = if submit_status == "job_lost" {
        format!(
          "Konteks halaman akun {} berubah setelah prompt disisipkan, jadi pengiriman tidak terverifikasi. Periksa chat pribadi akun itu; bila prompt belum terkirim, coba lagi dari grup.",
          member.alias
        )
      } else if submit_status == "composer_busy" {
        format!(
          "Kotak chat akun {} berisi teks lain, jadi prompt grup tidak ditimpa dan belum terkirim. Kosongkan/kirim teks itu di halaman akunnya, lalu coba lagi dari grup.",
          member.alias
        )
      } else {
        format!(
          "Prompt grup belum terverifikasi terkirim ke akun {} setelah submit ulang. Buka halaman akun ini sekali di Muse Hub, lalu coba lagi dari grup.",
          member.alias
        )
      };
      self.update_msg(app, group_id, msg_id, Some("error"), None, Some(Some(err)), true).await;
      return None;
    }

    {
      self.inner.lock().await.group_context_synced.insert(sync_key, fp);
    }
    // Ikatan thread awal dari URL saat kirim sukses terverifikasi; URL
    // thread final ditangkap lagi saat balasan selesai/timeout.
    if let Ok(current) = wv.url() {
      self
        .capture_group_thread_binding(group_id, member, current.as_str(), &muse_adapter)
        .await;
    }
    self.update_msg(app, group_id, msg_id, Some("streaming"), Some(String::new()), Some(None), false).await;

    let poll_js = muse_scripts::build_group_poll_js(&adapter, &job_id, &member.alias);
    let mut last_real = String::new();
    let mut last_disp = String::new();
    for iter in 0..GROUP_POLL_MAX_ITERS {
      tokio::time::sleep(Duration::from_millis(GROUP_POLL_INTERVAL_MS)).await;
      // Jaga halaman tersembunyi tetap hidup selama menunggu balasan.
      if iter % GROUP_POLL_WAKE_EVERY == GROUP_POLL_WAKE_EVERY - 1 {
        let _ = wv.eval("window.__museSetBgSuspended && window.__museSetBgSuspended(false);");
        let _ = Self::eval_json(&wv, muse_scripts::WAKE_GROUP_WEBVIEW_JS).await;
      }
      let Some(p) = Self::eval_json(&wv, &poll_js).await else { continue };
      let state = p.get("state").and_then(|s| s.as_str()).unwrap_or("streaming");
      let transient = p.get("transient").and_then(|b| b.as_bool()).unwrap_or(false);
      let txt = p.get("text").and_then(|s| s.as_str()).unwrap_or("").trim().to_string();
      if state == "streaming" {
        if !transient && !txt.is_empty() {
          last_real = txt.clone();
          if txt != last_disp {
            last_disp = txt.clone();
            self.update_msg(app, group_id, msg_id, Some("streaming"), Some(txt), None, false).await;
          }
        } else if transient && last_real.is_empty() && !txt.is_empty() && txt != last_disp {
          last_disp = txt.clone();
          self.update_msg(app, group_id, msg_id, Some("streaming"), Some(txt), None, false).await;
        }
      } else if state == "done" {
        let final_txt = if !txt.is_empty() { txt } else { last_real };
        if let Ok(current) = wv.url() {
          self
            .capture_group_thread_binding(group_id, member, current.as_str(), &muse_adapter)
            .await;
        }
        self.update_msg(app, group_id, msg_id, Some("done"), Some(final_txt.clone()), Some(None), true).await;
        return Some(final_txt);
      } else {
        let final_st = if state == "needs_auth" { "needs_auth" } else { "error" };
        let err = p.get("error").and_then(|s| s.as_str()).unwrap_or("Balasan tidak normal").to_string();
        if let Ok(current) = wv.url() {
          self
            .capture_group_thread_binding(group_id, member, current.as_str(), &muse_adapter)
            .await;
        }
        self.update_msg(app, group_id, msg_id, Some(final_st), Some(last_real), Some(Some(err)), true).await;
        return None;
      }
    }
    if let Ok(current) = wv.url() {
      self
        .capture_group_thread_binding(group_id, member, current.as_str(), &muse_adapter)
        .await;
    }
    if !last_real.is_empty() {
      self.update_msg(app, group_id, msg_id, Some("done"), Some(last_real.clone()), Some(None), true).await;
      return Some(last_real);
    }
    self
      .update_msg(
        app,
        group_id,
        msg_id,
        Some("error"),
        Some(String::new()),
        Some(Some(format!(
          "Waktu tunggu balasan akun {} habis (±10 menit). Balasan mungkin masih muncul di chat pribadi akun itu; buka halaman akunnya untuk memeriksa, atau coba lagi dari grup.",
          member.alias
        ))),
        true,
      )
      .await;
    None
  }

  pub async fn set_relay_state(&self, app: &AppHandle, next: RelayState) {
    {
      let mut st = self.inner.lock().await;
      st.relay_state = next;
    }
    self.emit_snapshot(app).await;
  }

  pub async fn update_relay_state<F>(&self, app: &AppHandle, f: F)
  where
    F: FnOnce(&mut RelayState),
  {
    {
      let mut st = self.inner.lock().await;
      f(&mut st.relay_state);
    }
    self.emit_snapshot(app).await;
  }

  pub async fn handle_relay_rpc(
    self: &Arc<Self>,
    app: &AppHandle,
    method: &str,
    params: Value,
  ) -> Result<Value, String> {
    match method {
      "relay.snapshot" => {
        let st = self.inner.lock().await;
        let acc_list: Vec<Value> = st
          .store
          .accounts
          .iter()
          .map(|acc| {
            json!({
              "id": acc.id,
              "alias": acc.alias,
              "email": acc.email,
              "avatarUrl": acc.avatar_url,
              "authState": acc.auth_state,
              "botState": st.account_bot_states.get(&acc.id).cloned().unwrap_or_else(|| "idle".into()),
              "quotaText": acc.quota_text,
              "quotaPercent": acc.quota_percent,
              "quotaDetail": acc.quota_detail,
              "pinned": acc.pinned,
              "tags": acc.tags,
              "warm": st.warm_pool.get(&acc.id).map(|w| w.ready).unwrap_or(false),
            })
          })
          .collect();
        let grp_list: Vec<Value> = st
          .store
          .group_chats
          .iter()
          .map(|g| {
            let members: Vec<Value> = g
              .members
              .iter()
              .map(|m| {
                let name = if m.kind == "muse" {
                  st.store.accounts.iter().find(|a| a.id == m.id).map(|a| a.alias.clone()).unwrap_or_else(|| "Muse".into())
                } else {
                  st.store.external_agents.iter().find(|e| e.id == m.id).map(|e| e.name.clone()).unwrap_or_else(|| m.id.clone())
                };
                json!({ "kind": m.kind, "id": m.id, "name": name })
              })
              .collect();
            let last_preview: String = g
              .messages
              .last()
              .map(|m| m.content.trim().chars().take(80).collect())
              .unwrap_or_default();
            json!({
              "id": g.id,
              "name": g.name,
              "workflowMode": g.workflow_mode,
              "members": members,
              "messageCount": g.messages.len(),
              "lastPreview": last_preview,
            })
          })
          .collect();
        let qp_list: Vec<Value> = st
          .store
          .quick_prompts
          .iter()
          .map(|qp| json!({ "id": qp.id, "label": qp.label, "content": qp.content }))
          .collect();
        let host_name = std::env::var("COMPUTERNAME")
          .or_else(|_| std::env::var("HOSTNAME"))
          .unwrap_or_else(|_| "Windows PC".into());
        Ok(json!({
          "hostName": host_name,
          "platform": "win32",
          "appVersion": st.update_state.current_version,
          "activeAccountId": st.active_account_id,
          "accounts": acc_list,
          "groups": grp_list,
          "quickPrompts": qp_list,
          "ts": now_ms(),
        }))
      }

      "relay.getChat" => {
        let acc_id = params.get("accountId").and_then(|v| v.as_str()).ok_or("accountId tidak disertakan")?;
        let label = self.ensure_account_view(app, acc_id, false).await?;
        for _ in 0..24 {
          let ready = self.inner.lock().await.warm_pool.get(acc_id).map(|e| e.ready).unwrap_or(false);
          if ready {
            break;
          }
          tokio::time::sleep(Duration::from_millis(250)).await;
        }
        let wv = app.get_webview(&label).ok_or("Tampilan akun tidak tersedia")?;
        let _ = wv.eval(muse_scripts::WAKE_GROUP_WEBVIEW_JS);
        let mut obj = json!({});
        for attempt in 0..6 {
          obj = Self::eval_json(&wv, muse_scripts::RELAY_READ_CHAT_JS)
            .await
            .unwrap_or_else(|| json!({}));
          let has_msgs = obj.get("messages").and_then(|v| v.as_array()).map(|a| !a.is_empty()).unwrap_or(false);
          let has_comp = obj.get("hasComposer").and_then(|v| v.as_bool()).unwrap_or(false);
          let body_len = obj.get("bodyLen").and_then(|v| v.as_u64()).unwrap_or(0);
          if has_msgs || (has_comp && body_len >= 80 && attempt >= 2) {
            break;
          }
          if attempt < 5 {
            tokio::time::sleep(Duration::from_millis(450)).await;
          }
        }
        let bot_state = self
          .inner
          .lock()
          .await
          .account_bot_states
          .get(acc_id)
          .cloned()
          .unwrap_or_else(|| "idle".into());
        let url_str = wv.url().ok().map(|u| u.to_string()).unwrap_or_else(|| "https://muse.ai/".into());
        Ok(json!({
          "accountId": acc_id,
          "title": obj.get("title").and_then(|v| v.as_str()).unwrap_or("Muse"),
          "url": obj.get("url").and_then(|v| v.as_str()).unwrap_or(&url_str),
          "isGenerating": obj.get("isGenerating").and_then(|v| v.as_bool()).unwrap_or(bot_state == "working"),
          "hasPendingApproval": obj.get("hasPendingApproval").and_then(|v| v.as_bool()).unwrap_or(bot_state == "needs_auth"),
          "messages": obj.get("messages").cloned().unwrap_or_else(|| json!([])),
        }))
      }

      "relay.loadEarlierChat" => {
        let acc_id = params.get("accountId").and_then(|v| v.as_str()).ok_or("accountId tidak disertakan")?;
        let label = self.ensure_account_view(app, acc_id, false).await?;
        let wv = app.get_webview(&label).ok_or("Tampilan akun tidak tersedia")?;
        let _ = wv.eval(muse_scripts::WAKE_GROUP_WEBVIEW_JS);
        let _ = Self::eval_json(&wv, muse_scripts::RELAY_SCROLL_EARLIER_JS).await;
        tokio::time::sleep(Duration::from_millis(700)).await;
        let obj = Self::eval_json(&wv, muse_scripts::RELAY_READ_CHAT_JS)
          .await
          .unwrap_or_else(|| json!({}));
        let bot_state = self
          .inner
          .lock()
          .await
          .account_bot_states
          .get(acc_id)
          .cloned()
          .unwrap_or_else(|| "idle".into());
        let url_str = wv.url().ok().map(|u| u.to_string()).unwrap_or_else(|| "https://muse.ai/".into());
        Ok(json!({
          "accountId": acc_id,
          "title": obj.get("title").and_then(|v| v.as_str()).unwrap_or("Muse"),
          "url": obj.get("url").and_then(|v| v.as_str()).unwrap_or(&url_str),
          "isGenerating": obj.get("isGenerating").and_then(|v| v.as_bool()).unwrap_or(bot_state == "working"),
          "hasPendingApproval": obj.get("hasPendingApproval").and_then(|v| v.as_bool()).unwrap_or(bot_state == "needs_auth"),
          "messages": obj.get("messages").cloned().unwrap_or_else(|| json!([])),
        }))
      }

      "relay.sendChat" => {
        let acc_id = params.get("accountId").and_then(|v| v.as_str()).ok_or("accountId tidak disertakan")?;
        let text = params.get("text").and_then(|v| v.as_str()).unwrap_or("").trim();
        if text.is_empty() {
          return Err("Isi pesan tidak boleh kosong".into());
        }
        let label = self.ensure_account_view(app, acc_id, false).await?;
        let wv = app.get_webview(&label).ok_or("Tampilan akun tidak tersedia")?;
        let _ = wv.eval(muse_scripts::WAKE_GROUP_WEBVIEW_JS);
        let overrides = self.inner.lock().await.store.site_adapter_overrides.clone();
        let host = wv.url().ok().and_then(|u| u.host_str().map(String::from)).unwrap_or_else(|| "muse.ai".into());
        let adapter = resolve_adapter_for_host(&overrides, &host);
        let job_id = format!("relay_{}", &uuid::Uuid::new_v4().to_string()[..8]);
        let send_js = muse_scripts::build_group_send_js(&adapter, &job_id, text);
        let mut ok_sent = false;
        let mut last_err = "Gagal mengirim, pastikan akun sudah login dan halaman selesai dimuat".to_string();
        for attempt in 0..8 {
          if let Some(v) = Self::eval_json(&wv, &send_js).await {
            if v.get("ok").and_then(|b| b.as_bool()) == Some(true) {
              ok_sent = true;
              break;
            }
            let st = v.get("status").and_then(|s| s.as_str()).unwrap_or("");
            if let Some(e) = v.get("error").and_then(|s| s.as_str()) {
              last_err = e.to_string();
            }
            if st != "no_composer" && st != "retry_soon" {
              break;
            }
          }
          if attempt < 7 {
            tokio::time::sleep(Duration::from_millis(450)).await;
          }
        }
        if !ok_sent {
          return Err(last_err);
        }
        {
          self.inner.lock().await.account_bot_states.insert(acc_id.to_string(), "working".into());
        }
        self.emit_snapshot(app).await;
        Ok(json!({ "sent": true, "accountId": acc_id }))
      }

      "relay.newChat" => {
        let acc_id = params.get("accountId").and_then(|v| v.as_str()).ok_or("accountId tidak disertakan")?;
        let label = self.ensure_account_view(app, acc_id, false).await?;
        if let Some(wv) = app.get_webview(&label) {
          let _ = wv.navigate(Url::parse("https://muse.ai/").unwrap());
        }
        Ok(json!({ "ok": true }))
      }

      "relay.listThreads" => {
        let acc_id = params.get("accountId").and_then(|v| v.as_str()).ok_or("accountId tidak disertakan")?;
        let label = self.ensure_account_view(app, acc_id, false).await?;
        let wv = app.get_webview(&label).ok_or("Tampilan akun tidak tersedia")?;
        let mut obj = Self::eval_json(&wv, muse_scripts::RELAY_LIST_THREADS_JS)
          .await
          .unwrap_or_else(|| json!({}));
        let need_open = obj
          .get("threads")
          .and_then(|v| v.as_array())
          .map(|a| a.is_empty() || (a.len() == 1 && a[0].get("isSideChat").and_then(|b| b.as_bool()) != Some(true)))
          .unwrap_or(true);
        if need_open {
          if let Some(op) = Self::eval_json(&wv, muse_scripts::RELAY_OPEN_SIDE_CHATS_JS).await {
            if op.get("clicked").and_then(|v| v.as_bool()) == Some(true) {
              tokio::time::sleep(Duration::from_millis(550)).await;
              if let Some(o2) = Self::eval_json(&wv, muse_scripts::RELAY_LIST_THREADS_JS).await {
                obj = o2;
              }
              if obj.get("threads").and_then(|v| v.as_array()).map(|a| a.is_empty()).unwrap_or(true) {
                tokio::time::sleep(Duration::from_millis(500)).await;
                if let Some(o3) = Self::eval_json(&wv, muse_scripts::RELAY_LIST_THREADS_JS).await {
                  obj = o3;
                }
              }
            }
          }
        }
        let url_str = wv.url().ok().map(|u| u.to_string()).unwrap_or_else(|| "https://muse.ai/".into());
        Ok(json!({
          "accountId": acc_id,
          "url": obj.get("url").and_then(|v| v.as_str()).unwrap_or(&url_str),
          "title": obj.get("title").and_then(|v| v.as_str()).unwrap_or("Muse"),
          "threads": obj.get("threads").cloned().unwrap_or_else(|| json!([])),
          "sideChats": obj.get("sideChats").cloned().unwrap_or_else(|| json!([])),
          "spaces": obj.get("spaces").cloned().unwrap_or_else(|| json!([])),
          "navTabs": obj.get("navTabs").cloned().unwrap_or_else(|| json!([])),
          "newSideChatLabel": obj.get("newSideChatLabel").and_then(|v| v.as_str()).unwrap_or(""),
          "newSpaceLabel": obj.get("newSpaceLabel").and_then(|v| v.as_str()).unwrap_or(""),
        }))
      }

      "relay.listSpaces" => {
        let acc_id = params.get("accountId").and_then(|v| v.as_str()).ok_or("accountId tidak disertakan")?;
        let wv_label = self.ensure_account_view(app, acc_id, false).await?;
        let wv = app.get_webview(&wv_label).ok_or("Tampilan akun tidak tersedia")?;
        let mut obj = Self::eval_json(&wv, muse_scripts::RELAY_LIST_THREADS_JS)
          .await
          .unwrap_or_else(|| json!({}));
        let mut empty_spaces = obj.get("spaces").and_then(|v| v.as_array()).map(|a| a.is_empty()).unwrap_or(true);
        if empty_spaces {
          let clicked_sp = Self::eval_json(&wv, muse_scripts::RELAY_OPEN_SPACES_JS)
            .await
            .and_then(|v| v.get("clicked").and_then(|b| b.as_bool()))
            .unwrap_or(false);
          if clicked_sp {
            tokio::time::sleep(Duration::from_millis(550)).await;
            if let Some(o2) = Self::eval_json(&wv, muse_scripts::RELAY_LIST_THREADS_JS).await {
              obj = o2;
              empty_spaces = obj.get("spaces").and_then(|v| v.as_array()).map(|a| a.is_empty()).unwrap_or(true);
            }
          }
        }
        if empty_spaces {
          let clicked_side = Self::eval_json(&wv, muse_scripts::RELAY_OPEN_SIDE_CHATS_JS)
            .await
            .and_then(|v| v.get("clicked").and_then(|b| b.as_bool()))
            .unwrap_or(false);
          if clicked_side {
            tokio::time::sleep(Duration::from_millis(550)).await;
            if let Some(o3) = Self::eval_json(&wv, muse_scripts::RELAY_LIST_THREADS_JS).await {
              obj = o3;
            }
          }
        }
        let view_obj = Self::eval_json(&wv, muse_scripts::RELAY_READ_SECTION_VIEW_JS)
          .await
          .unwrap_or_else(|| json!({}));
        let url_str = wv.url().ok().map(|u| u.to_string()).unwrap_or_else(|| "https://muse.ai/".into());
        Ok(json!({
          "accountId": acc_id,
          "title": obj.get("title").and_then(|v| v.as_str()).unwrap_or("Ruang"),
          "url": obj.get("url").and_then(|v| v.as_str()).unwrap_or(&url_str),
          "spaces": obj.get("spaces").cloned().unwrap_or_else(|| json!([])),
          "items": view_obj.get("items").cloned().unwrap_or_else(|| json!([])),
          "actions": view_obj.get("actions").cloned().unwrap_or_else(|| json!([])),
          "navTabs": obj.get("navTabs").cloned().or_else(|| view_obj.get("navTabs").cloned()).unwrap_or_else(|| json!([])),
          "newSpaceLabel": obj.get("newSpaceLabel").and_then(|v| v.as_str()).unwrap_or(""),
          "summaryText": view_obj.get("summaryText").and_then(|v| v.as_str()).unwrap_or(""),
          "hasIframe": view_obj.get("hasIframe").and_then(|v| v.as_bool()).unwrap_or(false),
        }))
      }

      "relay.openSpace" => {
        let acc_id = params.get("accountId").and_then(|v| v.as_str()).ok_or("accountId tidak disertakan")?;
        let href = params.get("href").and_then(|v| v.as_str()).map(|s| s.trim()).filter(|s| !s.is_empty());
        let label_txt = params.get("label").and_then(|v| v.as_str()).map(|s| s.trim()).filter(|s| !s.is_empty());
        let wv_label = self.ensure_account_view(app, acc_id, false).await?;
        let wv = app.get_webview(&wv_label).ok_or("Tampilan akun tidak tersedia")?;
        if href.is_some() || label_txt.is_some() {
          let click_js = muse_scripts::build_relay_click_item_js(href, label_txt);
          let mut ok_click = Self::eval_json(&wv, &click_js)
            .await
            .and_then(|v| v.get("ok").and_then(|b| b.as_bool()))
            .unwrap_or(false);
          if !ok_click {
            let clicked_sp = Self::eval_json(&wv, muse_scripts::RELAY_OPEN_SPACES_JS)
              .await
              .and_then(|v| v.get("clicked").and_then(|b| b.as_bool()))
              .unwrap_or(false);
            if !clicked_sp {
              let _ = Self::eval_json(&wv, muse_scripts::RELAY_OPEN_SIDE_CHATS_JS).await;
            }
            tokio::time::sleep(Duration::from_millis(500)).await;
            ok_click = Self::eval_json(&wv, &click_js)
              .await
              .and_then(|v| v.get("ok").and_then(|b| b.as_bool()))
              .unwrap_or(false);
          }
          if !ok_click {
            if let Some(h) = href {
              if let Ok(u) = Url::parse(h) {
                if let Some(host) = u.host_str() {
                  if host == "muse.ai" || host.ends_with(".muse.ai") {
                    let _ = wv.navigate(u);
                  }
                }
              }
            }
          }
          tokio::time::sleep(Duration::from_millis(700)).await;
        } else {
          tokio::time::sleep(Duration::from_millis(200)).await;
        }
        let mut html_obj = json!({});
        for attempt in 0..8 {
          if let Some(o) = Self::eval_json(&wv, muse_scripts::RELAY_CAPTURE_SPACE_HTML_JS).await {
            html_obj = o;
            let tlen = html_obj.get("textLen").and_then(|v| v.as_u64()).unwrap_or(0);
            if tlen >= 25 && attempt >= 1 {
              break;
            }
          }
          if attempt < 7 {
            tokio::time::sleep(Duration::from_millis(450)).await;
          }
        }
        let view_obj = Self::eval_json(&wv, muse_scripts::RELAY_READ_SECTION_VIEW_JS)
          .await
          .unwrap_or_else(|| json!({}));
        let chat_obj = Self::eval_json(&wv, muse_scripts::RELAY_READ_CHAT_JS)
          .await
          .unwrap_or_else(|| json!({}));
        let url_str = wv.url().ok().map(|u| u.to_string()).unwrap_or_else(|| "https://muse.ai/".into());
        let title_str = label_txt
          .or_else(|| view_obj.get("title").and_then(|v| v.as_str()))
          .unwrap_or("Ruang");
        let summary_str = html_obj
          .get("summaryText")
          .and_then(|v| v.as_str())
          .filter(|s| !s.is_empty())
          .or_else(|| view_obj.get("summaryText").and_then(|v| v.as_str()))
          .unwrap_or("");
        Ok(json!({
          "accountId": acc_id,
          "title": title_str,
          "url": view_obj.get("url").and_then(|v| v.as_str()).unwrap_or(&url_str),
          "tabs": view_obj.get("tabs").cloned().unwrap_or_else(|| json!([])),
          "items": view_obj.get("items").cloned().unwrap_or_else(|| json!([])),
          "actions": view_obj.get("actions").cloned().unwrap_or_else(|| json!([])),
          "summaryText": summary_str,
          "spaceHtml": html_obj.get("html").and_then(|v| v.as_str()).unwrap_or(""),
          "spaceCss": html_obj.get("css").and_then(|v| v.as_str()).unwrap_or(""),
          "spaceLinks": html_obj.get("links").cloned().unwrap_or_else(|| json!([])),
          "spaceBaseUrl": html_obj.get("baseUrl").and_then(|v| v.as_str()).unwrap_or(&url_str),
          "spaceHtmlClass": html_obj.get("htmlClass").and_then(|v| v.as_str()).unwrap_or(""),
          "spaceHtmlTheme": html_obj.get("htmlTheme").and_then(|v| v.as_str()).unwrap_or(""),
          "spaceHtmlStyle": html_obj.get("htmlStyle").and_then(|v| v.as_str()).unwrap_or(""),
          "spaceIsFullDoc": html_obj.get("isFullDoc").and_then(|v| v.as_bool()).unwrap_or(false),
          "visibleTextLen": html_obj.get("visibleTextLen").and_then(|v| v.as_u64()).unwrap_or(0),
          "spaceBg": html_obj.get("bodyBg").and_then(|v| v.as_str()).unwrap_or(""),
          "spaceColor": html_obj.get("bodyColor").and_then(|v| v.as_str()).unwrap_or(""),
          "spaceSource": html_obj.get("sourceKind").and_then(|v| v.as_str()).unwrap_or("main"),
          "hasIframe": view_obj.get("hasIframe").and_then(|v| v.as_bool()).unwrap_or(false),
          "hasCrossOriginIframe": view_obj.get("hasCrossOriginIframe").and_then(|v| v.as_bool()).unwrap_or(false),
          "cropRect": view_obj.get("cropRect").cloned().unwrap_or(serde_json::Value::Null),
          "hasComposer": chat_obj.get("hasComposer").and_then(|v| v.as_bool()).unwrap_or(false),
          "isGenerating": chat_obj.get("isGenerating").and_then(|v| v.as_bool()).unwrap_or(false),
          "messages": chat_obj.get("messages").cloned().unwrap_or_else(|| json!([])),
        }))
      }

      "relay.interactSpace" => {
        let acc_id = params.get("accountId").and_then(|v| v.as_str()).ok_or("accountId tidak disertakan")?;
        let action = params.get("action").and_then(|v| v.as_str()).unwrap_or("refresh").to_lowercase();
        let wv_label = self.ensure_account_view(app, acc_id, false).await?;
        let wv = app.get_webview(&wv_label).ok_or("Tampilan akun tidak tersedia")?;
        let crop = params.get("cropRect");
        let cx = crop.and_then(|c| c.get("x")).and_then(|v| v.as_f64()).unwrap_or(0.0);
        let cy = crop.and_then(|c| c.get("y")).and_then(|v| v.as_f64()).unwrap_or(0.0);
        let cw = crop.and_then(|c| c.get("w")).and_then(|v| v.as_f64()).unwrap_or(900.0);
        let ch = crop.and_then(|c| c.get("h")).and_then(|v| v.as_f64()).unwrap_or(700.0);
        if action == "clickact" {
          let act_id = params.get("actId").and_then(|v| v.as_str()).unwrap_or("");
          let act_lbl = params.get("label").and_then(|v| v.as_str()).unwrap_or("");
          let js = muse_scripts::build_relay_click_act_js(act_id, act_lbl);
          let _ = Self::eval_json(&wv, &js).await;
          tokio::time::sleep(Duration::from_millis(600)).await;
        } else if action == "tap" {
          let rx = params.get("rx").and_then(|v| v.as_f64()).unwrap_or(0.5).clamp(0.0, 1.0);
          let ry = params.get("ry").and_then(|v| v.as_f64()).unwrap_or(0.5).clamp(0.0, 1.0);
          let js = muse_scripts::build_relay_tap_point_js(cx + rx * cw, cy + ry * ch);
          let _ = Self::eval_json(&wv, &js).await;
          tokio::time::sleep(Duration::from_millis(550)).await;
        } else if action == "scroll" {
          let dy = params.get("deltaY").and_then(|v| v.as_f64()).unwrap_or(420.0);
          let js = muse_scripts::build_relay_scroll_space_js(cx + cw * 0.5, cy + ch * 0.5, dy);
          let _ = Self::eval_json(&wv, &js).await;
          tokio::time::sleep(Duration::from_millis(350)).await;
        } else {
          tokio::time::sleep(Duration::from_millis(250)).await;
        }
        let html_obj = Self::eval_json(&wv, muse_scripts::RELAY_CAPTURE_SPACE_HTML_JS)
          .await
          .unwrap_or_else(|| json!({}));
        let view_obj = Self::eval_json(&wv, muse_scripts::RELAY_READ_SECTION_VIEW_JS)
          .await
          .unwrap_or_else(|| json!({}));
        let chat_obj = Self::eval_json(&wv, muse_scripts::RELAY_READ_CHAT_JS)
          .await
          .unwrap_or_else(|| json!({}));
        let url_str = wv.url().ok().map(|u| u.to_string()).unwrap_or_else(|| "https://muse.ai/".into());
        let title_str = params
          .get("title")
          .and_then(|v| v.as_str())
          .filter(|s| !s.trim().is_empty())
          .or_else(|| view_obj.get("title").and_then(|v| v.as_str()))
          .unwrap_or("Ruang");
        let summary_str = html_obj
          .get("summaryText")
          .and_then(|v| v.as_str())
          .filter(|s| !s.is_empty())
          .or_else(|| view_obj.get("summaryText").and_then(|v| v.as_str()))
          .unwrap_or("");
        Ok(json!({
          "accountId": acc_id,
          "title": title_str,
          "url": view_obj.get("url").and_then(|v| v.as_str()).unwrap_or(&url_str),
          "tabs": view_obj.get("tabs").cloned().unwrap_or_else(|| json!([])),
          "items": view_obj.get("items").cloned().unwrap_or_else(|| json!([])),
          "actions": view_obj.get("actions").cloned().unwrap_or_else(|| json!([])),
          "summaryText": summary_str,
          "spaceHtml": html_obj.get("html").and_then(|v| v.as_str()).unwrap_or(""),
          "spaceCss": html_obj.get("css").and_then(|v| v.as_str()).unwrap_or(""),
          "spaceLinks": html_obj.get("links").cloned().unwrap_or_else(|| json!([])),
          "spaceBaseUrl": html_obj.get("baseUrl").and_then(|v| v.as_str()).unwrap_or(&url_str),
          "spaceHtmlClass": html_obj.get("htmlClass").and_then(|v| v.as_str()).unwrap_or(""),
          "spaceHtmlTheme": html_obj.get("htmlTheme").and_then(|v| v.as_str()).unwrap_or(""),
          "spaceHtmlStyle": html_obj.get("htmlStyle").and_then(|v| v.as_str()).unwrap_or(""),
          "spaceIsFullDoc": html_obj.get("isFullDoc").and_then(|v| v.as_bool()).unwrap_or(false),
          "visibleTextLen": html_obj.get("visibleTextLen").and_then(|v| v.as_u64()).unwrap_or(0),
          "spaceBg": html_obj.get("bodyBg").and_then(|v| v.as_str()).unwrap_or(""),
          "spaceColor": html_obj.get("bodyColor").and_then(|v| v.as_str()).unwrap_or(""),
          "spaceSource": html_obj.get("sourceKind").and_then(|v| v.as_str()).unwrap_or("main"),
          "hasIframe": view_obj.get("hasIframe").and_then(|v| v.as_bool()).unwrap_or(false),
          "hasCrossOriginIframe": view_obj.get("hasCrossOriginIframe").and_then(|v| v.as_bool()).unwrap_or(false),
          "cropRect": view_obj.get("cropRect").cloned().unwrap_or(serde_json::Value::Null),
          "hasComposer": chat_obj.get("hasComposer").and_then(|v| v.as_bool()).unwrap_or(false),
          "isGenerating": chat_obj.get("isGenerating").and_then(|v| v.as_bool()).unwrap_or(false),
          "messages": chat_obj.get("messages").cloned().unwrap_or_else(|| json!([])),
        }))
      }

      "relay.selectThread" => {
        let acc_id = params.get("accountId").and_then(|v| v.as_str()).ok_or("accountId tidak disertakan")?;
        let href = params.get("href").and_then(|v| v.as_str()).map(|s| s.trim()).filter(|s| !s.is_empty());
        let label_txt = params.get("label").and_then(|v| v.as_str()).map(|s| s.trim()).filter(|s| !s.is_empty());
        let wv_label = self.ensure_account_view(app, acc_id, false).await?;
        let wv = app.get_webview(&wv_label).ok_or("Tampilan akun tidak tersedia")?;
        let click_js = muse_scripts::build_relay_click_item_js(href, label_txt);
        let mut ok_click = Self::eval_json(&wv, &click_js)
          .await
          .and_then(|v| v.get("ok").and_then(|b| b.as_bool()))
          .unwrap_or(false);
        if !ok_click {
          if let Some(op) = Self::eval_json(&wv, muse_scripts::RELAY_OPEN_SIDE_CHATS_JS).await {
            if op.get("clicked").and_then(|v| v.as_bool()) == Some(true) {
              tokio::time::sleep(Duration::from_millis(500)).await;
              ok_click = Self::eval_json(&wv, &click_js)
                .await
                .and_then(|v| v.get("ok").and_then(|b| b.as_bool()))
                .unwrap_or(false);
            }
          }
        }
        if !ok_click {
          if let Some(h) = href {
            if let Ok(u) = Url::parse(h) {
              if let Some(host) = u.host_str() {
                if host == "muse.ai" || host.ends_with(".muse.ai") {
                  let _ = wv.navigate(u);
                }
              }
            }
          }
        }
        tokio::time::sleep(Duration::from_millis(850)).await;
        let obj = Self::eval_json(&wv, muse_scripts::RELAY_READ_CHAT_JS)
          .await
          .unwrap_or_else(|| json!({}));
        let url_str = wv.url().ok().map(|u| u.to_string()).unwrap_or_else(|| "https://muse.ai/".into());
        let bot_state = self.inner.lock().await.account_bot_states.get(acc_id).cloned().unwrap_or_else(|| "idle".into());
        Ok(json!({
          "accountId": acc_id,
          "title": obj.get("title").and_then(|v| v.as_str()).unwrap_or("Muse"),
          "url": obj.get("url").and_then(|v| v.as_str()).unwrap_or(&url_str),
          "isGenerating": obj.get("isGenerating").and_then(|v| v.as_bool()).unwrap_or(bot_state == "working"),
          "hasPendingApproval": obj.get("hasPendingApproval").and_then(|v| v.as_bool()).unwrap_or(bot_state == "needs_auth"),
          "messages": obj.get("messages").cloned().unwrap_or_else(|| json!([])),
        }))
      }

      "relay.navigateSection" => {
        let acc_id = params.get("accountId").and_then(|v| v.as_str()).ok_or("accountId tidak disertakan")?;
        let section = params.get("section").and_then(|v| v.as_str()).unwrap_or("spaces").to_lowercase();
        let custom_url = params.get("url").and_then(|v| v.as_str()).map(|s| s.trim()).filter(|s| !s.is_empty());
        let click_label = params.get("clickLabel").and_then(|v| v.as_str()).map(|s| s.trim()).filter(|s| !s.is_empty());

        if section == "focusdesktop" {
          {
            let mut st = self.inner.lock().await;
            st.active_account_id = Some(acc_id.to_string());
            st.store.last_active_account_id = Some(acc_id.to_string());
            st.active_section = "accounts".into();
          }
          let _ = self.ensure_account_view(app, acc_id, true).await;
          let _ = self.persist_and_emit(app).await;
          return Ok(json!({ "ok": true, "section": section }));
        }

        let wv_label = self.ensure_account_view(app, acc_id, false).await?;
        let wv = app.get_webview(&wv_label).ok_or("Tampilan akun tidak tersedia")?;
        let cur_url = wv.url().ok().map(|u| u.to_string()).unwrap_or_default();
        match section.as_str() {
          "reload" => {
            let _ = wv.eval("location.reload();");
            tokio::time::sleep(Duration::from_millis(900)).await;
          }
          "chat" => {
            let _ = Self::eval_json(&wv, muse_scripts::RELAY_CLOSE_OVERLAY_JS).await;
            if cur_url.contains("/spaces") || cur_url.contains("/settings") {
              let _ = wv.navigate(Url::parse("https://muse.ai/").unwrap());
              tokio::time::sleep(Duration::from_millis(850)).await;
            }
          }
          "spaces" => {
            let _ = Self::eval_json(&wv, muse_scripts::RELAY_CLOSE_OVERLAY_JS).await;
            if !cur_url.contains("/spaces") {
              let js = muse_scripts::build_relay_click_item_js(Some("https://muse.ai/spaces"), Some("Spaces"));
              let _ = Self::eval_json(&wv, &js).await;
              tokio::time::sleep(Duration::from_millis(900)).await;
            }
          }
          "settings" => {
            if let Some(op) = Self::eval_json(&wv, muse_scripts::RELAY_OPEN_MUSE_SETTINGS_JS).await {
              if op.get("needsSecondClick").and_then(|v| v.as_bool()) == Some(true) {
                tokio::time::sleep(Duration::from_millis(420)).await;
                let ok1 = Self::eval_json(&wv, &muse_scripts::build_relay_click_item_js(None, Some("设置")))
                  .await
                  .and_then(|v| v.get("ok").and_then(|b| b.as_bool()))
                  .unwrap_or(false);
                if !ok1 {
                  let ok2 = Self::eval_json(&wv, &muse_scripts::build_relay_click_item_js(None, Some("Pengaturan")))
                    .await
                    .and_then(|v| v.get("ok").and_then(|b| b.as_bool()))
                    .unwrap_or(false);
                  if !ok2 {
                    let _ = Self::eval_json(&wv, &muse_scripts::build_relay_click_item_js(None, Some("Settings"))).await;
                  }
                }
              }
            }
            tokio::time::sleep(Duration::from_millis(750)).await;
          }
          "openitem" => {
            let js = muse_scripts::build_relay_click_item_js(custom_url, click_label);
            let _ = Self::eval_json(&wv, &js).await;
            tokio::time::sleep(Duration::from_millis(700)).await;
          }
          _ => {
            if let Some(u_str) = custom_url {
              if let Ok(u) = Url::parse(u_str) {
                if let Some(host) = u.host_str() {
                  if host == "muse.ai" || host.ends_with(".muse.ai") {
                    let _ = wv.navigate(u);
                    tokio::time::sleep(Duration::from_millis(850)).await;
                  }
                }
              }
            }
          }
        }
        let view_obj = Self::eval_json(&wv, muse_scripts::RELAY_READ_SECTION_VIEW_JS)
          .await
          .unwrap_or_else(|| json!({}));
        let url_str = wv.url().ok().map(|u| u.to_string()).unwrap_or_else(|| "https://muse.ai/".into());
        Ok(json!({
          "accountId": acc_id,
          "section": section,
          "isDialog": view_obj.get("isDialog").and_then(|v| v.as_bool()).unwrap_or(false),
          "title": view_obj.get("title").and_then(|v| v.as_str()).unwrap_or("Muse"),
          "url": view_obj.get("url").and_then(|v| v.as_str()).unwrap_or(&url_str),
          "tabs": view_obj.get("tabs").cloned().unwrap_or_else(|| json!([])),
          "items": view_obj.get("items").cloned().unwrap_or_else(|| json!([])),
          "actions": view_obj.get("actions").cloned().unwrap_or_else(|| json!([])),
          "navTabs": view_obj.get("navTabs").cloned().unwrap_or_else(|| json!([])),
          "summaryText": view_obj.get("summaryText").and_then(|v| v.as_str()).unwrap_or(""),
        }))
      }

      "relay.approvePending" => {
        let acc_id = params.get("accountId").and_then(|v| v.as_str()).ok_or("accountId tidak disertakan")?;
        let label = self
          .inner
          .lock()
          .await
          .warm_pool
          .get(acc_id)
          .map(|e| e.webview_label.clone())
          .ok_or("Akun ini belum disiapkan")?;
        let wv = app.get_webview(&label).ok_or("Tampilan akun tidak tersedia")?;
        let obj = Self::eval_json(&wv, muse_scripts::RELAY_APPROVE_PENDING_JS)
          .await
          .unwrap_or_else(|| json!({ "ok": true, "approved": false }));
        if obj.get("approved").and_then(|v| v.as_bool()) == Some(true) {
          self.inner.lock().await.account_bot_states.insert(acc_id.to_string(), "working".into());
          self.emit_snapshot(app).await;
        }
        Ok(obj)
      }

      "relay.switchBest" => {
        let current_id = params.get("currentAccountId").and_then(|v| v.as_str()).map(String::from);
        let handoff = params.get("handoff").and_then(|v| v.as_bool()).unwrap_or(false);
        let best = {
          let st = self.inner.lock().await;
          let mut cands: Vec<MuseAccountRecord> = st
            .store
            .accounts
            .iter()
            .filter(|a| a.auth_state != "logged_out" && (!handoff || Some(a.id.as_str()) != current_id.as_deref()))
            .cloned()
            .collect();
          cands.sort_by(|a, b| {
            let qa = evaluate_account_quota(a);
            let qb = evaluate_account_quota(b);
            qa.depleted
              .cmp(&qb.depleted)
              .then(qa.tier.cmp(&qb.tier))
              .then(qa.effective_used_percent.cmp(&qb.effective_used_percent))
          });
          cands.into_iter().next().or_else(|| st.store.accounts.first().cloned())
        }
        .ok_or("Belum ada akun yang tersedia")?;

        if handoff {
          if let Some(src_id) = current_id {
            let src_label = self.inner.lock().await.warm_pool.get(&src_id).map(|e| e.webview_label.clone());
            if let Some(lbl) = src_label {
              if let Some(src_wv) = app.get_webview(&lbl) {
                if let Some(obj) = Self::eval_json(&src_wv, muse_scripts::RELAY_READ_CHAT_JS).await {
                  if let Some(arr) = obj.get("messages").and_then(|v| v.as_array()) {
                    let start = arr.len().saturating_sub(6);
                    let tail: Vec<String> = arr[start..]
                      .iter()
                      .map(|m| {
                        let role = if m.get("role").and_then(|v| v.as_str()) == Some("user") { "Pengguna" } else { "Muse" };
                        let txt: String = m.get("content").and_then(|v| v.as_str()).unwrap_or("").chars().take(600).collect();
                        format!("[{role}] {txt}")
                      })
                      .collect();
                    if !tail.is_empty() {
                      let prompt = format!(
                        "Berikut latar percakapan yang baru setengah jalan di akun sebelumnya, lanjutkan langsung dari sana:\n\n{}\n\nKonfirmasikan dulu bahwa Anda memahami konteksnya dan siap melanjutkan ke langkah berikutnya.",
                        tail.join("\n")
                      );
                      if let Ok(dest_lbl) = self.ensure_account_view(app, &best.id, false).await {
                        if let Some(dest_wv) = app.get_webview(&dest_lbl) {
                          let js = muse_scripts::build_inject_composer_js(&prompt, false);
                          let _ = Self::eval_json(&dest_wv, &js).await;
                        }
                      }
                    }
                  }
                }
              }
            }
          }
        } else {
          let _ = self.ensure_account_view(app, &best.id, false).await;
        }
        Ok(json!({ "accountId": best.id, "alias": best.alias }))
      }

      "relay.getGroup" => {
        let gid = params.get("groupId").and_then(|v| v.as_str()).ok_or("groupId tidak disertakan")?;
        let st = self.inner.lock().await;
        let g = st.store.group_chats.iter().find(|x| x.id == gid).ok_or("Chat grup tidak ada")?;
        let members: Vec<Value> = g
          .members
          .iter()
          .map(|m| {
            let name = if m.kind == "muse" {
              st.store.accounts.iter().find(|a| a.id == m.id).map(|a| a.alias.clone()).unwrap_or_else(|| "Muse".into())
            } else {
              st.store.external_agents.iter().find(|e| e.id == m.id).map(|e| e.name.clone()).unwrap_or_else(|| m.id.clone())
            };
            json!({ "kind": m.kind, "id": m.id, "name": name })
          })
          .collect();
        let start = g.messages.len().saturating_sub(80);
        let msgs: Vec<Value> = g.messages[start..]
          .iter()
          .map(|m| {
            json!({
              "id": m.id,
              "role": m.role,
              "senderName": m.sender_name,
              "content": m.content,
              "status": m.status,
              "error": m.error,
              "createdAtMs": m.created_at_ms,
            })
          })
          .collect();
        Ok(json!({
          "id": g.id,
          "name": g.name,
          "workflowMode": g.workflow_mode,
          "members": members,
          "messageCount": g.messages.len(),
          "lastPreview": "",
          "messages": msgs,
        }))
      }

      "relay.sendGroup" => {
        let gid = params.get("groupId").and_then(|v| v.as_str()).ok_or("groupId tidak disertakan")?;
        let text = params.get("text").and_then(|v| v.as_str()).unwrap_or("").trim();
        if text.is_empty() {
          return Err("Isi pesan tidak boleh kosong".into());
        }
        // Jalur relay ditandai eksplisit sebagai origin relay agar CLI
        // wajib konfirmasi desktop; jangan lewat dispatch desktop.
        let _ = self
          .send_group_message(app, gid.to_string(), text.to_string(), None, None, GroupSendSource::Relay)
          .await?;
        Ok(json!({ "ok": true }))
      }

      "relay.refreshQuota" => {
        let ids: Vec<String> = self.inner.lock().await.warm_pool.keys().cloned().collect();
        for id in ids {
          self.probe_account_view(app, &id).await;
        }
        Ok(json!({ "ok": true }))
      }

      _ => Err(format!("Perintah Relay tidak dikenal: {method}")),
    }
  }
}
