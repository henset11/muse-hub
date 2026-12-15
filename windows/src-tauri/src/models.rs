use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

pub fn now_ms() -> i64 {
  SystemTime::now()
    .duration_since(UNIX_EPOCH)
    .map(|d| d.as_millis() as i64)
    .unwrap_or(0)
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuotaDetail {
  pub plan_label: String,
  pub plan_value: String,
  pub plan_subtext: Option<String>,
  pub plan_used_percent: Option<i32>,
  pub extra_label: Option<String>,
  pub extra_value: Option<String>,
  pub extra_subtext: Option<String>,
  pub extra_used_percent: Option<i32>,
  #[serde(default)]
  pub reset_at_ms: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MuseAccountRecord {
  pub id: String,
  pub alias: String,
  pub email: Option<String>,
  pub display_name: Option<String>,
  #[serde(default)]
  pub note: String,
  #[serde(default = "now_ms")]
  pub created_at_ms: i64,
  #[serde(default)]
  pub auto_alias: bool,
  pub proxy_url: Option<String>,
  pub timezone: Option<String>,
  pub avatar_url: Option<String>,
  pub quota_text: Option<String>,
  pub quota_percent: Option<i32>,
  pub quota_detail: Option<QuotaDetail>,
  #[serde(default = "default_unknown")]
  pub auth_state: String,
  pub cookie_expires_at_ms: Option<i64>,
  #[serde(default)]
  pub cookie_session_only: bool,
  pub last_synced_at_ms: Option<i64>,
  #[serde(default)]
  pub pinned: bool,
  #[serde(default)]
  pub tags: Vec<String>,
  #[serde(default)]
  pub email_locked: bool,
  /// Bisukan notifikasi desktop untuk akun ini.
  #[serde(default)]
  pub notifications_muted: bool,
  /// Balasan selesai yang belum dilihat (reset saat akun dibuka).
  #[serde(default)]
  pub unread_count: i32,
  /// Aktivitas terakhir (dibuka / balasan selesai) untuk urutan aktivitas.
  #[serde(default)]
  pub last_activity_at_ms: Option<i64>,
  /// Penanda peringatan kuota sekali per siklus.
  #[serde(default)]
  pub quota_warned_cycle_key: Option<String>,
  #[serde(default)]
  pub quota_warned_level: i32,
}

fn default_unknown() -> String {
  "unknown".to_string()
}

#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemberKey {
  pub kind: String,
  pub id: String,
}

impl MemberKey {
  pub fn key_id(&self) -> String {
    format!("{}:{}", self.kind, self.id)
  }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GroupSharedSkill {
  pub id: String,
  pub name: String,
  #[serde(default)]
  pub description: String,
  #[serde(default)]
  pub content: String,
  #[serde(default = "default_true")]
  pub enabled: bool,
  pub global_skill_id: Option<String>,
}

fn default_true() -> bool {
  true
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GroupMemberRole {
  pub member: MemberKey,
  pub role: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GroupChatMessage {
  pub id: String,
  pub role: String,
  pub sender: Option<MemberKey>,
  pub sender_name: String,
  #[serde(default)]
  pub content: String,
  #[serde(default = "now_ms")]
  pub created_at_ms: i64,
  #[serde(default = "default_done")]
  pub status: String,
  #[serde(default)]
  pub targets: Vec<MemberKey>,
  pub error: Option<String>,
  pub stage_label: Option<String>,
  #[serde(default)]
  pub hop_depth: i32,
  pub auto_routed_channel: Option<String>,
}

fn default_done() -> String {
  "done".to_string()
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GroupChatRecord {
  pub id: String,
  pub name: String,
  #[serde(default)]
  pub members: Vec<MemberKey>,
  #[serde(default = "now_ms")]
  pub created_at_ms: i64,
  #[serde(default)]
  pub messages: Vec<GroupChatMessage>,
  #[serde(default)]
  pub shared_context: String,
  #[serde(default)]
  pub shared_skills: Vec<GroupSharedSkill>,
  #[serde(default)]
  pub member_roles: Vec<GroupMemberRole>,
  #[serde(default = "default_parallel")]
  pub workflow_mode: String,
  #[serde(default = "default_hops")]
  pub max_relay_hops: i32,
  #[serde(default)]
  pub thread_bindings: HashMap<String, String>,
}

fn default_parallel() -> String {
  "parallel".to_string()
}
fn default_hops() -> i32 {
  2
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExternalAgentRecord {
  pub id: String,
  pub kind: String,
  pub name: String,
  #[serde(default = "now_ms")]
  pub created_at_ms: i64,
  pub base_url: Option<String>,
  pub api_key: Option<String>,
  pub model: Option<String>,
  pub command: Option<String>,
  #[serde(default)]
  pub args: Vec<String>,
  pub workdir: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillRecord {
  pub id: String,
  pub name: String,
  pub slug: String,
  #[serde(default)]
  pub description: String,
  #[serde(default)]
  pub category: String,
  #[serde(default)]
  pub content: String,
  #[serde(default = "default_true")]
  pub enabled: bool,
  #[serde(default = "default_global")]
  pub scope: String,
  pub source_path: Option<String>,
  pub plugin_id: Option<String>,
  #[serde(default = "now_ms")]
  pub updated_at_ms: i64,
}

fn default_global() -> String {
  "global".to_string()
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginSlashCommand {
  pub command: String,
  pub title: String,
  #[serde(default)]
  pub description: String,
  pub template: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginWebhookAction {
  pub id: String,
  pub name: String,
  #[serde(default)]
  pub description: String,
  pub url: String,
  pub method: String,
  pub headers: Option<HashMap<String, String>>,
  pub body_template: Option<String>,
  pub insert_mode: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginBundledSkill {
  pub name: String,
  pub slug: Option<String>,
  #[serde(default)]
  pub description: String,
  pub category: Option<String>,
  pub content: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginRecord {
  pub id: String,
  pub name: String,
  pub version: String,
  #[serde(default)]
  pub description: String,
  #[serde(default)]
  pub author: String,
  #[serde(default)]
  pub builtin: bool,
  #[serde(default = "default_true")]
  pub enabled: bool,
  #[serde(default)]
  pub category: String,
  #[serde(default)]
  pub config: HashMap<String, serde_json::Value>,
  pub custom_css: Option<String>,
  pub slash_commands: Option<Vec<PluginSlashCommand>>,
  pub webhooks: Option<Vec<PluginWebhookAction>>,
  pub bundled_skills: Option<Vec<PluginBundledSkill>>,
  #[serde(default = "now_ms")]
  pub updated_at_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuickPromptRecord {
  pub id: String,
  pub label: String,
  pub content: String,
}

/// Mode Proyek / Workspace: tombol pintas sekali klik untuk satu proyek
/// (akun + grup + halaman + preset skill + pilihan prompt cepat + tautan
/// & folder proyek + ikon + catatan). Aktivasi hanya berpindah tampilan
/// dan (bila apply_skills) menyetel skill global; tidak pernah menjalankan
/// CLI/prompt/file. Field preset aditif: store/backup lama tetap terbaca.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceRecord {
  pub id: String,
  #[serde(default)]
  pub name: String,
  #[serde(default)]
  pub account_id: Option<String>,
  #[serde(default)]
  pub group_id: Option<String>,
  /// accounts | groups | skills_plugins | sync | settings
  #[serde(default = "default_workspace_section")]
  pub section: String,
  #[serde(default)]
  pub note: String,
  #[serde(default = "default_workspace_icon")]
  pub icon: String,
  #[serde(default)]
  pub skill_ids: Vec<String>,
  #[serde(default)]
  pub apply_skills: bool,
  #[serde(default)]
  pub quick_prompt_ids: Vec<String>,
  #[serde(default)]
  pub project_url: String,
  #[serde(default)]
  pub folder_path: String,
  #[serde(default)]
  pub created_at_ms: i64,
  #[serde(default)]
  pub updated_at_ms: i64,
  #[serde(default)]
  pub last_used_at_ms: Option<i64>,
}

/// Ikon emoji workspace yang diizinkan (sama persis dengan renderer/Swift).
pub const WORKSPACE_ICONS: [&str; 12] = [
  "📁", "🎓", "🎮", "🎨", "💻", "📚", "🚀", "🧪", "💡", "🏫", "🎵", "🛠",
];
pub const WORKSPACE_ICON_DEFAULT: &str = "📁";

fn default_workspace_icon() -> String {
  WORKSPACE_ICON_DEFAULT.into()
}

pub fn normalize_workspace_icon(raw: Option<&str>) -> String {
  match raw {
    Some(s) if WORKSPACE_ICONS.contains(&s) => s.to_string(),
    _ => WORKSPACE_ICON_DEFAULT.into(),
  }
}

/// Tautan proyek aman: hanya http/https ber-host, tanpa spasi/kontrol,
/// maks 2048. None bila kosong/tidak valid. Dipakai saat simpan DAN
/// membuka (backup impor bisa berisi skema berbahaya).
pub fn normalize_workspace_url(raw: Option<&str>) -> Option<String> {
  let trimmed = raw.unwrap_or("").trim();
  if trimmed.is_empty() || trimmed.chars().count() > 2048 {
    return None;
  }
  if trimmed.chars().any(|c| c.is_whitespace() || c.is_control()) {
    return None;
  }
  let lower = trimmed.to_ascii_lowercase();
  let rest = lower
    .strip_prefix("https://")
    .or_else(|| lower.strip_prefix("http://"))?;
  let host = rest.split(['/', '?', '#']).next().unwrap_or("");
  // Buang userinfo/port untuk cek host tidak kosong.
  let host = host.rsplit('@').next().unwrap_or("");
  let host = host.split(':').next().unwrap_or("");
  if host.is_empty() {
    return None;
  }
  Some(trimmed.to_string())
}

/// Folder proyek: maks 1024, karakter kontrol membuat nilai ditolak ("").
pub fn normalize_workspace_folder(raw: Option<&str>) -> String {
  let trimmed = raw.unwrap_or("").trim();
  if trimmed.chars().any(|c| c.is_control()) {
    return String::new();
  }
  trimmed.chars().take(1024).collect()
}

/// Bersihkan daftar id: trim, buang kosong, dedupe urutan pertama menang.
pub fn clean_workspace_id_list(raw: &[String]) -> Vec<String> {
  let mut seen = std::collections::HashSet::new();
  let mut out = Vec::new();
  for v in raw {
    let id = v.trim().to_string();
    if id.is_empty() || !seen.insert(id.clone()) {
      continue;
    }
    out.push(id);
  }
  out
}

fn default_workspace_section() -> String {
  "accounts".into()
}

/// Halaman tujuan workspace yang valid; selain ini dinormalisasi ke "accounts".
pub fn normalize_workspace_section(raw: Option<&str>) -> String {
  match raw {
    Some(s @ ("accounts" | "groups" | "skills_plugins" | "sync" | "settings")) => s.to_string(),
    _ => "accounts".into(),
  }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SiteAdapterConfig {
  pub id: String,
  pub name: String,
  #[serde(default)]
  pub host_patterns: Vec<String>,
  #[serde(default)]
  pub composer_selectors: Vec<String>,
  #[serde(default)]
  pub send_button_selectors: Vec<String>,
  #[serde(default)]
  pub stop_button_selectors: Vec<String>,
  #[serde(default)]
  pub message_list_selectors: Vec<String>,
  #[serde(default)]
  pub assistant_message_selectors: Vec<String>,
  #[serde(default)]
  pub new_chat_selectors: Vec<String>,
  pub new_chat_url: Option<String>,
  #[serde(default)]
  pub thread_url_patterns: Vec<String>,
  #[serde(default)]
  pub transient_status_words: Vec<String>,
  #[serde(default)]
  pub chat_api_patterns: Vec<String>,
  #[serde(default)]
  pub prefer_enter_submit: bool,
  #[serde(default)]
  pub async_agent: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SiteAdaptersSnapshot {
  pub adapters: Vec<SiteAdapterConfig>,
  pub has_overrides: bool,
  pub override_json: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WebDavConfig {
  #[serde(default)]
  pub url: String,
  #[serde(default)]
  pub username: String,
  #[serde(default)]
  pub password: String,
  #[serde(default = "default_dav_file")]
  pub filename: String,
}

fn default_dav_file() -> String {
  "muse-switcher-sync.musebackup".to_string()
}

impl Default for WebDavConfig {
  fn default() -> Self {
    Self {
      url: String::new(),
      username: String::new(),
      password: String::new(),
      filename: default_dav_file(),
    }
  }
}

pub fn generate_random_hex(byte_count: usize) -> String {
  use rand::RngCore;
  let mut buf = vec![0u8; byte_count];
  rand::rngs::OsRng.fill_bytes(&mut buf);
  buf.iter().map(|b| format!("{:02x}", b)).collect()
}

pub fn generate_relay_e2ee_key() -> String {
  use base64::Engine;
  use rand::RngCore;
  let mut buf = [0u8; 32];
  rand::rngs::OsRng.fill_bytes(&mut buf);
  base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(buf)
}

fn default_relay_port() -> u16 {
  17420
}
fn default_relay_token() -> String {
  generate_random_hex(16)
}
fn default_relay_room() -> String {
  generate_random_hex(12)
}
fn default_relay_key() -> String {
  generate_relay_e2ee_key()
}
fn default_mobile_base_url() -> String {
  "https://henset11.github.io/muse-hub/mobile/".to_string()
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RelayConfig {
  #[serde(default)]
  pub enabled: bool,
  #[serde(default = "default_relay_port")]
  pub port: u16,
  #[serde(default = "default_relay_token")]
  pub token: String,
  #[serde(default)]
  pub relay_url: String,
  #[serde(default = "default_relay_room")]
  pub room_id: String,
  #[serde(default = "default_relay_key")]
  pub e2ee_key: String,
  #[serde(default = "default_mobile_base_url")]
  pub mobile_base_url: String,
}

impl Default for RelayConfig {
  fn default() -> Self {
    Self {
      enabled: false,
      port: default_relay_port(),
      token: default_relay_token(),
      relay_url: String::new(),
      room_id: default_relay_room(),
      e2ee_key: default_relay_key(),
      mobile_base_url: default_mobile_base_url(),
    }
  }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RelayState {
  pub running: bool,
  pub port: u16,
  pub lan_urls: Vec<String>,
  pub pair_url: Option<String>,
  pub remote_connected: bool,
  pub remote_pair_url: Option<String>,
  pub last_client_at_ms: Option<i64>,
  pub connected_peers: usize,
  pub error: Option<String>,
}

impl RelayState {
  pub fn idle(port: u16) -> Self {
    Self {
      running: false,
      port,
      lan_urls: Vec::new(),
      pair_url: None,
      remote_connected: false,
      remote_pair_url: None,
      last_client_at_ms: None,
      connected_peers: 0,
      error: None,
    }
  }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
  #[serde(default = "default_system")]
  pub theme: String,
  #[serde(default = "default_true")]
  pub minimize_to_tray: bool,
  #[serde(default = "default_shortcut")]
  pub global_shortcut: String,
  #[serde(default)]
  pub auto_approve: bool,
  #[serde(default)]
  pub isolate_same_proxy_keep_alive: bool,
  #[serde(default = "default_warm_limit")]
  pub same_proxy_warm_limit: i32,
  #[serde(default = "default_true")]
  pub pause_background_connections: bool,
  #[serde(default = "default_true")]
  pub desktop_notifications: bool,
  /// Urutan daftar akun: "manual" (bawaan) atau "activity".
  #[serde(default = "default_manual")]
  pub account_sort_mode: String,
  #[serde(default = "default_sync_mins")]
  pub silent_sync_interval_mins: i32,
  #[serde(default)]
  pub skills_watch_dir: String,
  #[serde(default)]
  pub webdav: WebDavConfig,
  #[serde(default = "default_true")]
  pub auto_check_updates: bool,
  #[serde(default)]
  pub relay: RelayConfig,
}

fn default_system() -> String {
  "system".to_string()
}
fn default_shortcut() -> String {
  "CommandOrControl+Shift+M".to_string()
}
fn default_warm_limit() -> i32 {
  2
}
fn default_manual() -> String {
  "manual".to_string()
}
fn default_sync_mins() -> i32 {
  15
}

impl Default for AppSettings {
  fn default() -> Self {
    Self {
      theme: default_system(),
      minimize_to_tray: true,
      global_shortcut: default_shortcut(),
      auto_approve: false,
      isolate_same_proxy_keep_alive: false,
      same_proxy_warm_limit: 2,
      pause_background_connections: true,
      desktop_notifications: true,
      account_sort_mode: default_manual(),
      silent_sync_interval_mins: 15,
      skills_watch_dir: String::new(),
      webdav: WebDavConfig::default(),
      auto_check_updates: false,
      relay: RelayConfig::default(),
    }
  }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateState {
  pub status: String,
  pub current_version: String,
  pub latest_version: Option<String>,
  pub has_update: bool,
  pub release_title: Option<String>,
  pub release_notes: Option<String>,
  pub release_url: Option<String>,
  pub download_url: Option<String>,
  #[serde(default)]
  pub checksum_url: Option<String>,
  pub asset_name: Option<String>,
  pub asset_size: Option<i64>,
  pub published_at: Option<String>,
  pub checked_at_ms: Option<i64>,
  pub progress: f64,
  pub message: Option<String>,
}

impl UpdateState {
  pub fn initial(ver: &str) -> Self {
    Self {
      status: "idle".to_string(),
      current_version: ver.to_string(),
      latest_version: None,
      has_update: false,
      release_title: None,
      release_notes: None,
      release_url: None,
      download_url: None,
      checksum_url: None,
      asset_name: None,
      asset_size: None,
      published_at: None,
      checked_at_ms: None,
      progress: 0.0,
      message: None,
    }
  }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CookieSpec {
  pub name: String,
  pub value: String,
  pub domain: String,
  pub path: String,
  pub secure: bool,
  pub http_only: bool,
  pub same_site: Option<String>,
  pub expiration_date: Option<f64>,
  pub host_only: Option<bool>,
  pub session: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountPageError {
  pub account_id: String,
  pub message: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountBotState {
  pub account_id: String,
  pub status: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadItemRecord {
  pub id: String,
  pub filename: String,
  pub path: String,
  pub received_bytes: i64,
  pub total_bytes: i64,
  pub status: String,
  pub error: Option<String>,
  pub updated_at_ms: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MuseStoreFile {
  #[serde(default = "default_store_ver")]
  pub version: i32,
  #[serde(default)]
  pub accounts: Vec<MuseAccountRecord>,
  pub last_active_account_id: Option<String>,
  #[serde(default)]
  pub group_chats: Vec<GroupChatRecord>,
  #[serde(default)]
  pub external_agents: Vec<ExternalAgentRecord>,
  #[serde(default)]
  pub skills: Vec<SkillRecord>,
  #[serde(default)]
  pub plugins: Vec<PluginRecord>,
  #[serde(default = "default_quick_prompts")]
  pub quick_prompts: Vec<QuickPromptRecord>,
  /// Store lama (sebelum v1.1.0) tidak punya field ini: anggap kosong.
  #[serde(default)]
  pub workspaces: Vec<WorkspaceRecord>,
  #[serde(default)]
  pub last_active_workspace_id: Option<String>,
  #[serde(default)]
  pub site_adapter_overrides: Vec<SiteAdapterConfig>,
  #[serde(default)]
  pub settings: AppSettings,
}

fn default_store_ver() -> i32 {
  3
}

/// Permintaan konfirmasi eksekusi CLI lokal yang ditahan gerbang desktop.
/// Hanya hidup di memori selama sesi berjalan; tidak pernah disimpan ke store.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingCliConfirmation {
  pub id: String,
  pub group_id: String,
  pub group_name: String,
  pub agent_name: String,
  pub command_summary: String,
  pub task_snippet: String,
  /// desktop_explicit | desktop_implicit | relay | agent
  pub origin: String,
  pub created_at_ms: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ManagerSnapshot {
  pub platform: String,
  pub app_version: String,
  pub active_section: String,
  pub accounts: Vec<MuseAccountRecord>,
  pub active_account_id: Option<String>,
  pub warm_account_ids: Vec<String>,
  pub account_errors: Vec<AccountPageError>,
  pub account_bot_states: Vec<AccountBotState>,
  pub syncing_account_ids: Vec<String>,
  pub group_chats: Vec<GroupChatRecord>,
  pub active_group_id: Option<String>,
  pub external_agents: Vec<ExternalAgentRecord>,
  pub skills: Vec<SkillRecord>,
  pub plugins: Vec<PluginRecord>,
  pub quick_prompts: Vec<QuickPromptRecord>,
  #[serde(default)]
  pub workspaces: Vec<WorkspaceRecord>,
  #[serde(default)]
  pub active_workspace_id: Option<String>,
  pub site_adapters: SiteAdaptersSnapshot,
  pub settings: AppSettings,
  pub global_shortcut_active: bool,
  pub global_shortcut_error: Option<String>,
  pub notice: Option<String>,
  pub user_data_dir: String,
  pub skills_dir: String,
  pub update_state: UpdateState,
  pub downloads: Vec<DownloadItemRecord>,
  pub relay_state: RelayState,
  #[serde(default)]
  pub pending_cli_confirmations: Vec<PendingCliConfirmation>,
  /// Pesan mode terkunci store v4: berkas store ada tetapi tidak bisa
  /// didekripsi/dibaca, jadi persist diblokir dan berkas tidak ditimpa.
  /// None = store normal. Renderer menampilkan banner pemulihan.
  #[serde(default)]
  pub store_locked_message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProxyTestResult {
  pub ok: bool,
  pub status_code: Option<i32>,
  pub latency_ms: i64,
  pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupPayload {
  pub version: i32,
  pub exported_at_ms: i64,
  pub accounts: Vec<MuseAccountRecord>,
  pub account_cookies: HashMap<String, Vec<CookieSpec>>,
  pub group_chats: Vec<GroupChatRecord>,
  pub external_agents: Vec<ExternalAgentRecord>,
  pub skills: Vec<SkillRecord>,
  pub plugins: Vec<PluginRecord>,
  /// Mode Proyek / Workspace (v1.1.0+). Backup lama tidak punya field
  /// ini dan harus tetap terbaca (serde default). Format backup tidak
  /// berubah (field aditif, bukan breaking).
  #[serde(default)]
  pub workspaces: Vec<WorkspaceRecord>,
  pub site_adapter_overrides: Vec<SiteAdapterConfig>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupSummary {
  pub account_count: usize,
  pub cookie_account_count: usize,
  pub group_count: usize,
  pub skill_count: usize,
  pub plugin_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupEnvelope {
  pub format: String,
  pub version: i32,
  pub kdf: String,
  pub iterations: u32,
  pub cipher: String,
  pub salt: String,
  pub iv: String,
  pub tag: String,
  pub ciphertext: String,
  pub created_at_ms: i64,
  pub summary: BackupSummary,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncImportSummary {
  pub added_accounts: usize,
  pub updated_accounts: usize,
  pub imported_cookie_accounts: usize,
  pub merged_groups: usize,
  #[serde(default)]
  pub merged_workspaces: usize,
  pub merged_external_agents: usize,
  pub merged_skills: usize,
  pub merged_plugins: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WebDavTestResult {
  pub ok: bool,
  pub status_code: Option<i32>,
  pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WebDavPushResult {
  pub ok: bool,
  pub remote_url: String,
  pub account_count: usize,
  pub size_bytes: usize,
}

pub fn default_quick_prompts() -> Vec<QuickPromptRecord> {
  vec![
    QuickPromptRecord {
      id: "qp-summary".into(),
      label: "Ringkasan poin".into(),
      content: "Ringkas isi di atas menjadi 3–5 kesimpulan inti, dan cantumkan langkah tindak lanjut:".into(),
    },
    QuickPromptRecord {
      id: "qp-verify".into(),
      label: "Periksa sumber".into(),
      content: "Periksa satu per satu fakta kunci dan sumber data dalam kesimpulan di atas, tandai hal yang belum pasti:".into(),
    },
    QuickPromptRecord {
      id: "qp-table".into(),
      label: "Ubah jadi tabel".into(),
      content: "Susun informasi di atas menjadi tabel perbandingan Markdown yang terstruktur, tonjolkan perbedaan dan kesimpulan:".into(),
    },
    QuickPromptRecord {
      id: "qp-continue".into(),
      label: "Lanjut lebih dalam".into(),
      content: "Lanjutkan alur pemikiran saat ini dengan detail, lengkapi dengan rencana yang dapat dijalankan dan risiko potensial:".into(),
    },
  ]
}

pub fn default_skills(ts: i64) -> Vec<SkillRecord> {
  vec![
    SkillRecord {
      id: "skill-research-brief".into(),
      name: "Briefing riset mendalam".into(),
      slug: "research-brief".into(),
      description: "Berikan kesimpulan dulu, lalu uraikan per bagian: fakta, sumber data, perbandingan kompetitor, risiko, dan rekomendasi.".into(),
      category: "Riset & analisis".into(),
      content: "# Standar briefing riset mendalam\n- Awali dengan kesimpulan inti maksimal 3 kalimat.\n- Bedakan 【fakta terverifikasi】 dan 【inferensi wajar】, cantumkan sumber atau dasar untuk kesimpulan kunci.\n- Cantumkan minimal 2 pandangan berlawanan atau risiko potensial.\n- Akhiri dengan daftar langkah tindak lanjut yang dapat dijalankan.".into(),
      enabled: true,
      scope: "global".into(),
      source_path: None,
      plugin_id: None,
      updated_at_ms: ts,
    },
    SkillRecord {
      id: "skill-code-reviewer".into(),
      name: "Tinjauan kode ketat".into(),
      slug: "code-reviewer".into(),
      description: "Temukan celah keamanan, race condition konkurensi, dan cacat batas berdasarkan prioritas P0/P1/P2, lalu berikan patch perbaikan minimal.".into(),
      category: "Rekayasa & pengembangan".into(),
      content: "# Daftar periksa tinjauan kode ketat\n- Kelompokkan menurut P0 (penghambat/keamanan), P1 (cacat logika/kinerja), P2 (keterawatan).\n- Periksa terutama batas nilai kosong, kunci konkurensi, eskalasi otorisasi, error yang tertelan, dan kebocoran sumber daya.\n- Untuk tiap masalah, berikan lokasi kode yang spesifik dan solusi perbaikan minimal yang layak.".into(),
      enabled: true,
      scope: "global".into(),
      source_path: None,
      plugin_id: None,
      updated_at_ms: ts,
    },
    SkillRecord {
      id: "skill-concise-cn".into(),
      name: "Bahasa Indonesia yang ringkas".into(),
      slug: "concise-cn".into(),
      description: "Hilangkan basa-basi dan kata kosong, langsung ke inti, utamakan kalimat pendek dan daftar terstruktur.".into(),
      category: "Penulisan & tata letak".into(),
      content: "# Batasan ekspresi ringkas\n- Dilarang membuka dengan basa-basi dan mengulang pertanyaan.\n- Utamakan daftar bernomor dan tabel Markdown untuk informasi kompleks.\n- Jika pertanyaan kekurangan prasyarat kunci, berikan jawaban bawaan terbaik dulu, lalu tambahkan 1–2 pertanyaan klarifikasi.".into(),
      enabled: true,
      scope: "global".into(),
      source_path: None,
      plugin_id: None,
      updated_at_ms: ts,
    },
  ]
}

pub fn default_builtin_plugins(ts: i64) -> Vec<PluginRecord> {
  let mut p1_cfg = HashMap::new();
  p1_cfg.insert("preferSingleAllow".into(), serde_json::json!(true));
  p1_cfg.insert("cooldownMs".into(), serde_json::json!(4000));
  p1_cfg.insert("extraDangerKeywords".into(), serde_json::json!(""));

  let mut p2_cfg = HashMap::new();
  p2_cfg.insert("triggerPrefix".into(), serde_json::json!("/"));

  let mut p3_cfg = HashMap::new();
  p3_cfg.insert("includeTimestamp".into(), serde_json::json!(true));

  let mut p4_cfg = HashMap::new();
  p4_cfg.insert("wideChat".into(), serde_json::json!(true));

  let mut p5_cfg = HashMap::new();
  p5_cfg.insert("intervalMins".into(), serde_json::json!(15));
  p5_cfg.insert("isolateSameProxy".into(), serde_json::json!(false));

  vec![
    PluginRecord {
      id: "builtin-auto-approve".into(),
      name: "Penjaga konfirmasi otorisasi otomatis Muse".into(),
      version: "1.0.0".into(),
      description: "Memantau popup otorisasi alat/operasi web Muse dan otomatis mengeklik “Izinkan sekali”; operasi berisiko tinggi seperti hapus, pembayaran, dan keluar otomatis dilewati.".into(),
      author: "Muse Hub".into(),
      builtin: true,
      enabled: false,
      category: "automation".into(),
      config: p1_cfg,
      custom_css: None,
      slash_commands: None,
      webhooks: None,
      bundled_skills: None,
      updated_at_ms: ts,
    },
    PluginRecord {
      id: "builtin-quick-skill-palette".into(),
      name: "Perintah cepat Skill di halaman (/slash)".into(),
      version: "1.0.0".into(),
      description: "Ketik / di kotak chat Muse untuk memicu pelengkapan perintah cepat Skill global dan plugin, mengembangkan templat skill sekali klik, dan mendukung injeksi cepat dari bilah atas.".into(),
      author: "Muse Hub".into(),
      builtin: true,
      enabled: true,
      category: "prompt".into(),
      config: p2_cfg,
      custom_css: None,
      slash_commands: Some(vec![
        PluginSlashCommand {
          command: "summary".into(),
          title: "Ringkasan poin".into(),
          description: "Ringkas isi saat ini menjadi 3–5 kesimpulan inti".into(),
          template: "Ringkas isi berikut menjadi 3–5 kesimpulan inti, dan cantumkan daftar tugas:\n\n{{input}}".into(),
        },
        PluginSlashCommand {
          command: "translate".into(),
          title: "Terjemahan Indonesia–Inggris".into(),
          description: "Mengenali bahasa secara otomatis dan memberikan terjemahan yang alami dan lancar".into(),
          template: "Terjemahkan isi berikut secara alami dan lancar (Bahasa Indonesia ke Inggris, bahasa lain ke Bahasa Indonesia), jaga ketepatan istilah:\n\n{{input}}".into(),
        },
      ]),
      webhooks: None,
      bundled_skills: None,
      updated_at_ms: ts,
    },
    PluginRecord {
      id: "builtin-conversation-exporter".into(),
      name: "Ekspor percakapan Muse ke Markdown".into(),
      version: "1.0.0".into(),
      description: "Ekstrak riwayat pesan lengkap sesi Muse saat ini sekali klik dan ekspor sebagai berkas Markdown terstruktur.".into(),
      author: "Muse Hub".into(),
      builtin: true,
      enabled: true,
      category: "automation".into(),
      config: p3_cfg,
      custom_css: None,
      slash_commands: None,
      webhooks: None,
      bundled_skills: None,
      updated_at_ms: ts,
    },
    PluginRecord {
      id: "builtin-custom-theme-css".into(),
      name: "Peningkatan tata letak & gaya halaman Muse".into(),
      version: "1.0.0".into(),
      description: "Suntikkan CSS kustom ke halaman Muse dengan aman (mis. chat layar lebar, tata letak ringkas, menyembunyikan banner berlebih).".into(),
      author: "Muse Hub".into(),
      builtin: true,
      enabled: false,
      category: "ui".into(),
      config: p4_cfg,
      custom_css: Some("/* Peningkatan bacaan layar lebar Muse */\nmain [class*='max-w-'] { max-width: 1080px !important; }".into()),
      slash_commands: None,
      webhooks: None,
      bundled_skills: None,
      updated_at_ms: ts,
    },
    PluginRecord {
      id: "builtin-quota-keepalive".into(),
      name: "Keep-alive latar & pemeriksaan kuota otomatis".into(),
      version: "1.0.0".into(),
      description: "Memeriksa secara berkala validitas sesi serta kuota berlangganan/tambahan akun Muse yang sudah login, mendukung pemanasan latar untuk peralihan instan dan isolasi proksi yang sama secara opsional.".into(),
      author: "Muse Hub".into(),
      builtin: true,
      enabled: true,
      category: "automation".into(),
      config: p5_cfg,
      custom_css: None,
      slash_commands: None,
      webhooks: None,
      bundled_skills: None,
      updated_at_ms: ts,
    },
  ]
}

pub fn ensure_builtin_plugins(existing: Vec<PluginRecord>) -> Vec<PluginRecord> {
  let defaults = default_builtin_plugins(now_ms());
  let mut by_id: HashMap<String, PluginRecord> = HashMap::new();
  for p in &existing {
    by_id.insert(p.id.clone(), p.clone());
  }
  let mut out = Vec::new();
  for def in defaults {
    if let Some(mut prev) = by_id.remove(&def.id) {
      prev.builtin = true;
      for (k, v) in def.config {
        prev.config.entry(k).or_insert(v);
      }
      out.push(prev);
    } else {
      out.push(def);
    }
  }
  for custom in existing {
    if !custom.builtin {
      out.push(custom);
    }
  }
  out
}

pub fn builtin_site_adapters() -> Vec<SiteAdapterConfig> {
  let sv = |items: &[&str]| items.iter().map(|s| (*s).to_string()).collect::<Vec<_>>();
  vec![
    SiteAdapterConfig {
      id: "muse".into(),
      name: "Muse · Meta".into(),
      host_patterns: sv(&["muse.ai", "*.muse.ai"]),
      composer_selectors: sv(&["textarea[placeholder*=\"Pesan\" i]", "textarea[placeholder*=\"消息\"]", "textarea[placeholder*=\"Message\" i]", "textarea"]),
      send_button_selectors: sv(&["button[aria-label*=\"Kirim\" i]", "button[title*=\"Kirim\" i]", "button[aria-label*=\"发送\"]", "button[title*=\"发送\"]", "button[aria-label*=\"Send\" i]", "button[type=\"submit\"]"]),
      stop_button_selectors: sv(&["button[aria-label*=\"Berhenti\" i]", "button[aria-label*=\"停止\"]", "button[aria-label*=\"Stop\" i]", "button[data-testid*=\"stop\" i]"]),
      message_list_selectors: sv(&["[data-testid=\"message-list\"]"]),
      assistant_message_selectors: sv(&["[data-message-author-role=\"assistant\"]", "[data-testid*=\"assistant\" i]"]),
      new_chat_selectors: sv(&["button[aria-label*=\"Chat baru\" i]", "button[aria-label*=\"新对话\"]", "button[aria-label*=\"New chat\" i]", "a[aria-label*=\"New chat\" i]"]),
      new_chat_url: Some("https://muse.ai/".into()),
      thread_url_patterns: sv(&["/c/", "/chat/", "/thread/", "/s/"]),
      transient_status_words: sv(&[
        "正在预热", "预热中", "空闲中", "已连接", "连接中", "正在连接", "仍在发送中", "发送中",
        "努力工作中", "工作中", "努力思考中", "检索中", "正在检索", "正在回复", "回复中",
        "正在分析", "分析中", "正在查询", "查询中", "正在处理", "处理中", "正在生成", "生成中",
        "正在准备", "准备中", "搜索中", "正在搜索", "正在搜索网页", "正在联网搜索",
        "Researching channels", "Researching", "Searching", "加载中", "待命中",
 "Sedang menyiapkan", "Sedang menyambungkan", "Masih mengirim", "Sedang mengirim",
 "Sedang bekerja", "Sedang berpikir", "Sedang mencari", "Sedang membalas",
 "Sedang menganalisis", "Sedang memproses", "Sedang membuat", "Sedang memuat",
 "Sudah terhubung", "Menunggu giliran",
      ]),
      chat_api_patterns: sv(&["/api/", "/events", "/chat", "/view"]),
      prefer_enter_submit: false,
      async_agent: true,
    },
    SiteAdapterConfig {
      id: "generic".into(),
      name: "Adaptasi umum (cadangan)".into(),
      host_patterns: sv(&["*"]),
      composer_selectors: sv(&["textarea", "[contenteditable=\"true\"]", "[role=\"textbox\"]"]),
      send_button_selectors: sv(&["button[data-testid*=\"send\" i]", "button[aria-label*=\"Kirim\" i]", "button[aria-label*=\"Send\" i]", "button[aria-label*=\"发送\"]", "button[type=\"submit\"]"]),
      stop_button_selectors: sv(&["button[aria-label*=\"Berhenti\" i]", "button[aria-label*=\"Stop\" i]", "button[aria-label*=\"停止\"]", "button[data-testid*=\"stop\" i]", "[aria-busy=\"true\"]"]),
      message_list_selectors: sv(&["[data-testid=\"message-list\"]", "[data-testid*=\"chat-messages\" i]"]),
      assistant_message_selectors: sv(&["[data-message-author-role=\"assistant\"]", "[data-role=\"assistant\"]"]),
      new_chat_selectors: sv(&["button[aria-label*=\"Chat baru\" i]", "button[aria-label*=\"New chat\" i]", "button[aria-label*=\"新对话\"]"]),
      new_chat_url: None,
      thread_url_patterns: sv(&["/c/", "/chat/", "/app/", "/s/", "cid="]),
      transient_status_words: vec![],
      chat_api_patterns: sv(&["/api/", "/chat", "/conversation", "/completion", "/stream"]),
      prefer_enter_submit: false,
      async_agent: false,
    },
  ]
}

pub fn merge_site_adapters(overrides: &[SiteAdapterConfig]) -> Vec<SiteAdapterConfig> {
  let mut result = builtin_site_adapters();
  for ov in overrides {
    if let Some(idx) = result.iter().position(|a| a.id == ov.id) {
      result[idx] = ov.clone();
    } else if let Some(g_idx) = result.iter().position(|a| a.id == "generic") {
      result.insert(g_idx, ov.clone());
    } else {
      result.push(ov.clone());
    }
  }
  result
}

pub fn resolve_adapter_for_host(overrides: &[SiteAdapterConfig], host: &str) -> SiteAdapterConfig {
  let h = host.trim().to_lowercase();
  let adapters = merge_site_adapters(overrides);
  for a in &adapters {
    if a.id == "generic" {
      continue;
    }
    for pat in &a.host_patterns {
      let p = pat.trim().to_lowercase();
      if p == "*" {
        return a.clone();
      }
      if let Some(suf) = p.strip_prefix("*.") {
        if h == suf || h.ends_with(&format!(".{suf}")) {
          return a.clone();
        }
      } else if h == p {
        return a.clone();
      }
    }
  }
  adapters
    .into_iter()
    .find(|a| a.id == "generic")
    .unwrap_or_else(|| builtin_site_adapters().remove(1))
}

pub fn create_default_store() -> MuseStoreFile {
  let ts = now_ms();
  MuseStoreFile {
    version: 3,
    accounts: vec![],
    last_active_account_id: None,
    group_chats: vec![],
    external_agents: vec![],
    skills: default_skills(ts),
    plugins: default_builtin_plugins(ts),
    quick_prompts: default_quick_prompts(),
    workspaces: vec![],
    last_active_workspace_id: None,
    site_adapter_overrides: vec![],
    settings: AppSettings::default(),
  }
}

/// Kunci store v4 yang hidup di memori selama sesi: DEK + wrappedKey DPAPI.
/// Dibuat saat migrasi legacy / store baru / reset / pemulihan impor, atau
/// dibuka dari envelope yang ada saat load terenkripsi berhasil.
#[derive(Clone)]
pub struct StoreKeyMaterial {
  pub dek: [u8; 32],
  pub wrapped_key: String,
}

impl StoreKeyMaterial {
  /// DEK acak baru yang langsung di-wrap DPAPI.
  pub fn generate() -> Result<Self, String> {
    let dek = crate::store_crypto::generate_dek();
    let wrapped_key = crate::store_crypto::wrap_dek_dpapi(&dek)?;
    Ok(Self { dek, wrapped_key })
  }
}

/// Hasil load store v4. `locked_message` terisi berarti berkas store ada
/// tetapi tidak bisa dibuka: store di memori hanya default sementara,
/// persist WAJIB diblokir, dan berkas asli tidak boleh ditimpa sampai
/// pengguna memulihkan lewat impor backup/WebDAV atau reset eksplisit.
pub struct LoadedStore {
  pub store: MuseStoreFile,
  pub key: Option<StoreKeyMaterial>,
  pub locked_message: Option<String>,
}

fn normalize_loaded_store(mut parsed: MuseStoreFile) -> MuseStoreFile {
  parsed.plugins = ensure_builtin_plugins(parsed.plugins);
  if parsed.skills.is_empty() {
    parsed.skills = default_skills(now_ms());
  }
  if parsed.quick_prompts.is_empty() {
    parsed.quick_prompts = default_quick_prompts();
  }
  if let Some(pl) = parsed.plugins.iter_mut().find(|p| p.id == "builtin-auto-approve") {
    pl.enabled = parsed.settings.auto_approve;
  }
  parsed
}

fn locked_store(message: String) -> LoadedStore {
  LoadedStore {
    store: create_default_store(),
    key: None,
    locked_message: Some(message),
  }
}

const STORE_LOCKED_HINT: &str = "Berkas store tidak ditimpa dan perubahan tidak akan disimpan. Pulihkan dengan mengimpor backup .musebackup / menarik dari WebDAV, atau reset store secara eksplisit dari banner pemulihan (reset menghapus store lama).";

/// Muat store dari disk (format v4 terenkripsi, migrasi legacy plaintext,
/// atau default bila berkas belum ada).
///
/// - Berkas tidak ada: store default + DEK baru; envelope ditulis pada
///   persist pertama.
/// - Tanpa field `format` (legacy plaintext): parse, salin cadangan
///   `*.pre-v4.bak`, tulis envelope v4 atomik, verifikasi dengan mendekripsi
///   ulang berkas yang baru ditulis + parse. Cadangan plaintext dihapus
///   setelah load terenkripsi berikutnya berhasil (bukan langsung), agar
///   masih ada jalan pulih bila proses mati di tengah migrasi; ia tidak
///   ditinggalkan permanen. Bila migrasi gagal di titik mana pun, berkas
///   legacy dibiarkan utuh dan aplikasi masuk mode terkunci.
/// - Envelope v4: unwrap DEK via DPAPI lalu dekripsi. Gagal (berkas dari
///   pengguna/mesin lain, rusak, diubah) -> mode terkunci, berkas utuh.
/// - Format asing / JSON rusak / gagal baca selain "tidak ada" -> terkunci.
pub fn load_store(path: &Path) -> LoadedStore {
  use crate::store_crypto::{
    classify_store_bytes, decrypt_store_envelope, pre_v4_backup_path, remove_pre_v4_backup,
    save_store_envelope_atomic, unwrap_dek_dpapi, StoreEnvelopeV4, StoreFileKind,
  };

  let raw = match fs::read(path) {
    Ok(bytes) => bytes,
    Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
      // Instalasi baru: default seperti sebelumnya, DEK dibuat sekarang
      // agar persist pertama langsung menulis envelope terenkripsi.
      return match StoreKeyMaterial::generate() {
        Ok(key) => LoadedStore {
          store: create_default_store(),
          key: Some(key),
          locked_message: None,
        },
        Err(e) => locked_store(format!(
          "Gagal membuat kunci enkripsi store baru: {e}. {STORE_LOCKED_HINT}"
        )),
      };
    }
    Err(e) => {
      return locked_store(format!(
        "Berkas store tidak bisa dibaca ({e}). {STORE_LOCKED_HINT}"
      ));
    }
  };

  match classify_store_bytes(&raw) {
    Ok(StoreFileKind::EnvelopeV4) => {
      let env: StoreEnvelopeV4 = match serde_json::from_slice(&raw) {
        Ok(env) => env,
        Err(_) => {
          return locked_store(format!(
            "Envelope store terenkripsi rusak dan tidak bisa dibaca. {STORE_LOCKED_HINT}"
          ));
        }
      };
      if env.key_wrap != "dpapi" {
        return locked_store(format!(
          "Store terenkripsi dengan pembungkus kunci \"{}\" yang tidak bisa dibuka di Windows (berkas mungkin berasal dari macOS). {STORE_LOCKED_HINT}",
          env.key_wrap
        ));
      }
      let Some(wrapped_key) = env.wrapped_key.clone() else {
        return locked_store(format!(
          "Envelope store tidak membawa wrappedKey DPAPI. {STORE_LOCKED_HINT}"
        ));
      };
      let dek = match unwrap_dek_dpapi(&wrapped_key) {
        Ok(dek) => dek,
        Err(e) => return locked_store(format!("{e}. {STORE_LOCKED_HINT}")),
      };
      let plain = match decrypt_store_envelope(&env, &dek) {
        Ok(plain) => plain,
        Err(e) => return locked_store(format!("{e}. {STORE_LOCKED_HINT}")),
      };
      let parsed: MuseStoreFile = match serde_json::from_slice(&plain) {
        Ok(parsed) => parsed,
        Err(_) => {
          return locked_store(format!(
            "Isi store setelah dekripsi tidak bisa dibaca. {STORE_LOCKED_HINT}"
          ));
        }
      };
      // Load terenkripsi berhasil: cadangan plaintext pra-v4 (bila masih
      // ada dari migrasi sesi sebelumnya) sekarang aman dihapus.
      remove_pre_v4_backup(path);
      LoadedStore {
        store: normalize_loaded_store(parsed),
        key: Some(StoreKeyMaterial { dek, wrapped_key }),
        locked_message: None,
      }
    }
    Ok(StoreFileKind::LegacyPlaintext) => {
      let parsed: MuseStoreFile = match serde_json::from_slice(&raw) {
        Ok(parsed) => parsed,
        Err(_) => {
          return locked_store(format!(
            "Berkas store lama (plaintext) rusak dan tidak bisa dibaca. {STORE_LOCKED_HINT}"
          ));
        }
      };
      let store = normalize_loaded_store(parsed);
      // Migrasi sekali jalan: cadangan plaintext dulu, baru envelope.
      let backup_path = pre_v4_backup_path(path);
      if let Err(e) = fs::write(&backup_path, &raw) {
        return locked_store(format!(
          "Migrasi enkripsi store dibatalkan: gagal menulis cadangan sementara {} ({e}); berkas lama dibiarkan utuh. {STORE_LOCKED_HINT}",
          backup_path.display()
        ));
      }
      let key = match StoreKeyMaterial::generate() {
        Ok(key) => key,
        Err(e) => {
          return locked_store(format!(
            "Migrasi enkripsi store dibatalkan: {e}; berkas lama dibiarkan utuh. {STORE_LOCKED_HINT}"
          ));
        }
      };
      let json = match serde_json::to_vec_pretty(&store) {
        Ok(json) => json,
        Err(e) => {
          return locked_store(format!(
            "Migrasi enkripsi store dibatalkan: serialisasi gagal ({e}); berkas lama dibiarkan utuh. {STORE_LOCKED_HINT}"
          ));
        }
      };
      if let Err(e) = save_store_envelope_atomic(&json, path, &key.dek, &key.wrapped_key) {
        return locked_store(format!(
          "Migrasi enkripsi store gagal saat menulis envelope: {e}. Cadangan plaintext sementara ada di {}. {STORE_LOCKED_HINT}",
          backup_path.display()
        ));
      }
      // Verifikasi: baca ulang berkas yang baru ditulis, dekripsi, parse.
      // .bak sengaja belum dihapus di sini; ia dihapus pada load
      // terenkripsi berikutnya yang berhasil (lihat cabang EnvelopeV4).
      let verified = (|| -> Result<(), String> {
        let written = fs::read(path).map_err(|e| e.to_string())?;
        let env: StoreEnvelopeV4 =
          serde_json::from_slice(&written).map_err(|_| "envelope hasil migrasi tidak terbaca".to_string())?;
        let plain = decrypt_store_envelope(&env, &key.dek)?;
        let _: MuseStoreFile =
          serde_json::from_slice(&plain).map_err(|_| "isi hasil migrasi tidak terbaca".to_string())?;
        Ok(())
      })();
      if let Err(e) = verified {
        return locked_store(format!(
          "Verifikasi migrasi enkripsi store gagal: {e}. Cadangan plaintext sementara ada di {} dan berkas tidak akan ditimpa. {STORE_LOCKED_HINT}",
          backup_path.display()
        ));
      }
      LoadedStore {
        store,
        key: Some(key),
        locked_message: None,
      }
    }
    Ok(StoreFileKind::UnknownFormat(format)) => locked_store(format!(
      "Format berkas store {format} tidak dikenal versi aplikasi ini. {STORE_LOCKED_HINT}"
    )),
    Err(e) => locked_store(format!("Berkas store rusak: {e}. {STORE_LOCKED_HINT}")),
  }
}

/// Simpan store sebagai envelope v4 terenkripsi (tmp + fsync + rename,
/// nonce baru tiap save). Pemanggil wajib memblokir panggilan ini selama
/// mode terkunci; fungsi ini sendiri tidak pernah menulis plaintext.
pub fn save_store_atomic(
  store: &MuseStoreFile,
  path: &Path,
  key: &StoreKeyMaterial,
) -> Result<(), String> {
  let json =
    serde_json::to_vec_pretty(store).map_err(|e| format!("Serialisasi store gagal: {e}"))?;
  crate::store_crypto::save_store_envelope_atomic(&json, path, &key.dek, &key.wrapped_key)
}

#[cfg(test)]
mod store_v4_tests {
  use super::*;
  use crate::store_crypto::{
    encrypt_store_plaintext, generate_dek, pre_v4_backup_path, StoreEnvelopeV4,
  };

  fn temp_store_path(tag: &str) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!("muse-hub-store-test-{}-{tag}", uuid::Uuid::new_v4()));
    fs::create_dir_all(&dir).unwrap();
    dir.join("muse-switcher-store.json")
  }

  #[test]
  fn decrypt_failure_locks_and_does_not_overwrite() {
    // Envelope valid secara struktur tetapi DEK-nya bukan milik berkas ini
    // (simulasi berkas dari mesin lain / rusak): load harus terkunci dan
    // byte berkas harus persis sama setelahnya.
    let path = temp_store_path("locked");
    let dek = generate_dek();
    let env = encrypt_store_plaintext(
      br#"{"version":3,"accounts":[]}"#,
      &dek,
      "dpapi",
      Some("d3JhcHBlZA==".into()),
    )
    .unwrap();
    let original = serde_json::to_vec_pretty(&env).unwrap();
    fs::write(&path, &original).unwrap();

    let loaded = load_store(&path);
    assert!(loaded.locked_message.is_some(), "load harus masuk mode terkunci");
    assert!(loaded.key.is_none());
    assert_eq!(fs::read(&path).unwrap(), original, "berkas tidak boleh ditimpa");
    let _ = fs::remove_dir_all(path.parent().unwrap());
  }

  #[test]
  fn corrupt_and_unknown_format_lock_without_overwrite() {
    for (tag, content) in [
      ("corrupt", &b"ini bukan json sama sekali"[..]),
      ("unknown", &br#"{"format":"muse-hub-store-v99","version":99}"#[..]),
      ("legacy-corrupt", &br#"{"version":"bukan-angka"}"#[..]),
    ] {
      let path = temp_store_path(tag);
      fs::write(&path, content).unwrap();
      let loaded = load_store(&path);
      assert!(loaded.locked_message.is_some(), "{tag}: harus terkunci");
      assert_eq!(fs::read(&path).unwrap(), content, "{tag}: berkas utuh");
      let _ = fs::remove_dir_all(path.parent().unwrap());
    }
  }

  #[cfg(not(windows))]
  #[test]
  fn legacy_migration_failure_on_non_windows_keeps_plaintext() {
    // Di non-Windows DPAPI adalah stub yang error: migrasi legacy harus
    // batal dengan mode terkunci dan berkas plaintext dibiarkan utuh
    // (di Windows jalur yang sama menyelesaikan migrasi + verifikasi).
    let path = temp_store_path("legacy");
    let legacy = serde_json::to_vec_pretty(&create_default_store()).unwrap();
    fs::write(&path, &legacy).unwrap();
    let loaded = load_store(&path);
    assert!(loaded.locked_message.is_some());
    assert_eq!(fs::read(&path).unwrap(), legacy, "plaintext legacy utuh");
    // Cadangan .pre-v4.bak sudah sempat ditulis sebelum kegagalan wrap.
    assert_eq!(fs::read(pre_v4_backup_path(&path)).unwrap(), legacy);
    let _ = fs::remove_dir_all(path.parent().unwrap());
  }

  #[test]
  fn save_then_envelope_shape_is_v4() {
    // save_store_atomic selalu menulis envelope v4 (bukan plaintext),
    // dengan wrappedKey yang diteruskan apa adanya.
    let path = temp_store_path("save");
    let key = StoreKeyMaterial {
      dek: generate_dek(),
      wrapped_key: "d3JhcHBlZA==".into(),
    };
    save_store_atomic(&create_default_store(), &path, &key).unwrap();
    let raw = fs::read(&path).unwrap();
    let env: StoreEnvelopeV4 = serde_json::from_slice(&raw).unwrap();
    assert_eq!(env.format, "muse-hub-store-v4");
    assert_eq!(env.version, 4);
    assert_eq!(env.key_wrap, "dpapi");
    assert_eq!(env.wrapped_key.as_deref(), Some("d3JhcHBlZA=="));
    let plain = crate::store_crypto::decrypt_store_envelope(&env, &key.dek).unwrap();
    let parsed: MuseStoreFile = serde_json::from_slice(&plain).unwrap();
    assert_eq!(parsed.version, 3);
    let _ = fs::remove_dir_all(path.parent().unwrap());
  }
}
