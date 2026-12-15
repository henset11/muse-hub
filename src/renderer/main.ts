import qrcode from "qrcode-generator";
import { formatRemainingExpiry } from "../shared/quota";
import { boundMemberKeys, sortAccountsForList } from "../shared/account-activity";
import { BUILTIN_SKILL_PRESETS, SAMPLE_CUSTOM_PLUGIN_MANIFEST } from "../shared/skills-plugins";
import {
  filterQuickPromptsForWorkspace,
  normalizeWorkspaceIcon,
  planWorkspaceActivation,
  sortWorkspaces,
  suggestWorkspaceName,
  validateWorkspaceDraft,
  workspaceShortcutIndex,
  WORKSPACE_FOLDER_MAX,
  WORKSPACE_ICONS,
  WORKSPACE_NAME_MAX,
  WORKSPACE_NOTE_MAX,
  WORKSPACE_URL_MAX,
} from "../shared/workspace";
import type {
  AppSection,
  CliConfirmationDecision,
  DownloadItemRecord,
  ExternalAgentKind,
  GroupChatRecord,
  GroupSharedSkill,
  GroupWorkflowMode,
  LanguageMode,
  ManagerSnapshot,
  MemberKey,
  MemberKind,
  MuseAccountRecord,
  ScheduledTaskItem,
  SharedCapabilityItem,
  SkillScope,
  WorkspaceRecord,
} from "../shared/types";
import type { MuseDesktopApi } from "./bridge";
import { createNativeMuseApi } from "./bridge";
import {
  buildAuditCapabilitiesPrompt,
  buildBatchImportCapabilitiesPrompt,
  parseCapabilitiesReply,
  wrapGroupMemoryIsolationPrompt,
} from "./capability-sync";
import { loadLanguagePref, resolveLang, saveLanguagePref, t } from "./i18n";
import { BRAND_LOGO_SVG, ICO } from "./icons";

const api: MuseDesktopApi = createNativeMuseApi();
let snapshot: ManagerSnapshot | null = null;
let localToast: { text: string; isError: boolean } | null = null;
let dismissedSnapshotNotice: string | null = null;
let toastTimer: number | null = null;

// Local UI state
let sidebarCollapsed = false;
let accountSearch = "";
let selectedAccountTag = "";
let skillsTab: "skills" | "plugins" | "sync_hub" = "skills";
let skillSearch = "";
let languagePref: LanguageMode = loadLanguagePref();
const CAP_STORAGE_KEY = "muse_shared_capabilities_v1";
let sharedCapabilities: SharedCapabilityItem[] = (() => {
  try {
    const raw = localStorage.getItem(CAP_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // ignore
  }
  return [];
})();
let capSourceAccountId = "";
let capTargetAccountId = "";
let capPasteOpen = false;
let capPasteText = "";
let miniMode = false;
let groupIsolateMemory = (() => {
  try { return localStorage.getItem("muse_group_isolate_mem_v1") === "1"; } catch { return false; }
})();
let dynamicAvatarAccent = (() => {
  try { return localStorage.getItem("muse_dynamic_accent_v1") === "1"; } catch { return false; }
})();
let privacyPin = (() => {
  try { return localStorage.getItem("muse_privacy_pin_v1") || ""; } catch { return ""; }
})();
let appLocked = Boolean(privacyPin);
let lockError = "";
let lastAccentAvatarKey = "";

function applyDynamicAvatarAccent(): void {
  const root = document.documentElement;
  if (!dynamicAvatarAccent || !snapshot) {
    if (lastAccentAvatarKey) {
      root.style.removeProperty("--primary");
      root.style.removeProperty("--primary-soft");
      lastAccentAvatarKey = "";
    }
    return;
  }
  const acc = snapshot.accounts.find((a) => a.id === snapshot?.activeAccountId);
  const src = acc?.avatarUrl || "";
  if (!src) {
    root.style.removeProperty("--primary");
    root.style.removeProperty("--primary-soft");
    lastAccentAvatarKey = "";
    return;
  }
  if (src === lastAccentAvatarKey) return;
  lastAccentAvatarKey = src;
  const img = new Image();
  img.crossOrigin = "anonymous";
  img.onload = () => {
    try {
      const c = document.createElement("canvas");
      c.width = 16;
      c.height = 16;
      const ctx = c.getContext("2d");
      if (!ctx) return;
      ctx.drawImage(img, 0, 0, 16, 16);
      const data = ctx.getImageData(0, 0, 16, 16).data;
      let rSum = 0, gSum = 0, bSum = 0, count = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] < 128) continue;
        const r = data[i], g = data[i + 1], b = data[i + 2];
        const max = Math.max(r, g, b), min = Math.min(r, g, b);
        if (max - min < 22 || max < 40 || min > 225) continue;
        rSum += r; gSum += g; bSum += b; count += 1;
      }
      if (count < 4) return;
      const r = Math.max(24, Math.min(205, Math.round(rSum / count)));
      const g = Math.max(24, Math.min(185, Math.round(gSum / count)));
      const b = Math.max(24, Math.min(215, Math.round(bSum / count)));
      root.style.setProperty("--primary", `rgb(${r}, ${g}, ${b})`);
      root.style.setProperty("--primary-soft", `rgba(${r}, ${g}, ${b}, 0.12)`);
    } catch {
      // ignore cross-origin canvas taint
    }
  };
  img.src = src;
}

// bi(id, en): first argument is Bahasa Indonesia (default); English only when
// the resolved language is en-US. zh-CN falls back to Indonesian for these
// inline strings (full zh-CN text lives in the i18n dictionary).
function bi(id: string, en: string): string {
  return resolveLang(languagePref) === "en-US" ? en : id;
}

function saveSharedCapabilities(): void {
  try {
    localStorage.setItem(CAP_STORAGE_KEY, JSON.stringify(sharedCapabilities));
  } catch {
    // ignore
  }
}

function mergeSharedCapabilities(incoming: SharedCapabilityItem[]): number {
  let addedOrUpdated = 0;
  for (const item of incoming) {
    const idx = sharedCapabilities.findIndex(
      (x) => x.kind === item.kind && x.name.toLowerCase() === item.name.toLowerCase()
    );
    if (idx >= 0) {
      const prev = sharedCapabilities[idx];
      const mergedSynced = Array.from(new Set([...prev.syncedAccountIds,...item.syncedAccountIds]));
      sharedCapabilities[idx] = {...prev,...item, id: prev.id, syncedAccountIds: mergedSynced };
    } else {
      sharedCapabilities.unshift(item);
    }
    addedOrUpdated += 1;
  }
  saveSharedCapabilities();
  return addedOrUpdated;
}
let selectedGroupTargets: MemberKey[] = [];
let selectedAutoChannels: MemberKind[] = [];
let groupDraftInput = "";
let syncPassphrase = "";

const AVATAR_GRADIENTS = [
  "linear-gradient(135deg, #0058d6, #2589ff)",
  "linear-gradient(135deg, #0284c7, #06b6d4)",
  "linear-gradient(135deg, #059669, #10b981)",
  "linear-gradient(135deg, #d97706, #f59e0b)",
  "linear-gradient(135deg, #4f46e5, #6366f1)",
  "linear-gradient(135deg, #0f766e, #0284c7)",
];

function avatarGradientFor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return AVATAR_GRADIENTS[hash % AVATAR_GRADIENTS.length];
}

type ModalState =
  | null
  | {
      kind: "account";
      editingId: string | null;
      alias: string;
      email: string;
      note: string;
      tags: string;
      proxyUrl: string;
      timezone: string;
      cookieText: string;
      proxyTestMsg: string;
      advancedOpen: boolean;
    }
  | {
      kind: "quick_prompts";
      editingId: string | null;
      label: string;
      content: string;
    }
  | {
      kind: "workspace";
      editingId: string | null;
      name: string;
      accountId: string | null;
      groupId: string | null;
      section: AppSection;
      note: string;
      icon: string;
      skillIds: string[];
      applySkills: boolean;
      quickPromptIds: string[];
      projectUrl: string;
      folderPath: string;
    }
  | {
      kind: "group";
      editingId: string | null;
      name: string;
      members: MemberKey[];
    }
  | {
      kind: "external_agents";
      editingId: string | null;
      agentKind: ExternalAgentKind;
      name: string;
      baseUrl: string;
      apiKey: string;
      model: string;
      command: string;
      args: string;
      workdir: string;
    }
  | {
      kind: "group_knowledge";
      groupId: string;
      tab: "context" | "skills" | "roles";
      sharedContext: string;
      sharedSkills: GroupSharedSkill[];
      memberRoles: Record<string, string>;
    }
  | {
      kind: "skill_editor";
      editingId: string | null;
      name: string;
      slug: string;
      description: string;
      category: string;
      scope: SkillScope;
      content: string;
    }
  | {
      kind: "plugin_install";
      rawJson: string;
    }
  | {
      kind: "plugin_config";
      pluginId: string;
      customCss: string;
      extraDanger: string;
      cooldownMs: number;
      intervalMins: number;
    }
  | {
      kind: "cli_confirm";
      confirmationId: string;
    }
  | {
      kind: "update";
    }
  | {
      kind: "downloads";
    }
  | {
      kind: "tasks";
      loading: boolean;
      items: ScheduledTaskItem[];
    }
  | {
      kind: "command_palette";
      query: string;
    }
  | {
      kind: "pin_setup";
      pin1: string;
      pin2: string;
      error: string;
    }
  | {
      kind: "relay";
      tab: "lan" | "remote";
      selectedLanIdx: number;
      portInput: string;
      relayUrlInput: string;
      testing?: boolean;
      diagResult?: {
        ok: boolean;
        normalizedUrl: string;
        summary: string;
        hint: string;
        steps: Array<{ id: string; label: string; ok: boolean; detail: string; ms?: number }>;
      } | null;
      troubleshootOpen?: boolean;
      troubleshootInput?: string;
      troubleshootOutcome?: {
        status: "ok" | "warn" | "err";
        title: string;
        reason: string;
        solution: string;
        fixCommand?: string;
        extractedUrl?: string;
      } | null;
    };

function diagnoseRelayLogText(raw: string): {
  status: "ok" | "warn" | "err";
  title: string;
  reason: string;
  solution: string;
  fixCommand?: string;
  extractedUrl?: string;
} {
  const txt = (raw || "").trim();
  const urlMatch = txt.match(/(?:wss?|https?):\/\/[a-z0-9._-]+(?::\d+)?(?:\/[^\s"'<>]*)?/i);
  const extractedUrl = urlMatch ? urlMatch[0].replace(/[.,;)]+$/, "") : undefined;

  if (/Could not detect a directory containing static files/i.test(txt)) {
    return {
      status: "err",
      title: "Folder atau perintah deploy salah (memicu deteksi situs statis)",
      reason: "Anda menjalankan perintah deploy di folder yang salah (relay-worker/wrangler.toml tidak terbaca), sehingga Wrangler mengira Anda men-deploy halaman web statis.",
      solution: "Masuk dulu dengan cd ke folder relay-worker di repositori, lalu jalankan npx wrangler deploy (jangan pakai pages deploy).",
      fixCommand: "cd relay-worker && npx wrangler deploy",
    };
  }
  if (/new_sqlite_classes|must use.*sqlite|Durable Objects.*free plan|10097/i.test(txt)) {
    return {
      status: "err",
      title: "Paket gratis Cloudflare wajib memakai migrasi SQLite Durable Object",
      reason: "Akun gratis yang men-deploy Durable Objects harus memakai new_sqlite_classes (versi terbaru repositori ini sudah menyertakan konfigurasi itu).",
      solution: "Pastikan relay-worker/wrangler.toml terbaru sudah diambil, lalu deploy ulang dari folder relay-worker.",
      fixCommand: "cd relay-worker && npx wrangler deploy",
    };
  }
  if (/workers\.dev subdomain|register a workers\.dev|10063/i.test(txt)) {
    return {
      status: "warn",
      title: "Akun Cloudflare belum mengaktifkan subdomain workers.dev",
      reason: "Akun Cloudflare baru harus mengambil subdomain workers.dev gratis di dashboard web sebelum pertama kali men-deploy Worker.",
      solution: "Buka dash.cloudflare.com → menu kiri “Workers & Pages” → atur subdomain gratis sekali sesuai petunjuk, lalu jalankan ulang perintah deploy.",
      fixCommand: "cd relay-worker && npx wrangler deploy",
    };
  }
  if (/Authentication error|not logged in|CLOUDFLARE_API_TOKEN|10000|Unable to authenticate/i.test(txt)) {
    return {
      status: "err",
      title: "Belum login ke akun Cloudflare atau sesi login sudah kedaluwarsa",
      reason: "Wrangler di terminal belum menerima token otorisasi Cloudflare.",
      solution: "Jalankan perintah login dulu, klik “Allow” di browser untuk memberi otorisasi, lalu deploy.",
      fixCommand: "cd relay-worker && npx wrangler login && npx wrangler deploy",
    };
  }
  if (/Missing entry-point|No wrangler\.(toml|json)|Could not resolve.*index\.js/i.test(txt)) {
    return {
      status: "err",
      title: "Folder saat ini tidak memiliki file konfigurasi relay (wrangler.toml)",
      reason: "Terminal tidak berada di dalam folder relay-worker.",
      solution: "Masuk dulu ke folder relay-worker di repositori muse-hub, lalu jalankan deploy.",
      fixCommand: "cd relay-worker && npx wrangler deploy",
    };
  }
  if (/ENOTFOUND|ETIMEDOUT|ECONNRESET|ECONNREFUSED|fetch failed|certificate/i.test(txt)) {
    return {
      status: "err",
      title: "Jaringan terminal tidak dapat terhubung ke API Cloudflare",
      reason: "Terminal saat ini tidak memakai proxy, atau jaringan lokal memblokir api.cloudflare.com.",
      solution: "Aktifkan variabel lingkungan proxy (HTTPS_PROXY) di terminal atau mode peningkatan sistem, lalu coba deploy lagi.",
    };
  }
  if (/Uploaded|Published|Deployed/i.test(txt) && extractedUrl) {
    return {
      status: "ok",
      title: "Log menunjukkan deploy berhasil! Menguji konektivitas secara otomatis…",
      reason: `Alamat relay terdeteksi dari log: ${extractedUrl}`,
      solution: "Sudah diisi otomatis ke kolom di atas dan mulai menguji /health serta handshake kanal terenkripsi; lihat hasil pemeriksaan di atas.",
      extractedUrl,
    };
  }
  if (extractedUrl) {
    return {
      status: "ok",
      title: "Alamat relay terdeteksi, menguji ketersediaannya secara otomatis…",
      reason: `Alamat terdeteksi: ${extractedUrl}`,
      solution: "Sudah diisi otomatis ke kolom di atas dan mulai 3 pemeriksaan konektivitas; dalam beberapa detik hasilnya terlihat.",
      extractedUrl,
    };
  }
  if (/ERROR|✘|failed|Exception|TypeError/i.test(txt)) {
    return {
      status: "err",
      title: "Error terminal terdeteksi",
      reason: "Log ini berisi output error; deploy Worker belum selesai.",
      solution: "Pastikan: 1) Node.js >= 18; 2) folder terminal saat ini adalah relay-worker; 3) sudah menjalankan npx wrangler login untuk login ke Cloudflare.",
      fixCommand: "cd relay-worker && npx wrangler login && npx wrangler deploy",
    };
  }
  return {
    status: "warn",
    title: "Error spesifik atau domain relay tidak terdeteksi",
    reason: "Anda dapat menempel output terminal lengkap (termasuk baris error atau URL workers.dev), atau langsung memasukkan alamat relay di atas lalu klik “Tes Relay”.",
    solution: "Perintah deploy standar satu klik adalah sebagai berikut:",
    fixCommand: "cd relay-worker && npx wrangler login && npx wrangler deploy",
  };
}

function makeQrSvg(text: string): string {
  try {
    const qr = qrcode(0, "M");
    qr.addData(text);
    qr.make();
    return qr.createSvgTag({ scalable: true, margin: 2 });
  } catch {
    return `<div class="hint-text">Gagal membuat kode QR</div>`;
  }
}

let modal: ModalState = null;
let modalNeedsAnim = false;
const DISMISSED_UPDATE_KEY = "muse_dismissed_update_ver_v1";
let autoPromptedUpdateVer: string | null = null;

function getDismissedUpdateVersion(): string {
  try {
    return localStorage.getItem(DISMISSED_UPDATE_KEY) || "";
  } catch {
    return "";
  }
}

function rememberDismissedUpdateVersion(ver?: string | null): void {
  if (!ver) return;
  try {
    localStorage.setItem(DISMISSED_UPDATE_KEY, ver);
  } catch {
    // ignore
  }
}

function maybeAutoPromptUpdate(snap: ManagerSnapshot | null): void {
  const upd = snap?.updateState;
  if (!upd?.hasUpdate || !upd.latestVersion || upd.status !== "available") return;
  if (modal !== null) return;
  const ver = upd.latestVersion;
  if (autoPromptedUpdateVer === ver || getDismissedUpdateVersion() === ver) return;
  autoPromptedUpdateVer = ver;
  void openModal({ kind: "update" });
}

// Modal konfirmasi CLI digerakkan snapshot native (pendingCliConfirmations).
// Tidak merebut modal lain yang sedang dibuka pengguna; antrean muncul
// setelah modal itu ditutup (lihat closeCurrentModal) atau pada snapshot
// berikutnya. Timeout native 5 menit = tolak, jadi menunggu itu fail-closed.
function syncCliConfirmationModal(snap: ManagerSnapshot | null): void {
  const pending = snap?.pendingCliConfirmations ?? [];
  if (modal?.kind === "cli_confirm") {
    if (pending.some((p) => p.id === (modal as { confirmationId: string }).confirmationId)) return;
    if (pending.length > 0) {
      modal = { kind: "cli_confirm", confirmationId: pending[0].id };
      render();
    } else {
      void openModal(null);
    }
    return;
  }
  if (modal === null && pending.length > 0) {
    void openModal({ kind: "cli_confirm", confirmationId: pending[0].id });
  }
}

function esc(s: unknown): string {
  return String(s ?? "")
   .replace(/&/g, "&amp;")
   .replace(/</g, "&lt;")
   .replace(/>/g, "&gt;")
   .replace(/"/g, "&quot;")
   .replace(/'/g, "&#39;");
}

function showToast(text: string, isError = false): void {
  localToast = { text, isError };
  if (toastTimer) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    localToast = null;
    render();
  }, 4500);
  render();
}

function applyTheme(): void {
  if (snapshot?.platform) {
    document.documentElement.dataset.platform = snapshot.platform;
  }
  const mode = snapshot?.settings.theme ?? "system";
  const prefersDark = window.matchMedia?.("(prefers-color-scheme: dark)").matches;
  const resolved = mode === "system" ? (prefersDark ? "dark" : "light") : mode;
  document.documentElement.dataset.theme = resolved;
}

async function openModal(next: ModalState): Promise<void> {
  modalNeedsAnim = Boolean(next) && (!modal || modal.kind !== next?.kind);
  modal = next;
  await api.setModalOpen(Boolean(next));
  render();
}

async function toggleSidebar(): Promise<void> {
  sidebarCollapsed = !sidebarCollapsed;
  await api.setSidebarCollapsed(sidebarCollapsed);
  render();
}

async function runAction<T>(fn: () => Promise<T>, successMsg?: string): Promise<T | null> {
  try {
    const res = await fn();
    if (successMsg) showToast(successMsg, false);
    return res;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    showToast(msg.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, ""), true);
    return null;
  }
}

function memberId(k: MemberKey): string {
  return `${k.kind}:${k.id}`;
}

function resolveMemberName(k: MemberKey): string {
  if (!snapshot) return k.id;
  if (k.kind === "muse") {
    return snapshot.accounts.find((a) => a.id === k.id)?.alias || "Akun Muse terhapus";
  }
  return snapshot.externalAgents.find((e) => e.id === k.id)?.name || "Agent Eksternal";
}

function getActiveGroup(): GroupChatRecord | null {
  if (!snapshot || !snapshot.activeGroupId) return null;
  return snapshot.groupChats.find((g) => g.id === snapshot!.activeGroupId) || null;
}

function getActiveAccount(): MuseAccountRecord | null {
  if (!snapshot || !snapshot.activeAccountId) return null;
  return snapshot.accounts.find((a) => a.id === snapshot!.activeAccountId) || null;
}

function formatBytes(bytes?: number | null): string {
  if (!bytes || bytes <= 0) return "";
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDownloadSize(bytes?: number | null): string {
  const n = Number(bytes || 0);
  if (!Number.isFinite(n) || n <= 0) return "0 KB";
  if (n >= 1024 * 1024 * 1024) return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(n / 1024))} KB`;
}

function summarizeDownloads(items: DownloadItemRecord[] | undefined) {
  const list = items || [];
  const active = list.filter((d) => d.status === "downloading");
  const done = list.filter((d) => d.status === "done");
  const received = active.reduce((acc, d) => acc + Math.max(0, d.receivedBytes || 0), 0);
  const total = active.reduce((acc, d) => acc + Math.max(0, d.totalBytes || 0), 0);
  const hasKnownTotal = active.length > 0 && active.every((d) => (d.totalBytes || 0) > 0) && total > 0;
  const pct = hasKnownTotal ? Math.max(2, Math.min(100, (received / total) * 100)) : 0;
  const metaText = hasKnownTotal
    ? `${formatDownloadSize(received)} / ${formatDownloadSize(total)}`
    : received > 0
      ? `${formatDownloadSize(received)}`
      : "Menyiapkan…";
  return { list, active, done, received, total, hasKnownTotal, pct, metaText };
}

function renderSidebarDownloadPill(): string {
  const summary = summarizeDownloads(snapshot?.downloads);
  if (summary.active.length > 0) {
    const label = `${summary.active.length} file`;
    return `
      <button class="dl-pill" id="btn-open-downloads-modal" title="Lihat progres unduhan dan file">
        <span class="dl-pill-count">${esc(label)}</span>
        <span class="dl-pill-meta" data-dl-pill-meta="1">${esc(summary.metaText)}</span>
        <span class="dl-pill-chev" aria-hidden="true">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>
        </span>
        <span class="dl-pill-track">
          <span class="dl-pill-fill ${summary.hasKnownTotal ? "" : "indeterminate"}" data-dl-pill-bar="1" style="width:${summary.hasKnownTotal ? summary.pct.toFixed(1) : "38"}%"></span>
        </span>
      </button>
    `;
  }
  if (summary.done.length > 0) {
    const latest = summary.done[0];
    return `
      <button class="dl-pill done" id="btn-open-downloads-modal" title="Lihat file yang baru diunduh">
        <span class="dl-pill-dot"></span>
        <span class="dl-pill-count">${summary.done.length} tersimpan</span>
        <span class="dl-pill-meta">${esc(latest.filename)}</span>
        <span class="dl-pill-chev" aria-hidden="true">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>
        </span>
        <span class="dl-pill-track">
          <span class="dl-pill-fill done" style="width:100%"></span>
        </span>
      </button>
    `;
  }
  return "";
}

function sectionHasSidebar(sec: AppSection): boolean {
  return sec === "accounts" || sec === "groups" || sec === "skills_plugins";
}

// ------------------------------------------------------------------ Unified Top Bar

function renderTopBar(): string {
  if (!snapshot) return "";
  if (miniMode) {
    const chips = snapshot.accounts
     .map((acc) => {
        const active = acc.id === snapshot?.activeAccountId;
        const avHtml = acc.avatarUrl
          ? `<img src="${esc(acc.avatarUrl)}" alt="" />`
          : esc((acc.alias || "M").slice(0, 1).toUpperCase());
        return `
          <button class="mini-acc-chip ${active ? "active" : ""}" data-mini-select-acc="${esc(acc.id)}" data-no-drag="1" title="${esc(acc.alias)}">
            <span class="mini-acc-av" style="${acc.avatarUrl ? "" : `background:${avatarGradientFor(acc.id)}`}">${avHtml}</span>
            <span>${esc(acc.alias.slice(0, 10))}</span>
          </button>
        `;
      })
     .join("");
    return `
      <header class="topbar mini-topbar" data-window-drag="1">
        <div class="topbar-left" style="gap:6px;flex:1;min-width:0">
          <div class="mini-acc-rail" data-no-drag="1">${chips}</div>
        </div>
        <div class="topbar-right" style="gap:4px">
          <button class="top-icon-btn" id="btn-toggle-mini-mode" data-no-drag="1" title="${t("miniExpand", languagePref)} (${modKeyLabel()}M)">${ICO.layout}</button>
        </div>
      </header>
    `;
  }
  const sec = snapshot.activeSection;
  const isDark = document.documentElement.dataset.theme === "dark";
  const hasSidebar = sectionHasSidebar(sec);
  const upd = snapshot.updateState;

  let updateBtnHtml = "";
  if (upd?.status === "downloading" || upd?.status === "installing") {
    const pct = Math.round((upd.progress || 0) * 100);
    updateBtnHtml = `<button class="update-pill" id="btn-open-update-modal" data-no-drag="1">${ICO.download} ${t("updating", languagePref)} ${pct}%</button>`;
  } else if (upd?.hasUpdate && upd.latestVersion) {
    updateBtnHtml = `<button class="update-pill pulse" id="btn-open-update-modal" data-no-drag="1" title="${bi("Versi baru tersedia, klik untuk melihat dan memperbarui otomatis", "New version available")}">${ICO.sparkles} ${t("updatePrefix", languagePref)} v${esc(upd.latestVersion)}</button>`;
  }

  let primaryCta = `<button class="btn sm primary" id="btn-top-primary-cta" data-no-drag="1">${ICO.plus} ${t("addAccount", languagePref)}</button>`;
  if (sec === "groups") {
    primaryCta = `<button class="btn sm primary" id="btn-top-primary-cta" data-no-drag="1">${ICO.plus} ${t("newGroup", languagePref)}</button>`;
  } else if (sec === "skills_plugins") {
    primaryCta =
      skillsTab === "skills"
        ? `<button class="btn sm primary" id="btn-top-primary-cta" data-no-drag="1">${ICO.plus} ${t("newSkill", languagePref)}</button>`
        : skillsTab === "plugins"
          ? `<button class="btn sm primary" id="btn-top-primary-cta" data-no-drag="1">${ICO.plus} ${t("installPlugin", languagePref)}</button>`
          : `<button class="btn sm primary" id="btn-top-primary-cta" data-no-drag="1">${ICO.refresh} ${bi("Audit Akun Saat Ini", "Audit Active Account")}</button>`;
  } else if (sec === "sync" || sec === "settings") {
    primaryCta = `<button class="btn sm" id="btn-back-workspace" data-no-drag="1">${t("backWorkspace", languagePref)}</button>`;
  }

  const pendingAuthIds = new Set(
    (snapshot.accountBotStates || []).filter((b) => b.status === "needs_auth").map((b) => b.accountId)
  );
  const pendingAuthCount = snapshot.accounts.filter((a) => pendingAuthIds.has(a.id)).length;

  return `
    <header class="topbar" data-window-drag="1">
      <div class="topbar-left">
        ${
          hasSidebar
            ? `<button class="top-icon-btn ${sidebarCollapsed ? "" : "active"} ${sidebarCollapsed && pendingAuthCount > 0 ? "has-alert-dot" : ""}" id="btn-toggle-sidebar" data-no-drag="1" title="${pendingAuthCount > 0 ? `${pendingAuthCount} akun menunggu konfirmasi, buka sidebar untuk melihat` : `Buka / tutup sidebar (${modKeyLabel()}\\)`}">${ICO.sidebar}</button>`
            : ""
        }
        <div class="brand-pill">
          <div class="brand-mark">${BRAND_LOGO_SVG}</div>
          <span class="brand-name">Muse Hub</span>
        </div>
      </div>

      <nav class="topbar-nav" data-no-drag="1">
        <button class="nav-pill ${sec === "accounts" ? "active" : ""}" data-nav="accounts">
          ${ICO.layers}
          <span>${t("navAccounts", languagePref)}</span>
          ${
            pendingAuthCount > 0
              ? `<span class="nav-alert-pill" title="${bi(`${pendingAuthCount} akun menunggu konfirmasi/persetujuan`, `${pendingAuthCount} account(s) awaiting approval`)}">${t("pendingApprovalCount", languagePref)} ${pendingAuthCount}</span>`
              : snapshot.accounts.length > 0
                ? `<span class="nav-count">${snapshot.accounts.length}</span>`
                : ""
          }
        </button>
        <button class="nav-pill ${sec === "groups" ? "active" : ""}" data-nav="groups">
          ${ICO.groups}
          <span>${t("navGroups", languagePref)}</span>
          ${snapshot.groupChats.length > 0 ? `<span class="nav-count">${snapshot.groupChats.length}</span>` : ""}
        </button>
        <button class="nav-pill ${sec === "skills_plugins" ? "active" : ""}" data-nav="skills_plugins">
          ${ICO.puzzle}
          <span>${t("navSkills", languagePref)}</span>
        </button>
      </nav>

      <div class="topbar-right">
        ${updateBtnHtml}
        <button class="top-icon-btn" id="btn-open-tasks-modal" data-no-drag="1" title="${t("tasksTitle", languagePref)}">${ICO.calendar}</button>
        <button class="top-icon-btn" id="btn-toggle-mini-mode" data-no-drag="1" title="${t("miniModeTitle", languagePref)}">${ICO.miniWin}</button>
        ${privacyPin ? `<button class="top-icon-btn" id="btn-lock-now" data-no-drag="1" title="${t("settingsPinLockNow", languagePref)}">${ICO.lock}</button>` : ""}
        <button class="top-icon-btn ${snapshot.relayState?.running ? "has-online-dot" : ""}" id="btn-open-relay-modal" data-no-drag="1" title="${snapshot.relayState?.running ? bi("Relay ponsel berjalan · klik untuk melihat pairing QR", "Mobile Relay running") : bi("Relay Ponsel (Muse Relay) · pindai QR untuk menghubungkan beberapa akun Muse", "Mobile Relay Pairing")}">${ICO.phone}</button>
        <button class="top-icon-btn ${sec === "sync" ? "active" : ""}" data-nav="sync" data-no-drag="1" title="Backup terenkripsi & sinkronisasi WebDAV">${ICO.sync}</button>
        <button class="top-icon-btn ${sec === "settings" ? "active" : ""}" data-nav="settings" data-no-drag="1" title="Preferensi & periksa pembaruan">${ICO.settings}</button>
        <button class="top-icon-btn" id="btn-toggle-theme" data-no-drag="1" title="Alihkan tema terang/gelap">${isDark ? ICO.sun : ICO.moon}</button>
        <div class="top-divider"></div>
        ${primaryCta}
      </div>
    </header>
  `;
}

// ------------------------------------------------------------------ Sidebar

let draggedAccountId: string | null = null;

function renderAccountCard(acc: MuseAccountRecord, idx: number): string {
  if (!snapshot) return "";
  const isActive = snapshot.activeAccountId === acc.id;
  const isWarm = snapshot.warmAccountIds.includes(acc.id);
  const isSyncing = (snapshot.syncingAccountIds || []).includes(acc.id);
  const pageErr = snapshot.accountErrors.find((e) => e.accountId === acc.id);
  const botState = (snapshot.accountBotStates || []).find((b) => b.accountId === acc.id)?.status || "idle";
  const statusCls = pageErr
    ? "err"
    : acc.authState === "logged_out"
      ? "err"
      : botState === "needs_auth"
        ? "warn pulse"
        : botState === "working"
          ? "working pulse"
          : acc.authState === "authenticated"
            ? "ok"
            : "warn";
  const expiry = formatRemainingExpiry(acc.cookieExpiresAtMs, acc.cookieSessionOnly);
  const initial = (acc.alias || "M").slice(0, 1).toUpperCase();
  const grad = avatarGradientFor(acc.id || acc.alias);

  let quotaHtml = "";
  if (acc.quotaDetail) {
    const d = acc.quotaDetail;
    const pct = d.planUsedPercent ?? 0;
    const fillCls = pct >= 95 ? "danger" : pct >= 80 ? "warn" : "";
    const extraPct = typeof d.extraUsedPercent === "number" ? d.extraUsedPercent : null;
    const extraFillCls = extraPct !== null ? (extraPct >= 95 ? "danger" : extraPct >= 80 ? "warn" : "") : "";
    quotaHtml = `
      <div class="quota-box">
        <div class="quota-row">
          <span>${esc(d.planLabel)}</span>
          <strong>${esc(d.planValue)}</strong>
        </div>
        ${
          typeof d.planUsedPercent === "number"
            ? `<div class="quota-bar"><div class="quota-fill ${fillCls}" style="width:${pct}%"></div></div>`
            : ""
        }
        ${d.planSubtext ? `<div class="quota-row"><span style="color:var(--text-muted)">${esc(d.planSubtext)}</span></div>` : ""}
        ${
          d.extraLabel
            ? `<div class="quota-row" style="margin-top:2px;padding-top:4px;border-top:1px dashed var(--border)">
                <span>${esc(d.extraLabel)}</span>
                <strong>${esc(d.extraValue || "")}</strong>
              </div>
              ${extraPct !== null ? `<div class="quota-bar"><div class="quota-fill ${extraFillCls}" style="width:${extraPct}%"></div></div>` : ""}`
            : ""
        }
      </div>
    `;
  } else if (acc.quotaText && acc.quotaText !== "Menyinkronkan kuota…") {
    quotaHtml = `<div class="quota-box"><div class="quota-row"><span>Kuota</span><strong>${esc(acc.quotaText)}</strong></div></div>`;
  } else if (isSyncing && acc.authState !== "logged_out") {
    quotaHtml = `<div class="quota-box"><div class="quota-row"><span style="color:var(--text-muted)">Menyinkronkan kuota dan status…</span></div><div class="quota-bar"><div class="quota-fill syncing" style="width:45%"></div></div></div>`;
  }

  // Only the currently active account is expanded; prewarmed background accounts stay cleanly collapsed
  const isExpanded = isActive;
  const subText =
    acc.email ||
    acc.note ||
    (acc.authState === "authenticated"
      ? isSyncing
        ? "Sudah login · menyinkronkan email dan kuota…"
        : "Sudah login (klik ikon email untuk mengenali)"
      : "Belum login");

  if (!isExpanded) {
    let compactBarPct: number | null = null;
    let compactBarCls = "";
    let compactQuotaLabel = "";
    if (acc.authState === "logged_out") {
      compactQuotaLabel = "Belum login";
    } else if (pageErr) {
      compactQuotaLabel = "Status bermasalah";
    } else if (acc.quotaDetail) {
      const d = acc.quotaDetail;
      const pPct = typeof d.planUsedPercent === "number" ? d.planUsedPercent : null;
      const ePct = typeof d.extraUsedPercent === "number" ? d.extraUsedPercent : null;
      if (pPct !== null && pPct >= 100 && ePct !== null) {
        compactBarPct = ePct;
        compactBarCls = ePct >= 95 ? "danger" : ePct >= 80 ? "warn" : "";
        compactQuotaLabel = `Dasar penuh · ekstra ${ePct}%`;
      } else if (pPct !== null) {
        compactBarPct = pPct;
        compactBarCls = pPct >= 95 ? "danger" : pPct >= 80 ? "warn" : "";
        compactQuotaLabel = `${d.planLabel} ${pPct}%`;
      } else {
        compactQuotaLabel = d.planValue || d.planLabel;
      }
    } else if (isSyncing) {
      compactQuotaLabel = "Menyinkronkan kuota…";
    } else if (acc.quotaText && acc.quotaText !== "Menyinkronkan kuota…") {
      compactQuotaLabel = acc.quotaText;
    } else {
      compactQuotaLabel = acc.email || "Klik untuk beralih";
    }

    const compactExpiry =
      acc.authState !== "logged_out"
        ? expiry.text.replace(/^(?:Sisa|剩余)\s*/, "")
        : "Belum login";

    const needsAuth = botState === "needs_auth";
    const compactTitle = `${acc.email || acc.alias}${needsAuth ? " · menunggu konfirmasi / persetujuan, klik untuk membuka" : isWarm ? " · sudah disiapkan di latar, klik untuk ganti instan" : ""}`;
    const warmPill =
      needsAuth
        ? `<span class="compact-warm-pill warn pulse-badge">Menunggu</span>`
        : botState === "working"
          ? `<span class="compact-warm-pill working">Bekerja</span>`
          : isWarm
            ? `<span class="compact-warm-pill" title="Sudah disiapkan di latar, klik untuk ganti instan">Instan</span>`
            : "";
    const pinBadge = acc.pinned ? `<span class="acc-pin-badge" title="Disematkan">${ICO.pin}</span>` : "";
    const unread = Math.max(0, Math.floor(acc.unreadCount || 0));
    const unreadBadge = unread > 0 && !isActive
      ? `<span class="acc-unread-badge" title="${unread} balasan selesai belum dilihat">${unread > 99 ? "99+" : unread}</span>`
      : "";
    const muteBtn = `<button class="icon-op ${acc.notificationsMuted ? "active" : ""}" data-mute-account="${esc(acc.id)}" title="${acc.notificationsMuted ? bi("Nyalakan notifikasi akun ini", "Unmute this account") : bi("Bisukan notifikasi akun ini", "Mute this account")}">${acc.notificationsMuted ? ICO.bellOff : ICO.bell}</button>`;
    const tagPills =
      acc.tags && acc.tags.length > 0
        ? `<div class="acc-tag-row compact">${acc.tags.slice(0, 3).map((t) => `<span class="acc-tag-pill">${esc(t)}</span>`).join("")}</div>`
        : "";

    return `
      <div class="acc-card compact ${isWarm ? "warm-ready" : ""} ${acc.pinned ? "pinned" : ""} ${needsAuth ? "needs-auth" : ""}" data-select-account="${esc(acc.id)}" draggable="true" title="${esc(compactTitle)}">
        <div class="acc-head">
          <div class="acc-avatar-wrap">
            <div class="acc-avatar compact ${acc.avatarUrl ? "has-photo" : ""}" style="${acc.avatarUrl ? "" : `background:${grad}`}">
              ${acc.avatarUrl ? `<img src="${esc(acc.avatarUrl)}" alt="" draggable="false" />` : esc(initial)}
            </div>
            <span class="acc-status-ring ${statusCls}"></span>
          </div>
          <div class="acc-main">
            <div class="acc-name-row">
              ${pinBadge}
              <span class="acc-name">${esc(acc.alias)}</span>
              ${unreadBadge}
              ${warmPill}
              <span class="compact-expiry ${expiry.tone}">${esc(compactExpiry)}</span>
              ${idx < 9 ? `<span class="kbd">${modKeyLabel()}${idx + 1}</span>` : ""}
            </div>
            ${
              needsAuth
                ? `<div class="compact-auth-hint">Menunggu konfirmasi / persetujuan · klik untuk menangani</div>`
                : `<div class="compact-quota-row">
                    ${
                      isSyncing && compactBarPct === null
                        ? `<div class="quota-bar compact"><div class="quota-fill syncing" style="width:45%"></div></div>`
                        : compactBarPct !== null
                          ? `<div class="quota-bar compact"><div class="quota-fill ${compactBarCls}" style="width:${compactBarPct}%"></div></div>`
                          : ""
                    }
                    <span class="compact-quota-text ${pageErr || acc.authState === "logged_out" ? "danger" : ""}">${esc(compactQuotaLabel)}</span>
                  </div>`
            }
            ${tagPills}
          </div>
          <div class="compact-hover-ops" data-stop-prop="1">
            <button class="icon-op ${acc.pinned ? "active" : ""}" data-pin-account="${esc(acc.id)}" title="${acc.pinned ? "Lepas sematan" : "Sematkan akun"}">${ICO.pin}</button>
            ${muteBtn}
            <button class="icon-op" data-edit-account="${esc(acc.id)}" title="Konfigurasi akun">${ICO.sliders}</button>
            <button class="icon-op danger" data-delete-account="${esc(acc.id)}" title="Hapus akun">${ICO.trash}</button>
          </div>
        </div>
      </div>
    `;
  }

  return `
    <div class="acc-card ${isActive ? "active" : ""} ${acc.pinned ? "pinned" : ""} ${botState === "needs_auth" ? "needs-auth" : ""}" data-select-account="${esc(acc.id)}" draggable="true">
      <div class="acc-head">
        <div class="acc-avatar-wrap">
          <div class="acc-avatar ${acc.avatarUrl ? "has-photo" : ""}" style="${acc.avatarUrl ? "" : `background:${grad}`}">
            ${acc.avatarUrl ? `<img src="${esc(acc.avatarUrl)}" alt="" draggable="false" />` : esc(initial)}
          </div>
          <span class="acc-status-ring ${statusCls}" title="${esc(pageErr?.message || (botState === "working" ? "Bot Muse sedang bekerja" : botState === "needs_auth" ? "Menunggu konfirmasi otorisasi" : acc.authState))}"></span>
        </div>
        <div class="acc-main">
          <div class="acc-name-row">
            ${acc.pinned ? `<span class="acc-pin-badge" title="Disematkan">${ICO.pin}</span>` : ""}
            <span class="acc-name">${esc(acc.alias)}</span>
            ${idx < 9 ? `<span class="kbd">${modKeyLabel()}${idx + 1}</span>` : ""}
          </div>
          <div class="acc-sub">${esc(subText)}</div>
        </div>
      </div>

      ${pageErr ? `<div class="msg-err">${esc(pageErr.message)}</div>` : ""}
      ${quotaHtml}

      <div class="acc-meta-row">
        ${acc.authState !== "logged_out" ? `<span class="badge ${expiry.tone}">${esc(expiry.text)}</span>` : `<span class="badge danger">Belum login</span>`}
        ${acc.proxyUrl ? `<span class="badge muted" title="${esc(acc.proxyUrl)}">Proxy khusus</span>` : ""}
        ${botState === "working" ? `<span class="badge">${bi("Sedang menjawab", "Replying")}</span>` : botState === "needs_auth" ? `<span class="badge warn">${bi("Menunggu otorisasi", "Waiting for approval")}</span>` : acc.authState === "logged_out" ? `<span class="badge danger">${bi("Perlu login", "Needs sign-in")}</span>` : isWarm ? `<span class="badge ok">Online</span>` : `<span class="badge muted">${bi("Diam", "Idle")}</span>`}
        ${acc.notificationsMuted ? `<span class="badge muted">${bi("Notifikasi dibisukan", "Notifications muted")}</span>` : ""}
        ${isSyncing ? `<span class="badge muted">Menyinkronkan</span>` : ""}
        ${(acc.tags || []).map((t) => `<span class="acc-tag-pill">${esc(t)}</span>`).join("")}
      </div>

      <div class="acc-ops" data-stop-prop="1">
        <button class="btn xs ghost" data-edit-account="${esc(acc.id)}" title="Pengaturan akun / tag / proxy">${ICO.sliders} Konfigurasi</button>
        <div class="spacer"></div>
        <button class="icon-op ${acc.pinned ? "active" : ""}" data-pin-account="${esc(acc.id)}" title="${acc.pinned ? "Lepas sematan" : "Sematkan akun"}">${ICO.pin}</button>
        <button class="icon-op ${acc.notificationsMuted ? "active" : ""}" data-mute-account="${esc(acc.id)}" title="${acc.notificationsMuted ? bi("Nyalakan notifikasi akun ini", "Unmute this account") : bi("Bisukan notifikasi akun ini", "Mute this account")}">${acc.notificationsMuted ? ICO.bellOff : ICO.bell}</button>
        <button class="icon-op" data-copy-cookie="${esc(acc.id)}" title="Salin Cookie (Netscape)">${ICO.cookie}</button>
        <button class="icon-op" data-meta-center="${esc(acc.id)}" title="Buka Pusat Akun Meta untuk mengenali email">${ICO.mail}</button>
        <button class="icon-op" data-clear-account="${esc(acc.id)}" title="Bersihkan kontainer dan login ulang">${ICO.logout}</button>
        <button class="icon-op danger" data-delete-account="${esc(acc.id)}" title="Hapus akun">${ICO.trash}</button>
      </div>
    </div>
  `;
}

const GITHUB_REPO_URL = "https://github.com/henset11/muse-hub";
const GITHUB_ISSUE_URL = "https://github.com/henset11/muse-hub/issues/new";

// Banner mode terkunci store v4: berkas store tidak bisa didekripsi/dibaca,
// persist diblokir native, berkas asli tidak ditimpa. Pemulihan: impor
// backup .musebackup (passphrase di banner ini), tarik WebDAV dari halaman
// Sinkronisasi, atau reset eksplisit dengan konfirmasi.
function renderStoreLockedBanner(): string {
  const msg = snapshot?.storeLockedMessage;
  if (!msg) return "";
  return `
    <div class="store-locked-banner" role="alert">
      <div class="store-locked-text">
        <strong>${esc(bi("Store terkunci — perubahan tidak disimpan", "Store locked — changes are not saved"))}</strong>
        <span>${esc(msg)}</span>
        <span>${esc(bi("Impor backup .musebackup di sini, atau tarik dari WebDAV di halaman Sinkronisasi. Reset menghapus store lama yang tidak bisa dibuka.", "Import a .musebackup here, or pull from WebDAV on the Sync page. Reset deletes the unreadable old store."))}</span>
      </div>
      <div class="store-locked-actions">
        <input id="store-locked-passphrase" class="input" type="password" placeholder="${esc(bi("Passphrase backup…", "Backup passphrase…"))}" value="${esc(syncPassphrase)}" />
        <button class="btn sm primary" id="btn-store-locked-import">${esc(bi("Impor Backup & Pulihkan", "Import Backup & Recover"))}</button>
        <button class="btn sm danger" id="btn-store-locked-reset">${esc(bi("Reset Store…", "Reset Store…"))}</button>
      </div>
    </div>
  `;
}

function renderSidebarCommunityBanner(): string {
  return `
    <div class="gh-dock">
      <button class="gh-dock-btn star" data-open-url="${GITHUB_REPO_URL}" title="Jika suka, beri Star di GitHub">
        <span class="gh-dock-ico">${ICO.github}</span>
        <span>Star</span>
      </button>
      <span class="gh-dock-sep"></span>
      <button class="gh-dock-btn issue" data-open-url="${GITHUB_ISSUE_URL}" title="Butuh fitur lain? Buat Issue">
        <span class="gh-dock-ico">${ICO.messageCircle}</span>
        <span>Buat Issue</span>
      </button>
    </div>
  `;
}

function isWinPlatform(): boolean {
  if (snapshot?.platform) return snapshot.platform === "win32";
  const nav = typeof navigator !== "undefined" ? navigator : undefined;
  return /Win/i.test(nav?.platform || nav?.userAgent || "");
}

function modKeyLabel(): string {
  return isWinPlatform() ? "Ctrl+" : "⌘";
}

function revealInFolderLabel(): string {
  return isWinPlatform() ? "Tampilkan di File Explorer" : "Tampilkan di Finder";
}

function workspaceSectionLabel(section: AppSection): string {
  switch (section) {
    case "groups":
      return t("navGroups", languagePref);
    case "skills_plugins":
      return t("navSkills", languagePref);
    case "sync":
      return t("wsSectionSync", languagePref);
    case "settings":
      return t("wsSectionSettings", languagePref);
    default:
      return t("navAccounts", languagePref);
  }
}

/** Skill global yang dikelola preset workspace (scope grup tidak disentuh). */
function globalSkills() {
  return (snapshot?.skills || []).filter((sk) => sk.scope !== "group_chat");
}

function activeWorkspace(): WorkspaceRecord | null {
  if (!snapshot?.activeWorkspaceId) return null;
  return (snapshot.workspaces || []).find((w) => w.id === snapshot!.activeWorkspaceId) || null;
}

/** Aktivasi workspace dari klik/shortcut, dengan pemberitahuan referensi hilang. */
function activateWorkspaceById(ws: WorkspaceRecord): void {
  if (!snapshot) return;
  // Pratinjau rencana aktivasi untuk pemberitahuan referensi hilang;
  // native menerapkan aturan yang sama dan jadi sumber kebenaran.
  const plan = planWorkspaceActivation(
    ws,
    snapshot.accounts.map((a) => a.id),
    snapshot.groupChats.map((g) => g.id),
    globalSkills().map((sk) => sk.id)
  );
  void runAction(async () => {
    await api.activateWorkspace(ws.id);
    if (plan.missingAccount) showToast(t("wsMissingAccount", languagePref), true);
    else if (plan.missingGroup) showToast(t("wsMissingGroup", languagePref), true);
    else if (plan.missingSkillIds.length > 0) showToast(t("wsMissingSkill", languagePref), true);
  });
}

/**
 * Panel Mode Proyek / Workspace di atas daftar akun/grup (sidebar).
 * Tombol pintas proyek: aktivasi berpindah akun/grup/halaman dan, bila
 * preset skill menyala, menyetel skill global. Tidak menjalankan
 * CLI/prompt/file apa pun; tautan/folder hanya dibuka lewat tombolnya.
 */
function renderWorkspacePanel(): string {
  if (!snapshot) return "";
  const workspaces = sortWorkspaces(snapshot.workspaces || []);
  const rows =
    workspaces.length === 0
      ? `<div class="hint-text ws-empty">${esc(t("wsEmpty", languagePref))}</div>`
      : workspaces
          .map((ws) => {
            const acc = ws.accountId
              ? snapshot!.accounts.find((a) => a.id === ws.accountId)
              : null;
            const grp = ws.groupId
              ? snapshot!.groupChats.find((g) => g.id === ws.groupId)
              : null;
            const skillCount = ws.applySkills
              ? (ws.skillIds || []).filter((id) => globalSkills().some((sk) => sk.id === id)).length
              : null;
            const quota =
              acc?.quotaText && acc.quotaText !== "Menyinkronkan kuota…"
                ? `${t("wsQuota", languagePref)} ${acc.quotaText}`
                : null;
            const parts = [
              acc ? acc.alias : ws.accountId ? t("wsMissingAccount", languagePref) : null,
              grp ? grp.name : ws.groupId ? t("wsMissingGroup", languagePref) : null,
              skillCount !== null ? `${skillCount} ${t("wsSkillUnit", languagePref)}` : null,
              quota,
            ].filter(Boolean) as string[];
            const active = snapshot!.activeWorkspaceId === ws.id;
            return `
              <div class="ws-item ${active ? "active" : ""}" data-activate-workspace="${esc(ws.id)}" title="${esc(t("wsActivate", languagePref))}: ${esc(ws.name)}">
                <span class="ws-item-icon">${esc(normalizeWorkspaceIcon(ws.icon))}</span>
                <div class="ws-item-main">
                  <div class="ws-item-name-row">
                    <span class="ws-item-name">${esc(ws.name)}</span>
                    ${active ? `<span class="badge">${esc(t("wsActive", languagePref))}</span>` : ""}
                  </div>
                  <div class="ws-item-sub">${esc(parts.join(" · ") || workspaceSectionLabel(ws.section))}</div>
                  ${ws.note ? `<div class="ws-item-note">${esc(ws.note)}</div>` : ""}
                </div>
                <div class="ws-item-ops" data-stop-prop="1">
                  ${ws.projectUrl ? `<button class="icon-op" data-ws-open-link="${esc(ws.id)}" title="${esc(t("wsOpenLink", languagePref))}">${ICO.link}</button>` : ""}
                  ${ws.folderPath ? `<button class="icon-op" data-ws-open-folder="${esc(ws.id)}" title="${esc(t("wsOpenFolder", languagePref))}">${ICO.folder}</button>` : ""}
                  <button class="icon-op" data-edit-workspace="${esc(ws.id)}" title="${esc(t("wsEdit", languagePref))}">${ICO.edit}</button>
                  <button class="icon-op danger" data-delete-workspace="${esc(ws.id)}" title="${esc(t("wsDelete", languagePref))}">${ICO.trash}</button>
                </div>
              </div>`;
          })
          .join("");
  return `
    <div class="ws-panel">
      <div class="ws-head">
        <span class="ws-title" title="${esc(t("wsHint", languagePref))}">${ICO.layers} ${esc(t("wsTitle", languagePref))}</span>
        <button class="btn xs" id="btn-ws-save-current" title="${esc(t("wsHint", languagePref))}">${ICO.plus} ${esc(t("wsSaveCurrent", languagePref))}</button>
        <button class="icon-op" id="btn-ws-new" title="${esc(t("wsNew", languagePref))}">${ICO.plus}</button>
      </div>
      <div class="hint-text ws-help">${esc(t("wsHelp", languagePref))}</div>
      ${rows}
    </div>
  `;
}

function renderSidebar(): string {
  if (!snapshot || !sectionHasSidebar(snapshot.activeSection)) return "";

  const showSnapshotNotice = snapshot.notice && snapshot.notice !== dismissedSnapshotNotice;
  const noticeHtml = localToast
    ? `<div class="notice-bar ${localToast.isError ? "error" : ""}">
        <span class="notice-bar-text">${esc(localToast.text)}</span>
        <button class="notice-bar-close" id="btn-dismiss-notice" title="Tutup pemberitahuan">${ICO.close}</button>
      </div>`
    : showSnapshotNotice
      ? `<div class="notice-bar">
          <span class="notice-bar-text">${esc(snapshot.notice!)}</span>
          <button class="notice-bar-close" id="btn-dismiss-notice" title="Tutup pemberitahuan">${ICO.close}</button>
        </div>`
      : "";

  const collapsedCls = sidebarCollapsed ? "collapsed" : "";

  if (snapshot.activeSection === "accounts") {
    const q = accountSearch.trim().toLowerCase();
    const allTags = Array.from(
      new Set(snapshot.accounts.flatMap((a) => a.tags || []).map((t) => t.trim()).filter(Boolean))
    );
    if (selectedAccountTag && !allTags.includes(selectedAccountTag)) {
      selectedAccountTag = "";
    }
    const filtered = snapshot.accounts
     .map((acc, idx) => ({ acc, idx }))
     .filter(({ acc }) => {
        if (selectedAccountTag && !(acc.tags || []).includes(selectedAccountTag)) return false;
        if (!q) return true;
        return (
          acc.alias.toLowerCase().includes(q) ||
          (acc.email || "").toLowerCase().includes(q) ||
          (acc.note || "").toLowerCase().includes(q) ||
          (acc.tags || []).some((t) => t.toLowerCase().includes(q))
        );
      })
     .sort((a, b) => a.idx - b.idx);
    const sortMode = snapshot.settings.accountSortMode === "activity" ? "activity" : "manual";
    const orderedFiltered = sortAccountsForList(filtered.map((f) => f.acc), sortMode).map((acc) => ({
      acc,
      idx: snapshot!.accounts.findIndex((a) => a.id === acc.id),
    }));

    const tagBarHtml =
      allTags.length > 0
        ? `<div class="tag-filter-row">
            <button class="tag-chip ${selectedAccountTag === "" ? "active" : ""}" data-filter-tag="">Semua</button>
            ${allTags.map((t) => `<button class="tag-chip ${selectedAccountTag === t ? "active" : ""}" data-filter-tag="${esc(t)}">${esc(t)}</button>`).join("")}
          </div>`
        : "";

    const cards =
      snapshot.accounts.length === 0
        ? `<div class="hint-text" style="padding:18px 8px;text-align:center">Belum ada akun Muse.<br/>Klik “Tambah Akun” di kanan atas untuk memulai.</div>`
        : filtered.length === 0
          ? `<div class="hint-text" style="padding:16px 8px;text-align:center">Tidak ada akun yang cocok.</div>`
          : orderedFiltered.map(({ acc, idx }) => renderAccountCard(acc, idx)).join("");

    const bgPendingAuth = snapshot.accounts.filter(
      (a) =>
        a.id !== snapshot!.activeAccountId &&
        (snapshot!.accountBotStates || []).some((b) => b.accountId === a.id && b.status === "needs_auth")
    );
    const pendingAuthBanner =
      bgPendingAuth.length > 0
        ? `<button class="auth-alert-banner" data-select-account="${esc(bgPendingAuth[0].id)}" title="Klik untuk langsung beralih ke akun itu dan menangani konfirmasi">
            <span class="auth-alert-dot"></span>
            <span class="auth-alert-text">${
              bgPendingAuth.length === 1
                ? `“${esc(bgPendingAuth[0].alias)}”menunggu konfirmasi / persetujuan`
                : `${bgPendingAuth.length} akun menunggu konfirmasi: ${bgPendingAuth.slice(0, 2).map((a) => esc(a.alias)).join(", ")}`
            }</span>
            <span class="auth-alert-go">Buka →</span>
          </button>`
        : "";

    return `
      <aside class="sidebar ${collapsedCls}">
        <div class="sidebar-top">
          <div class="search-box">
            <span class="search-box-ico">${ICO.search}</span>
            <input class="search-input" id="account-search-input" placeholder="Filter akun / email / tag…" value="${esc(accountSearch)}" />
          </div>
          <button class="icon-op" id="btn-refresh-all" title="Segarkan kuota semua akun">${ICO.refresh}</button>
        </div>
        <div class="account-sort-row">
          <label for="account-sort-mode">${bi("Urutan akun", "Account order")}</label>
          <select id="account-sort-mode" class="select">
            <option value="manual" ${sortMode === "manual" ? "selected" : ""}>${bi("Manual", "Manual")}</option>
            <option value="activity" ${sortMode === "activity" ? "selected" : ""}>${bi("Aktivitas terbaru", "Recent activity")}</option>
          </select>
        </div>
        ${tagBarHtml}
        ${pendingAuthBanner}
        ${noticeHtml}
        ${renderWorkspacePanel()}
        <div class="sidebar-body">${cards}</div>
        ${renderSidebarDownloadPill()}
        ${renderSidebarCommunityBanner()}
        <div class="sidebar-foot">
          <span>${snapshot.accounts.length} akun · ${snapshot.warmAccountIds.length} sudah disiapkan</span>
          <span class="kbd">${modKeyLabel()}1-9 ganti akun</span>
        </div>
      </aside>
    `;
  }

  if (snapshot.activeSection === "groups") {
    const groupCards =
      snapshot.groupChats.length === 0
        ? `<div class="hint-text" style="padding:18px 8px;text-align:center">Belum ada obrolan grup.<br/>Masukkan beberapa akun Muse atau Agent eksternal ke satu grup untuk berkolaborasi.</div>`
        : snapshot.groupChats
           .map((g) => {
              const active = snapshot!.activeGroupId === g.id;
              const modeLabel =
                g.workflowMode === "review"
                  ? "Alur Review"
                  : g.workflowMode === "a2a_relay"
                    ? "Estafet A2A"
                    : "Paralel";
              return `
                <div class="acc-card ${active ? "active" : ""}" data-select-group="${esc(g.id)}">
                  <div class="acc-name-row">
                    <span class="acc-name">${esc(g.name)}</span>
                    <span class="badge">${modeLabel}</span>
                    <span class="badge muted">${g.members.length} orang</span>
                  </div>
                  <div class="acc-sub">${g.messages.length} pesan · ${g.sharedSkills.filter((s) => s.enabled).length} Skill aktif</div>
                  <div class="acc-ops" data-stop-prop="1">
                    <button class="btn xs ghost" data-edit-group="${esc(g.id)}">${ICO.edit} Anggota</button>
                    <div class="spacer"></div>
                    <button class="icon-op danger" data-delete-group="${esc(g.id)}" title="Hapus obrolan grup">${ICO.trash}</button>
                  </div>
                </div>
              `;
            })
           .join("");

    return `
      <aside class="sidebar ${collapsedCls}">
        <div class="sidebar-section-head">
          <span class="sidebar-section-title">Daftar Obrolan Grup</span>
          <button class="btn xs" id="btn-manage-ext">${ICO.terminal} API/CLI (${snapshot.externalAgents.length})</button>
        </div>
        ${noticeHtml}
        ${renderWorkspacePanel()}
        <div class="sidebar-body">${groupCards}</div>
        ${renderSidebarDownloadPill()}
        <div class="sidebar-foot">
          <span>${snapshot.groupChats.length} obrolan grup · ${snapshot.externalAgents.length} anggota eksternal</span>
        </div>
      </aside>
    `;
  }

  // skills_plugins
  const enabledSkills = snapshot.skills.filter((s) => s.enabled).length;
  const enabledPlugins = snapshot.plugins.filter((p) => p.enabled).length;
  return `
    <aside class="sidebar ${collapsedCls}">
      <div class="sidebar-section-head">
        <span class="sidebar-section-title">${bi("Kategori Ekstensi", "Extensions")}</span>
      </div>
      ${noticeHtml}
      <div class="sidebar-body">
        <button class="sidebar-nav-item ${skillsTab === "skills" ? "active" : ""}" data-sp-tab="skills">
          <span class="sidebar-nav-left">${ICO.book}<span>${bi("Pustaka Skill", "Skills Library")}</span></span>
          <span class="badge muted">${enabledSkills}/${snapshot.skills.length}</span>
        </button>
        <button class="sidebar-nav-item ${skillsTab === "sync_hub" ? "active" : ""}" data-sp-tab="sync_hub">
          <span class="sidebar-nav-left">${ICO.sync}<span>${bi("Sinkronisasi Antar-Akun", "Skill & MCP Sync")}</span></span>
          <span class="badge muted">${sharedCapabilities.length}</span>
        </button>
        <button class="sidebar-nav-item ${skillsTab === "plugins" ? "active" : ""}" data-sp-tab="plugins">
          <span class="sidebar-nav-left">${ICO.puzzle}<span>${bi("Manajemen Plugin Muse", "Plugins")}</span></span>
          <span class="badge muted">${enabledPlugins}/${snapshot.plugins.length}</span>
        </button>
        <div class="divider-h"></div>
        <span class="sidebar-section-title" style="padding:2px 4px">${bi("Aksi Cepat", "Quick Actions")}</span>
        <button class="btn sm" id="btn-new-skill" style="justify-content:flex-start">${ICO.plus} ${bi("Skill Kustom Baru", "New Custom Skill")}</button>
        <button class="btn sm" id="btn-import-skill-md" style="justify-content:flex-start">${ICO.fileText} ${bi("Impor File SKILL.md", "Import SKILL.md")}</button>
        <button class="btn sm" id="btn-scan-skill-dir" style="justify-content:flex-start">${ICO.folder} ${bi("Pindai Folder Skills Lokal", "Scan Local Folder")}</button>
        <button class="btn sm" id="btn-install-plugin" style="justify-content:flex-start">${ICO.zap} ${bi("Pasang JSON Plugin Kustom", "Install Plugin JSON")}</button>
        <button class="btn sm" id="btn-import-plugin-file" style="justify-content:flex-start">${ICO.upload} ${bi("Impor Plugin dari File", "Import Plugin File")}</button>
        <div class="panel-card" style="margin-top:auto;padding:12px">
          <div class="panel-card-title" style="font-size:12px">${ICO.sparkles} ${bi("Tips", "Tips")}</div>
          <div class="hint-text">
            ${bi(
              "• Ketik <code>/slug</code> di kotak input Muse untuk memanggil pelengkapan cepat Skill.<br/>• “Sinkronisasi Antar-Akun” dapat mengaudit Skill/MCP akun saat ini dan menyinkronkannya ke akun lain dengan sekali klik.",
              "• Type <code>/slug</code> in Muse composer for quick Skill autocomplete.<br/>• Use Skill & MCP Sync to audit one account and batch-sync to others."
            )}
          </div>
        </div>
      </div>
    </aside>
  `;
}

// ------------------------------------------------------------------ Stages

function renderAccountsStage(): string {
  const acc = getActiveAccount();
  if (!acc || !snapshot) {
    return `
      <main class="stage dotted">
        <div class="atelier-empty">
          <div class="atelier-card">
            <div class="atelier-left">
              <div class="atelier-emblem">${BRAND_LOGO_SVG}</div>
              <div class="atelier-kicker">${isWinPlatform() ? "MUSE HUB · WINDOWS" : "MUSE HUB"}</div>
              <h2>Kelola banyak Muse<br/>secara paralel dalam satu desktop</h2>
              <p>Tinggalkan pindai QR berulang di browser dan Cookie yang tertukar antar-akun. Setiap akun Meta Muse mendapat kontainer terpisah, proxy khusus, dan deteksi kuota, plus obrolan grup multi-akun dan ekstensi SKILL.md.</p>
              <div class="atelier-actions">
                <button class="btn primary" id="btn-empty-add">${ICO.plus} Login atau Impor Akun Muse</button>
                <button class="btn" id="btn-empty-legacy">${ICO.upload} Migrasi Backup Ekstensi Lama</button>
              </div>
              <div class="hint-text" style="margin-top:4px;display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                <span>Versi saat ini v${esc(snapshot?.appVersion || "1.6.8")}</span>
                <span>·</span>
                <button class="btn xs ghost" id="btn-empty-check-update" style="padding:1px 6px">Periksa Pembaruan</button>
                <span>·</span>
                <button class="btn xs ghost" data-open-url="${GITHUB_REPO_URL}" title="Jika suka, beri Star di GitHub" style="padding:1px 6px">${ICO.github} Star</button>
                <button class="btn xs ghost" data-open-url="${GITHUB_ISSUE_URL}" title="Butuh fitur lain? Buat Issue" style="padding:1px 6px">${ICO.messageCircle} Masukan</button>
              </div>
            </div>
            <div class="atelier-right">
              <div class="atelier-steps">
                <div class="atelier-step">
                  <div class="step-num">01</div>
                  <div>
                    <strong>Isolasi Kontainer Native</strong>
                    <span>Setiap akun memiliki penyimpanan data web, Cookie, proxy, dan zona waktu sendiri; ganti akun instan tanpa refresh dan tanpa tertukar.</span>
                  </div>
                </div>
                <div class="atelier-step">
                  <div class="step-num">02</div>
                  <div>
                    <strong>Obrolan Grup Multi-Akun</strong>
                    <span>Masukkan beberapa Muse dan API/CLI eksternal ke satu grup, dengan diskusi paralel, alur review, dan pemilihan akun cerdas berdasarkan kuota.</span>
                  </div>
                </div>
                <div class="atelier-step">
                  <div class="step-num">03</div>
                  <div>
                    <strong>Alur Kerja Skill & Plugin</strong>
                    <span>Kompatibel dengan SKILL.md standar, pelengkapan Skill /slash di halaman, persetujuan izin alat otomatis, dan ekspor percakapan sekali klik.</span>
                  </div>
                </div>
              </div>
              <div class="atelier-shortcuts">
                <span>Pintasan:</span>
                <span class="kbd" style="margin-left:0">${modKeyLabel()}1–9 ganti akun</span>
                <span class="kbd" style="margin-left:0">${modKeyLabel()}[ / ] akun sebelum/sesudah</span>
                <span class="kbd" style="margin-left:0">${modKeyLabel()}\\ sidebar</span>
              </div>
            </div>
          </div>
        </div>
      </main>
    `;
  }

  const enabledSkills = snapshot.skills.filter((s) => s.enabled && s.scope !== "group_chat");
  const skillOptions = enabledSkills
   .map((s) => `<option value="${esc(s.id)}">/${esc(s.slug)} · ${esc(s.name)}</option>`)
   .join("");
  const grad = avatarGradientFor(acc.id || acc.alias);
  const initial = (acc.alias || "M").slice(0, 1).toUpperCase();
  const hasMultipleAccounts = snapshot.accounts.length > 1;
  const planPct = acc.quotaDetail?.planUsedPercent ?? null;
  const isQuotaTight = planPct !== null && planPct >= 90;
  const quickPrompts = filterQuickPromptsForWorkspace(snapshot.quickPrompts || [], activeWorkspace());

  return `
    <main class="stage">
      <div class="subbar">
        <div class="nav-icon-group">
          <button class="icon-op" id="btn-muse-back" title="Kembali">${ICO.arrowLeft}</button>
          <button class="icon-op" id="btn-muse-forward" title="Maju">${ICO.arrowRight}</button>
          <button class="icon-op" id="btn-muse-home" title="Percakapan baru / kembali ke beranda Muse">${ICO.home}</button>
        </div>
        <div class="acc-avatar ${acc.avatarUrl ? "has-photo" : ""}" style="width:22px;height:22px;border-radius:6px;font-size:10.5px;${acc.avatarUrl ? "" : `background:${grad}`}">
          ${acc.avatarUrl ? `<img src="${esc(acc.avatarUrl)}" alt="" draggable="false" />` : esc(initial)}
        </div>
        <span class="subbar-title">${esc(acc.alias)}</span>
        ${acc.proxyUrl ? `<span class="badge muted">${esc(acc.proxyUrl)}</span>` : ""}
        <div class="spacer"></div>
        ${
          hasMultipleAccounts
            ? `<button class="btn sm ${isQuotaTight ? "warn-soft" : ""}" id="btn-switch-best-quota" title="Beralih otomatis ke akun dengan sisa kuota terbesar">${ICO.zap} ${isQuotaTight ? "Kuota hampir penuh · ganti ke akun longgar" : "Kuota Terbesar"}</button>
               <button class="btn sm" id="btn-continue-best" title="Ambil konteks percakapan saat ini, beralih ke akun kuota terbesar untuk melanjutkan">${ICO.cornerUpRight} Lanjutkan</button>`
            : ""
        }
        <button class="btn sm" id="btn-open-spaces" title="Buka Muse Spaces">${ICO.layout} Spaces</button>
        <button class="btn sm" id="btn-export-md" title="Ekspor percakapan Muse saat ini sebagai Markdown">${ICO.download} Ekspor</button>
        <button class="btn sm" id="btn-refresh-cur-quota" title="Sinkronkan kuota akun saat ini">${ICO.zap} Kuota</button>
        <button class="icon-op" id="btn-muse-copy-url" title="Salin tautan halaman saat ini">${ICO.link}</button>
        <button class="icon-op" id="btn-reload-muse" title="Segarkan halaman saat ini">${ICO.refresh}</button>
      </div>
      <div class="prompt-bar">
        <span class="prompt-bar-label">${ICO.sparkles} Prompt Cepat</span>
        <div class="prompt-pills">
          ${quickPrompts
           .map(
              (qp) =>
                `<button class="prompt-pill" data-run-prompt="${esc(qp.id)}" title="${esc(qp.content)} (klik untuk mengisi, Shift+klik untuk langsung mengirim)">${esc(qp.label)}</button>`
            )
           .join("")}
          <button class="prompt-pill manage" id="btn-manage-prompts" title="Kelola prompt cepat kustom">${ICO.plus} Kelola</button>
        </div>
        <select class="select prompt-skill-select" id="quick-inject-skill">
          <option value="">Sisipkan Skill dengan cepat…</option>
          ${skillOptions}
        </select>
      </div>
      <div class="stage-empty-simple" style="opacity:0.42;pointer-events:none">
        <p>Menampilkan kontainer sesi Muse terpisah untuk “${esc(acc.alias)}”…</p>
      </div>
    </main>
  `;
}

function renderGroupStage(): string {
  const g = getActiveGroup();
  if (!g || !snapshot) {
    return `
      <main class="stage dotted">
        <div class="stage-empty-simple">
          <div style="width:54px;height:54px;border-radius:16px;background:var(--primary-soft);color:var(--primary);display:flex;align-items:center;justify-content:center">${ICO.groups}</div>
          <h2 style="font-size:19px;font-weight:750;color:var(--text-main)">Buat obrolan grup kolaborasi multi-akun Muse</h2>
          <p style="max-width:440px;line-height:1.6">Masukkan beberapa akun Muse yang terisolasi dan Agent API kompatibel OpenAI / CLI lokal ke dalam grup, dengan diskusi paralel, pipeline review, estafet A2A, dan pemilihan akun otomatis berdasarkan kuota.</p>
          <button class="btn primary" id="btn-empty-group">${ICO.plus} Buat Obrolan Grup</button>
        </div>
      </main>
    `;
  }

  const membersList = g.members.map((m) => ({ key: m, name: resolveMemberName(m) }));
  const boundKeys = boundMemberKeys(g.threadBindings);
  const museMembers = membersList.filter((m) => m.key.kind === "muse");
  const threadBindingBar = museMembers.length > 0 ? `
        <div class="thread-binding-bar">
          <span class="thread-binding-title">${bi("Percakapan grup per akun", "Group conversation per account")}</span>
          ${museMembers.map((m) => {
            const bound = boundKeys.has(memberId(m.key));
            return `<span class="badge ${bound ? "ok" : "muted"}" title="${bound ? bi("Sudah terikat ke percakapan khusus grup ini", "Bound to this group's dedicated conversation") : bi("Belum terikat; kiriman berikutnya membuka percakapan khusus", "Not bound yet; next send opens a dedicated conversation")}">${esc(m.name)} · ${bound ? bi("terikat", "bound") : bi("belum terikat", "not bound")}</span>`;
          }).join("")}
          <div class="spacer"></div>
          <button class="btn xs" id="btn-group-reset-threads" ${boundKeys.size === 0 ? "disabled" : ""} title="${bi("Kosongkan ikatan percakapan grup ini saja; riwayat grup tetap tersimpan", "Clear only this group's conversation bindings; group history is kept")}">${bi("Mulai ruang baru", "Start a fresh room")}</button>
        </div>` : "";
  const isAllSelected = selectedGroupTargets.length === 0 && selectedAutoChannels.length === 0;
  const hasMuseMember = g.members.some((m) => m.kind === "muse");

  const messagesHtml =
    g.messages.length === 0
      ? `<div class="stage-empty-simple"><p>Tulis pertanyaan di bawah; sebut anggota tertentu, gunakan “@Muse Pilih Otomatis” untuk perutean cerdas berdasarkan sisa kuota, atau kirim langsung ke semua anggota.</p></div>`
      : g.messages
         .map((msg) => {
            const statusText =
              msg.status === "queued"
                ? "Mengantre…"
                : msg.status === "sending"
                  ? "Mengirim…"
                  : msg.status === "streaming"
                    ? "Menghasilkan…"
                    : msg.status === "needs_auth"
                      ? "Menunggu otorisasi"
                      : msg.status === "error"
                        ? "Gagal"
                        : "";
            return `
              <div class="msg-card ${msg.role}">
                <div class="msg-head">
                  <span>${esc(msg.senderName)}</span>
                  ${msg.stageLabel ? `<span class="badge">${esc(msg.stageLabel)}</span>` : ""}
                  ${msg.autoRoutedChannel ? `<span class="badge ok">Pilih otomatis:${esc(msg.autoRoutedChannel)}</span>` : ""}
                  ${statusText ? `<span class="badge ${msg.status === "error" || msg.status === "needs_auth" ? "danger" : "warn"}">${statusText}</span>` : ""}
                </div>
                <div class="msg-body">${esc(msg.content || (msg.status === "streaming" ? "Menunggu balasan…" : ""))}</div>
                ${msg.error ? `<div class="msg-err">${esc(msg.error)}</div>` : ""}
                ${
                  msg.role === "assistant"
                    ? `<div class="msg-foot">
                        ${msg.content ? `<button class="btn xs ghost" data-pin-msg="${esc(msg.id)}">${ICO.pin} Simpan ke Konteks</button>` : ""}
                        ${
                          msg.status === "error" || msg.status === "needs_auth"
                            ? `<button class="btn xs" data-retry-msg="${esc(msg.id)}">${ICO.refresh} Coba Lagi</button>`
                            : ""
                        }
                      </div>`
                    : ""
                }
              </div>
            `;
          })
         .join("");

  return `
    <main class="stage">
      <div class="group-wrap">
        <div class="subbar">
          <span class="subbar-title">${esc(g.name)}</span>
          <span class="badge muted">${g.members.length} Anggota</span>
          <div class="spacer"></div>
          <button class="btn sm" id="btn-group-knowledge">${ICO.book} Pengetahuan & Skill (${g.sharedSkills.filter((s) => s.enabled).length})</button>
          <button class="btn sm" id="btn-group-pin-round">${ICO.pin} Simpan Putaran Ini</button>
          <button class="btn sm" id="btn-group-new-topic">${ICO.sparkles} Topik Baru</button>
        </div>

        <div class="workflow-bar">
          <span style="color:var(--text-sub);font-weight:550">Mode Kolaborasi</span>
          <div class="seg-group">
            <button class="seg-btn ${g.workflowMode === "parallel" ? "active" : ""}" data-wf-mode="parallel">Paralel</button>
            <button class="seg-btn ${g.workflowMode === "review" ? "active" : ""}" data-wf-mode="review">Alur Review</button>
            <button class="seg-btn ${g.workflowMode === "a2a_relay" ? "active" : ""}" data-wf-mode="a2a_relay">Estafet A2A</button>
          </div>
          ${
            g.workflowMode === "a2a_relay"
              ? `<span style="color:var(--text-sub)">Batas estafet</span>
                 <div class="seg-group">
                   ${[1, 2, 3]
                    .map(
                       (h) =>
                         `<button class="seg-btn ${g.maxRelayHops === h ? "active" : ""}" data-wf-hops="${h}">${h}lompatan</button>`
                     )
                    .join("")}
                 </div>`
              : ""
          }
          <span class="hint-text">
            ${
              g.workflowMode === "review"
                ? bi("Anggota pertama membuat draf → anggota tengah saling mereview → anggota terakhir menyintesis hasil akhir", "1st drafts → middle review → last synthesizes")
                : g.workflowMode === "a2a_relay"
                  ? bi("Anggota dapat @menyebut anggota lain dalam balasan untuk estafet otomatis", "Members can @mention each other to relay")
                  : bi("Semua anggota tujuan membalas secara paralel", "All target members reply in parallel")
            }
          </span>
          <div class="spacer"></div>
          <button class="btn xs ${groupIsolateMemory ? "primary" : ""}" id="btn-toggle-group-isolate" title="${t("groupIsolateMemTip", languagePref)}">
            ${ICO.shield} ${t("groupIsolateMem", languagePref)}
          </button>
        </div>

        ${threadBindingBar}
        <div class="chat-feed" id="chat-feed">${messagesHtml}</div>

        <div class="chat-composer">
          <div class="chip-row">
            <button class="chip ${isAllSelected ? "active" : ""}" id="chip-target-all">@Semua Anggota</button>
            ${
              hasMuseMember
                ? `<button class="chip ${selectedAutoChannels.includes("muse") ? "active" : ""}" data-auto-channel="muse">${ICO.zap} @Muse Pilih Otomatis</button>`
                : ""
            }
            ${membersList
             .map((m) => {
                const active = selectedGroupTargets.some((t) => memberId(t) === memberId(m.key));
                return `<button class="chip ${active ? "active" : ""}" data-toggle-target="${esc(memberId(m.key))}">@${esc(m.name)}</button>`;
              })
             .join("")}
          </div>
          <div class="composer-box">
            <textarea id="group-input" rows="2" placeholder="Tulis pertanyaan grup (${modKeyLabel()}Enter untuk mengirim, mendukung @nama anggota atau @Muse)…">${esc(groupDraftInput)}</textarea>
            <button class="btn primary" id="btn-group-send" style="height:36px;padding:0 16px">${ICO.send} Kirim</button>
          </div>
        </div>
      </div>
    </main>
  `;
}

function renderSkillsPluginsStage(): string {
  if (!snapshot) return `<main class="stage"></main>`;

  if (skillsTab === "skills") {
    const q = skillSearch.trim().toLowerCase();
    const filtered = snapshot.skills.filter(
      (s) =>
        !q ||
        s.name.toLowerCase().includes(q) ||
        s.slug.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q) ||
        s.category.toLowerCase().includes(q)
    );

    const presetChips = BUILTIN_SKILL_PRESETS.map((p, idx) => {
      const exists = snapshot!.skills.some((s) => s.slug === p.slug);
      return `<button class="btn xs" data-add-preset-skill="${idx}" ${exists ? "disabled" : ""}>${exists ? "✓" : "+"} ${esc(p.name)}</button>`;
    }).join("");

    const groupOpts = snapshot.groupChats
     .map((g) => `<option value="${esc(g.id)}">${esc(g.name)}</option>`)
     .join("");

    const cards = filtered
     .map(
        (sk) => `
          <div class="panel-card ${sk.enabled ? "" : "disabled-card"}">
            <div class="panel-card-head">
              <div>
                <div class="panel-card-title">
                  <span>${esc(sk.name)}</span>
                  <span class="badge">/${esc(sk.slug)}</span>
                  <span class="badge muted">${esc(sk.category)}</span>
                  ${sk.pluginId ? `<span class="badge ok">Dari plugin</span>` : ""}
                </div>
                <div class="panel-card-desc">${esc(sk.description || "Tanpa deskripsi")}</div>
              </div>
              <input type="checkbox" class="switch" data-toggle-skill="${esc(sk.id)}" ${sk.enabled ? "checked" : ""} />
            </div>
            <div class="skill-preview">${esc(sk.content)}</div>
            <div class="card-actions">
              <button class="btn xs primary" data-inject-skill="${esc(sk.id)}" title="Isi ke kotak obrolan Muse saat ini">${ICO.send} Kirim ke Muse</button>
              ${
                snapshot!.groupChats.length > 0
                  ? `<button class="btn xs" data-attach-skill-group="${esc(sk.id)}">${ICO.plus} Pasang ke Grup</button>`
                  : ""
              }
              <div class="spacer"></div>
              <button class="icon-op" data-export-skill="${esc(sk.id)}" title="Ekspor SKILL.md">${ICO.download}</button>
              <button class="icon-op" data-edit-skill="${esc(sk.id)}" title="Edit">${ICO.edit}</button>
              <button class="icon-op danger" data-delete-skill="${esc(sk.id)}" title="Hapus">${ICO.trash}</button>
            </div>
          </div>
        `
      )
     .join("");

    return `
      <main class="stage">
        <div class="subbar">
          <span class="subbar-title">${ICO.book} Pustaka Skill (kompatibel SKILL.md)</span>
          <div class="spacer"></div>
          <input class="input" id="skill-search-input" style="width:220px;padding:5px 10px;font-size:12px" placeholder="Cari nama Skill / slug / kategori…" value="${esc(skillSearch)}" />
          ${
            snapshot.groupChats.length > 0
              ? `<select class="select" id="attach-target-group" style="width:155px;padding:5px 9px;font-size:12px">${groupOpts}</select>`
              : ""
          }
        </div>
        <div class="stage-body">
          <div class="panel-card" style="margin-bottom:14px;padding:12px 14px">
            <div class="field-row" style="flex-wrap:wrap">
              <span style="font-weight:600;font-size:12.5px">Preset bawaan:</span>
              ${presetChips}
              <div class="spacer"></div>
              <span class="hint-text">Folder:<code>${esc(snapshot.settings.skillsWatchDir || snapshot.skillsDir)}</code></span>
            </div>
          </div>
          <div class="section-grid">${cards || `<div class="hint-text">Tidak ada Skill yang cocok.</div>`}</div>
        </div>
      </main>
    `;
  }

  if (skillsTab === "sync_hub") {
    const accounts = snapshot.accounts;
    const defaultSource =
      (capSourceAccountId && accounts.some((a) => a.id === capSourceAccountId)
        ? capSourceAccountId
        : snapshot.activeAccountId || accounts[0]?.id) || "";
    const defaultTarget =
      (capTargetAccountId && accounts.some((a) => a.id === capTargetAccountId)
        ? capTargetAccountId
        : accounts.find((a) => a.id !== defaultSource)?.id || accounts[0]?.id) || "";
    const sourceOpts = accounts
     .map((a) => `<option value="${esc(a.id)}" ${a.id === defaultSource ? "selected" : ""}>${esc(a.alias)}</option>`)
     .join("");
    const targetOpts = accounts
     .map((a) => {
        const unsynced = sharedCapabilities.filter((c) => !c.syncedAccountIds.includes(a.id)).length;
        const suffix = sharedCapabilities.length > 0 ? ` (${bi(`menunggu sinkron ${unsynced}`, `${unsynced} pending`)})` : "";
        return `<option value="${esc(a.id)}" ${a.id === defaultTarget ? "selected" : ""}>${esc(a.alias)}${suffix}</option>`;
      })
     .join("");

    const unsyncedForTarget = sharedCapabilities.filter((c) => defaultTarget && !c.syncedAccountIds.includes(defaultTarget));

    const capCards = sharedCapabilities
     .map((c) => {
        const isSyncedToTarget = Boolean(defaultTarget && c.syncedAccountIds.includes(defaultTarget));
        const detailLine =
          c.kind === "mcp"
            ? [c.mcpTransport, c.mcpUrl, c.mcpCommand].filter(Boolean).join(" · ")
            : (c.content || "").slice(0, 220);
        return `
          <div class="panel-card">
            <div class="panel-card-head">
              <div>
                <div class="panel-card-title">
                  <span class="badge ${c.kind === "mcp" ? "ok" : ""}">${c.kind === "mcp" ? "MCP" : "Skill"}</span>
                  <span>${esc(c.name)}</span>
                  <span class="badge muted">${bi("Sumber", "From")}: ${esc(c.sourceAccountAlias)}</span>
                  ${isSyncedToTarget ? `<span class="badge ok">${t("capSyncedTag", languagePref)}</span>` : ""}
                </div>
                <div class="panel-card-desc">${esc(c.description || bi("Tanpa deskripsi", "No description"))}</div>
              </div>
              <button class="icon-op danger" data-delete-cap="${esc(c.id)}" title="${t("capDelete", languagePref)}">${ICO.trash}</button>
            </div>
            ${detailLine ? `<div class="skill-preview">${esc(detailLine)}</div>` : ""}
            <div class="card-actions">
              <button class="btn xs primary" data-sync-one-cap="${esc(c.id)}" ${!defaultTarget ? "disabled" : ""}>${ICO.send} ${bi("Sinkronkan ke Akun Tujuan", "Sync to Target")}</button>
              <div class="spacer"></div>
              <span class="hint-text">${bi(`Tersinkron ke ${c.syncedAccountIds.length} akun`, `Synced to ${c.syncedAccountIds.length}`)}</span>
            </div>
          </div>
        `;
      })
     .join("");

    return `
      <main class="stage">
        <div class="subbar">
          <span class="subbar-title">${ICO.sync} ${t("capHubTitle", languagePref)}</span>
          <div class="spacer"></div>
          ${
            accounts.length > 0 && sharedCapabilities.length > 0
              ? `<span class="hint-text">${t("capSyncSelected", languagePref)}</span>
                 <select class="select" id="cap-target-select" style="width:185px;padding:5px 9px;font-size:12px">${targetOpts}</select>
                 <button class="btn sm primary" id="btn-cap-batch-sync" ${unsyncedForTarget.length === 0 ? "disabled" : ""}>${ICO.zap} ${t("capBatchSync", languagePref)} (${unsyncedForTarget.length})</button>`
              : ""
          }
        </div>
        <div class="stage-body">
          <div class="panel-card" style="margin-bottom:14px;padding:14px 16px">
            <div class="panel-card-desc" style="margin-bottom:10px">${t("capHubDesc", languagePref)}</div>
            <div class="field-row" style="flex-wrap:wrap;gap:8px">
              ${
                accounts.length > 0
                  ? `<select class="select" id="cap-source-select" style="width:160px;padding:5px 9px;font-size:12px">${sourceOpts}</select>`
                  : ""
              }
              <button class="btn sm primary" id="btn-cap-send-audit" ${accounts.length === 0 ? "disabled" : ""}>${ICO.send} ${t("capStepAudit", languagePref)}</button>
              <button class="btn sm" id="btn-cap-read-reply" ${accounts.length === 0 ? "disabled" : ""}>${ICO.download} ${t("capStepRead", languagePref)}</button>
              <button class="btn sm" id="btn-cap-toggle-paste">${ICO.fileText} ${t("capStepPaste", languagePref)}</button>
            </div>
            ${
              capPasteOpen
                ? `<div style="margin-top:10px;display:flex;flex-direction:column;gap:8px">
                    <textarea id="cap-paste-textarea" class="textarea mono" rows="5" placeholder="${bi("Tempel blok kode JSON yang dikembalikan Muse…", "Paste JSON code block returned by Muse…")}">${esc(capPasteText)}</textarea>
                    <div class="field-row">
                      <button class="btn sm primary" id="btn-cap-import-pasted">${ICO.plus} ${bi("Parse & Simpan", "Parse & Import")}</button>
                    </div>
                  </div>`
                : ""
            }
          </div>
          <div class="section-grid">${capCards || `<div class="hint-text">${t("capEmpty", languagePref)}</div>`}</div>
        </div>
      </main>
    `;
  }

  const pluginCards = snapshot.plugins
   .map((pl) => {
      const featureBadges = [
        pl.builtin ? `<span class="badge">Bawaan</span>` : `<span class="badge ok">Kustom</span>`,
        `<span class="badge muted">v${esc(pl.version)}</span>`,
        pl.customCss ? `<span class="badge muted">CSS</span>` : "",
        pl.slashCommands?.length ? `<span class="badge muted">${pl.slashCommands.length} Slash</span>` : "",
        pl.webhooks?.length ? `<span class="badge muted">${pl.webhooks.length} Webhook</span>` : "",
        pl.bundledSkills?.length ? `<span class="badge muted">${pl.bundledSkills.length} Skill</span>` : "",
      ]
       .filter(Boolean)
       .join("");

      const webhooksHtml =
        pl.enabled && pl.webhooks?.length
          ? `<div style="display:flex;flex-direction:column;gap:6px;padding-top:8px;border-top:1px dashed var(--border)">
              ${pl.webhooks
               .map(
                  (wh) => `
                <div class="field-row">
                  <input class="input" data-wh-input="${esc(pl.id)}:${esc(wh.id)}" placeholder="Masukkan parameter untuk diteruskan ke ${esc(wh.name)}…" style="padding:5px 9px;font-size:12px" />
                  <button class="btn xs primary" data-run-wh="${esc(pl.id)}:${esc(wh.id)}">${ICO.play} ${esc(wh.name)}</button>
                </div>`
                )
               .join("")}
            </div>`
          : "";

      return `
        <div class="panel-card ${pl.enabled ? "" : "disabled-card"}">
          <div class="panel-card-head">
            <div>
              <div class="panel-card-title">
                <span>${esc(pl.name)}</span>
                ${featureBadges}
              </div>
              <div class="panel-card-desc">${esc(pl.description)}</div>
            </div>
            <input type="checkbox" class="switch" data-toggle-plugin="${esc(pl.id)}" ${pl.enabled ? "checked" : ""} />
          </div>
          ${webhooksHtml}
          <div class="card-actions">
            ${
              pl.id === "builtin-auto-approve" ||
              pl.id === "builtin-custom-theme-css" ||
              pl.id === "builtin-quota-keepalive" ||
              !pl.builtin
                ? `<button class="btn xs" data-config-plugin="${esc(pl.id)}">${ICO.sliders} Konfigurasi</button>`
                : ""
            }
            <div class="spacer"></div>
            <button class="icon-op" data-export-plugin="${esc(pl.id)}" title="Ekspor JSON Plugin">${ICO.download}</button>
            ${!pl.builtin ? `<button class="icon-op danger" data-delete-plugin="${esc(pl.id)}" title="Copot Plugin">${ICO.trash}</button>` : ""}
          </div>
        </div>
      `;
    })
   .join("");

  return `
    <main class="stage">
      <div class="subbar">
        <span class="subbar-title">${ICO.puzzle} Manajemen Plugin Muse</span>
        <div class="spacer"></div>
        <button class="btn sm primary" id="btn-top-install-plugin">${ICO.plus} Pasang Plugin Kustom</button>
      </div>
      <div class="stage-body">
        <div class="section-grid">${pluginCards}</div>
      </div>
    </main>
  `;
}

function renderSyncStage(): string {
  if (!snapshot) return `<main class="stage"></main>`;
  const wd = snapshot.settings.webdav;
  const noticeHtml = localToast
    ? `<div class="notice-bar ${localToast.isError ? "error" : ""}" style="margin:0">${esc(localToast.text)}</div>`
    : snapshot.notice
      ? `<div class="notice-bar" style="margin:0">${esc(snapshot.notice)}</div>`
      : "";

  return `
    <main class="stage">
      <div class="stage-body">
        <div class="centered-canvas">
          <div class="canvas-header">
            <div>
              <h1>Backup Terenkripsi & Sinkronisasi Cloud</h1>
              <p>Cookie semua akun, konfigurasi proxy, riwayat obrolan grup, dan Skill/plugin dienkripsi ujung-ke-ujung secara lokal dengan AES-256-GCM.</p>
            </div>
          </div>
          ${noticeHtml}

          <div class="panel-card">
            <div class="panel-card-title">${ICO.lock} File Backup Terenkripsi Lokal (.musebackup)</div>
            <div class="panel-card-desc">Kata sandi hanya dipakai lokal untuk derivasi kunci PBKDF2-SHA256 dan enkripsi/dekripsi, tidak pernah diunggah. Impor memakai penggabungan inkremental dan tidak menimpa data lokal yang ada.</div>
            <div class="field">
              <label>Kata sandi enkripsi / dekripsi (minimal 4 karakter)</label>
              <input id="sync-passphrase" class="input" type="password" placeholder="Masukkan kata sandi kustom…" value="${esc(syncPassphrase)}" />
            </div>
            <div class="field-row">
              <button class="btn primary" id="btn-export-backup">${ICO.download} Ekspor Backup Terenkripsi</button>
              <button class="btn" id="btn-import-backup">${ICO.upload} Impor & Gabung Inkremental</button>
            </div>
          </div>

          <div class="panel-card">
            <div class="panel-card-title">${ICO.sync} Sinkronisasi Cloud WebDAV Terenkripsi Ujung-ke-Ujung</div>
            <div class="panel-card-desc">Kompatibel dengan layanan WebDAV standar seperti Jianguoyun, Nextcloud, AList / OpenList, dan NAS (HTTPS wajib di internet publik, HTTP didukung di jaringan lokal).</div>
            <div class="field">
              <label>Alamat Folder WebDAV</label>
              <input id="wd-url" class="input" placeholder="Mis. https://dav.jianguoyun.com/dav/muse-hub/" value="${esc(wd.url)}" />
            </div>
            <div class="field-row">
              <div class="field" style="flex:1">
                <label>Nama pengguna</label>
                <input id="wd-user" class="input" value="${esc(wd.username)}" />
              </div>
              <div class="field" style="flex:1">
                <label>Kata sandi aplikasi</label>
                <input id="wd-pass" class="input" type="password" value="${esc(wd.password)}" />
              </div>
              <div class="field" style="flex:1">
                <label>Nama file sinkronisasi</label>
                <input id="wd-file" class="input" value="${esc(wd.filename)}" />
              </div>
            </div>
            <div class="field-row">
              <button class="btn" id="btn-wd-test">Tes Koneksi</button>
              <button class="btn primary" id="btn-wd-push">${ICO.upload} Unggah Terenkripsi</button>
              <button class="btn" id="btn-wd-pull">${ICO.download} Tarik & Gabung</button>
            </div>
          </div>

          <div class="panel-card">
            <div class="panel-card-title">${ICO.puzzle} Migrasi dari Ekstensi Chrome Lama</div>
            <div class="panel-card-desc">Pilih <code>muse-accounts-YYYY-MM-DD.json</code> hasil ekspor ekstensi lama untuk memigrasi semua akun dan status login ke kontainer desktop terpisah dengan sekali klik.</div>
            <div><button class="btn" id="btn-import-legacy-chrome">${ICO.upload} Impor JSON Ekstensi Lama</button></div>
          </div>
        </div>
      </div>
    </main>
  `;
}

function renderSettingsStage(): string {
  if (!snapshot) return `<main class="stage"></main>`;
  const st = snapshot.settings;
  const upd = snapshot.updateState;
  const isChecking = upd?.status === "checking";
  const isUpdating = upd?.status === "downloading" || upd?.status === "installing";
  const pct = Math.round((upd?.progress || 0) * 100);

  const noticeHtml = localToast
    ? `<div class="notice-bar ${localToast.isError ? "error" : ""}" style="margin:0">${esc(localToast.text)}</div>`
    : snapshot.notice
      ? `<div class="notice-bar" style="margin:0">${esc(snapshot.notice)}</div>`
      : "";

  return `
    <main class="stage">
      <div class="stage-body">
        <div class="centered-canvas">
          <div class="canvas-header">
            <div>
              <h1>${t("settingsTitle", languagePref)}</h1>
              <p>Muse Hub v${esc(snapshot.appVersion)} · ${isWinPlatform() ? "Native Windows Tauri + WebView2" : "Native macOS AppKit + WKWebView"}</p>
            </div>
          </div>
          ${noticeHtml}

          <div class="panel-card">
            <div class="panel-card-head">
              <div>
                <div class="panel-card-title">
                  ${ICO.sparkles} Pembaruan Perangkat Lunak & Upgrade Otomatis
                  <span class="badge muted">Saat ini v${esc(snapshot.appVersion)}</span>
                  ${
                    upd?.hasUpdate && upd.latestVersion
                      ? `<span class="badge">Versi baru v${esc(upd.latestVersion)}</span>`
                      : upd?.status === "up_to_date"
                        ? `<span class="badge ok">Sudah terbaru</span>`
                        : ""
                  }
                </div>
                <div class="panel-card-desc">${esc(upd?.message || "Periksa versi baru dari GitHub Releases, dengan unduhan sekali klik, penggantian otomatis, dan restart.")}</div>
              </div>
              <div class="field-row">
                <button class="btn sm" id="btn-check-updates" ${isChecking || isUpdating ? "disabled" : ""}>${ICO.refresh} ${isChecking ? "Memeriksa…" : "Periksa Pembaruan"}</button>
                ${
                  upd?.hasUpdate
                    ? `<button class="btn sm primary" id="btn-open-update-modal-settings" ${isUpdating ? "disabled" : ""}>${ICO.download} ${isUpdating ? `Memperbarui ${pct}%` : "Perbarui Otomatis Sekarang"}</button>`
                    : ""
                }
              </div>
            </div>
            ${
              isUpdating
                ? `<div class="update-banner">
                    <div class="quota-row"><strong data-upd-progress-msg="1">${esc(upd?.message || "Sedang memperbarui…")}</strong><span data-upd-progress-pct="1">${pct}%</span></div>
                    <div class="quota-bar"><div class="quota-fill" data-upd-progress-bar="1" style="width:${pct}%"></div></div>
                  </div>`
                : ""
            }
            <div class="toggle-row" style="border-top:1px solid var(--border);padding-top:10px">
              <div>
                <strong>Periksa pembaruan otomatis saat startup</strong>
                <small>Mendeteksi versi baru GitHub Releases secara diam-diam di latar; pemberitahuan ringan muncul di bilah atas bila ada pembaruan.</small>
              </div>
              <input type="checkbox" class="switch" id="set-auto-updates" ${st.autoCheckUpdates === true ? "checked" : ""} />
            </div>
          </div>

          <div class="panel-card">
            <div class="panel-card-title">Umum & Jaga Tetap Aktif</div>
            <div class="toggle-row">
              <div>
                <strong>Persetujuan izin alat otomatis (akun Muse di latar depan dan latar)</strong>
                <small>Mengklik otomatis tombol otorisasi sekali pakai (“Izinkan sekali”, “Izinkan”, dll.), dan memblokir ketat operasi berisiko tinggi seperti menghapus, keluar, membayar, dan mengganti kata sandi.</small>
              </div>
              <input type="checkbox" class="switch" id="set-auto-approve" ${st.autoApprove ? "checked" : ""} />
            </div>
            <div class="toggle-row">
              <div>
                <strong>Jumlah maksimum akun yang disiapkan dalam jaringan yang sama</strong>
                <small>Akun tanpa proxy khusus berbagi jalur keluar jaringan yang sama; secara bawaan paling banyak 2 akun terakhir yang disiapkan, menyeimbangkan ganti instan dan keamanan akun. Akun dengan proxy khusus tidak dibatasi batas ini.</small>
              </div>
              <select id="set-same-proxy-limit" class="select" style="width:168px">
                ${[
                  { v: 1, label: "Hanya 1 akun saat ini (paling aman)" },
                  { v: 2, label: "Maksimum 2 (disarankan)" },
                  { v: 3, label: "Maksimum 3 (lebih lancar)" },
                  { v: 8, label: "Maksimum 8 (semua disiapkan)" },
                ]
                 .map((opt) => {
                    const cur = st.isolateSameProxyKeepAlive ? 1 : (st.sameProxyWarmLimit ?? 2);
                    const matched = cur === opt.v || (opt.v === 8 && cur > 3);
                    return `<option value="${opt.v}" ${matched ? "selected" : ""}>${opt.label}</option>`;
                  })
                 .join("")}
              </select>
            </div>
            <div class="toggle-row">
              <div>
                <strong>Akun latar tidur diam-diam (mengurangi kontrol risiko IP yang sama)</strong>
                <small>Setelah beralih, koneksi panjang dan permintaan heartbeat akun tersembunyi dijeda otomatis untuk mengurangi aktivitas bersamaan dalam jaringan yang sama serta menghemat memori dan baterai; saat kembali, pulih otomatis tanpa terasa.</small>
              </div>
              <input type="checkbox" class="switch" id="set-pause-bg-conns" ${st.pauseBackgroundConnections !== false ? "checked" : ""} />
            </div>
            <div class="toggle-row">
              <div>
                <strong>Pengingat tugas latar selesai & otorisasi (notifikasi sistem)</strong>
                <small>Saat akun Muse di latar atau diminimalkan selesai membalas, atau menunggu konfirmasi otorisasi, kirim notifikasi sistem; klik untuk langsung membuka akun tersebut.</small>
              </div>
              <input type="checkbox" class="switch" id="set-desktop-notify" ${st.desktopNotifications !== false ? "checked" : ""} />
            </div>
            <div class="toggle-row">
              <div>
                <strong>Minimalkan ke system tray saat jendela ditutup</strong>
                <small>Mempertahankan pintasan system tray dan status jaga-aktif di latar.</small>
              </div>
              <input type="checkbox" class="switch" id="set-tray" ${st.minimizeToTray ? "checked" : ""} />
            </div>
            <div class="toggle-row">
              <div>
                <strong>Interval jaga-aktif diam-diam di latar / pemeriksaan kuota</strong>
                <small>Nilai 0 berarti hanya penyegaran manual.</small>
              </div>
              <select id="set-sync-interval" class="select" style="width:140px">
                ${[0, 5, 15, 30, 60]
                 .map(
                    (m) =>
                      `<option value="${m}" ${st.silentSyncIntervalMins === m ? "selected" : ""}>${m === 0 ? "Manual saja (0)" : `Setiap ${m} menit`}</option>`
                  )
                 .join("")}
              </select>
            </div>
            <div class="toggle-row">
              <div>
                <strong>${t("settingsLangTitle", languagePref)}</strong>
                <small>${t("settingsLangDesc", languagePref)}</small>
              </div>
              <select id="set-language" class="select" style="width:140px">
                <option value="id-ID" ${languagePref === "id-ID" ? "selected" : ""}>Bahasa Indonesia</option>
                <option value="en-US" ${languagePref === "en-US" ? "selected" : ""}>English</option>
                <option value="zh-CN" ${languagePref === "zh-CN" ? "selected" : ""}>简体中文</option>
                <option value="auto" ${languagePref === "auto" ? "selected" : ""}>${t("settingsLangAuto", languagePref)}</option>
              </select>
            </div>
            <div class="toggle-row">
              <div>
                <strong>${t("settingsThemeTitle", languagePref)}</strong>
                <small>${t("settingsThemeDesc", languagePref)}</small>
              </div>
              <select id="set-theme" class="select" style="width:140px">
                <option value="system" ${st.theme === "system" ? "selected" : ""}>${t("settingsThemeAuto", languagePref)}</option>
                <option value="light" ${st.theme === "light" ? "selected" : ""}>${t("settingsThemeLight", languagePref)}</option>
                <option value="dark" ${st.theme === "dark" ? "selected" : ""}>${t("settingsThemeDark", languagePref)}</option>
              </select>
            </div>
            <div class="toggle-row">
              <div>
                <strong>${bi("Warna aksen dinamis mengikuti avatar (opsional)", "Dynamic Avatar Accent (Optional)")}</strong>
                <small>${bi("Bila aktif, warna dominan avatar Muse saat ini diambil otomatis untuk menyesuaikan warna aksen antarmuka; bila nonaktif, warna tema bawaan dipertahankan.", "Subtly adapts accent color from active Muse avatar; off keeps default accent.")}</small>
              </div>
              <input type="checkbox" class="switch" id="set-dynamic-accent" ${dynamicAvatarAccent ? "checked" : ""} />
            </div>
            <div class="toggle-row">
              <div>
                <strong>${t("settingsPinTitle", languagePref)}</strong>
                <small>${t("settingsPinDesc", languagePref)}</small>
              </div>
              <div class="field-row" style="gap:6px">
                <button class="btn sm" id="btn-open-pin-setup">${ICO.lock} ${privacyPin ? t("settingsPinChange", languagePref) : t("settingsPinSet", languagePref)}</button>
                ${privacyPin ? `<button class="btn sm" id="btn-settings-lock-now">${t("settingsPinLockNow", languagePref)}</button>` : ""}
                ${privacyPin ? `<button class="btn sm danger" id="btn-clear-pin">${t("settingsPinClear", languagePref)}</button>` : ""}
              </div>
            </div>
          </div>

          <div class="panel-card">
            <div class="panel-card-title">Override Adapter Selektor Situs Muse (lanjutan)</div>
            <div class="panel-card-desc">Bila pembaruan DOM frontend muse.ai membuat obrolan grup tidak dapat menemukan kotak input atau area balasan, konfigurasi selektor dapat dioverride di sini (array JSON).</div>
            <textarea id="site-adapters-json" class="textarea mono" rows="8" placeholder="Kosongkan untuk memakai aturan adapter Muse bawaan…">${esc(snapshot.siteAdapters.overrideJson || JSON.stringify(snapshot.siteAdapters.adapters[0], null, 2))}</textarea>
            <div class="field-row">
              <button class="btn primary" id="btn-save-adapters">Simpan Override Adapter</button>
              <button class="btn" id="btn-reset-adapters">Pulihkan Bawaan</button>
            </div>
          </div>

          <div class="panel-card">
            <div class="panel-card-head">
              <div>
                <div class="panel-card-title">${ICO.github} Repositori Open Source & Masukan</div>
                <div class="panel-card-desc">Jika suka, beri Star sebagai dukungan; kebutuhan atau masalah baru silakan buat Issue.</div>
              </div>
              <div class="field-row">
                <button class="btn sm primary" data-open-url="${GITHUB_REPO_URL}">${ICO.github} Star</button>
                <button class="btn sm" data-open-url="${GITHUB_ISSUE_URL}">${ICO.messageCircle} Buat Issue</button>
              </div>
            </div>
          </div>

          <div class="panel-card">
            <div class="panel-card-title">Folder Data Lokal</div>
            <div class="hint-text">Folder data: <code>${esc(snapshot.userDataDir)}</code><br/>Folder Skills: <code>${esc(snapshot.skillsDir)}</code></div>
          </div>
        </div>
      </div>
    </main>
  `;
}

// ------------------------------------------------------------------ Modals

function renderModal(): string {
  if (!modal || !snapshot) return "";

  const modalBoxCls = modalNeedsAnim ? "modal-box animate-in" : "modal-box";

  if (modal.kind === "cli_confirm") {
    const pending = snapshot.pendingCliConfirmations ?? [];
    const req = pending.find((p) => p.id === (modal as { confirmationId: string }).confirmationId);
    if (!req) return "";
    const originLabel =
      req.origin === "relay"
        ? bi("Pesan dari HP lewat relay", "Message from your phone via relay")
        : req.origin === "agent"
          ? bi(
              "Dipicu agent/tahap lanjutan (review, estafet A2A, atau pengganti failover)",
              "Triggered by an agent/later stage (review, A2A relay, or failover replacement)"
            )
          : bi(
              "Pesan desktop tanpa menyebut CLI ini secara khusus (CLI ikut sebagai anggota grup)",
              "Desktop message that did not specifically mention this CLI (it joined as a group member)"
            );
    return `
      <div class="modal-backdrop" id="modal-backdrop">
        <div class="${modalBoxCls}" style="max-width:560px" role="alertdialog" aria-modal="true" aria-label="${esc(bi("Konfirmasi menjalankan CLI lokal", "Confirm running local CLI"))}">
          <div class="modal-head">
            <span>${esc(bi("Konfirmasi menjalankan CLI lokal", "Confirm running local CLI"))}</span>
            <button class="icon-op" id="btn-close-modal" title="${esc(bi("Tolak", "Deny"))}">${ICO.close}</button>
          </div>
          <div class="modal-body" style="gap:12px">
            <div class="hint-text">${esc(
              bi(
                "CLI lokal menjalankan perintah langsung di komputer ini. Periksa dulu sebelum mengizinkan.",
                "A local CLI runs commands directly on this computer. Review before allowing."
              )
            )}</div>
            <div class="cli-confirm-rows">
              <div><span>${esc(bi("Asal pemicu", "Trigger"))}</span><strong>${esc(originLabel)}</strong></div>
              <div><span>${esc(bi("Grup", "Group"))}</span><strong>${esc(req.groupName)}</strong></div>
              <div><span>${esc(bi("Agent CLI", "CLI agent"))}</span><strong>${esc(req.agentName)}</strong></div>
            </div>
            <div class="field" style="margin:0">
              <label>${esc(bi("Perintah", "Command"))}</label>
              <div class="cli-confirm-code">${esc(req.commandSummary)}</div>
            </div>
            <div class="field" style="margin:0">
              <label>${esc(bi("Cuplikan tugas", "Task snippet"))}</label>
              <div class="cli-confirm-snippet">${esc(req.taskSnippet)}</div>
            </div>
            <div class="hint-text">${esc(
              bi(
                "“Percaya grup ini sesi ini” melewati konfirmasi berikutnya hanya untuk grup + agent + perintah/args/folder kerja yang sama, sampai aplikasi ditutup. Tidak dijawab dalam 5 menit = ditolak otomatis.",
                "“Trust this group for this session” skips later confirmations only for the same group + agent + command/args/working folder, until the app is closed. No answer within 5 minutes = automatically denied."
              )
            )}</div>
            ${pending.length > 1 ? `<div class="hint-text">${esc(bi(`Antrean konfirmasi: ${pending.length} menunggu.`, `Confirmation queue: ${pending.length} waiting.`))}</div>` : ""}
          </div>
          <div class="modal-foot" style="flex-wrap:wrap">
            <button class="btn" data-cli-decision="deny">${esc(bi("Tolak", "Deny"))}</button>
            <button class="btn" data-cli-decision="trust_group_session">${esc(bi("Percaya grup ini sesi ini", "Trust this group this session"))}</button>
            <button class="btn primary" data-cli-decision="allow_once">${esc(bi("Izinkan sekali", "Allow once"))}</button>
          </div>
        </div>
      </div>
    `;
  }

  if (modal.kind === "relay") {
    const rm = modal;
    const cfg = snapshot.settings.relay || {
      enabled: false,
      port: 17420,
      token: "",
      relayUrl: "",
      roomId: "",
      e2eeKey: "",
      mobileBaseUrl: "https://henset11.github.io/muse-hub/mobile/",
    };
    const st = snapshot.relayState;
    const lanUrls = st?.lanUrls || [];
    const safeIdx = Math.min(rm.selectedLanIdx, Math.max(0, lanUrls.length - 1));
    const activeLanBase = lanUrls[safeIdx] || "";
    const activeLanPairUrl = activeLanBase && cfg.token ? `${activeLanBase}/#pair=${cfg.token}` : st?.pairUrl || "";
    const remotePairUrl = st?.remotePairUrl || "";

    const statusBadge = !cfg.enabled
      ? `<span class="relay-status-pill">Belum aktif</span>`
      : rm.tab === "remote"
        ? st?.remoteConnected
          ? `<span class="relay-status-pill ok">● Relay terenkripsi internet publik terhubung${st.connectedPeers > 0 ? ` · ${st.connectedPeers} ponsel online` : ""}</span>`
          : `<span class="relay-status-pill">${cfg.relayUrl ? "Menghubungkan ke relay internet publik…" : "Alamat relay belum diisi"}</span>`
        : st?.running
          ? `<span class="relay-status-pill ok">● Layanan jaringan lokal berjalan (port ${st.port})</span>`
          : `<span class="relay-status-pill">Memulai layanan jaringan lokal…</span>`;

    return `
      <div class="modal-backdrop" id="modal-backdrop">
        <div class="${modalBoxCls}" style="max-width:560px">
          <div class="modal-head">
            <span>${ICO.phone} Relay Ponsel · Muse Relay</span>
            <button class="icon-op" id="btn-close-modal">${ICO.close}</button>
          </div>
          <div class="modal-body" style="gap:14px">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:12px">
              <div>
                <div style="font-weight:650;font-size:14px">Aktifkan koneksi jarak jauh dari ponsel</div>
                <div class="hint-text">Saat komputer tetap menyala, pindai QR dengan browser ponsel untuk mengontrol semua akun Muse dan obrolan grup seperti aplikasi</div>
              </div>
              <button class="btn sm ${cfg.enabled ? "primary" : ""}" id="btn-relay-toggle">
                ${cfg.enabled ? "Aktif · klik untuk menonaktifkan" : "Aktifkan Sekarang"}
              </button>
            </div>

            <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">
              <div class="seg-group">
                <button class="seg-btn ${rm.tab === "lan" ? "active" : ""}" id="btn-relay-tab-lan">Koneksi langsung jaringan lokal / Tailscale</button>
                <button class="seg-btn ${rm.tab === "remote" ? "active" : ""}" id="btn-relay-tab-remote">Relay terenkripsi internet publik (4G/5G)</button>
              </div>
              ${statusBadge}
            </div>

            ${st?.error ? `<div class="msg-err">${esc(st.error)}</div>` : ""}

            ${
              rm.tab === "lan"
                ? `
              ${
                cfg.enabled && activeLanPairUrl
                  ? `
                <div class="relay-qr-wrap">
                  <div class="relay-qr-box">${makeQrSvg(activeLanPairUrl)}</div>
                  <div class="relay-qr-info">
                    <div style="font-weight:650;font-size:13.5px">Pindai dengan kamera ponsel untuk langsung memakai (dapat ditambahkan ke layar utama)</div>
                    ${
                      lanUrls.length > 1
                        ? `<div class="field" style="margin:0">
                            <select id="m-relay-lan-select" class="input" style="padding:5px 8px;font-size:12px">
                              ${lanUrls
                               .map(
                                  (u, i) =>
                                    `<option value="${i}" ${i === safeIdx ? "selected" : ""}>${esc(u)}${u.includes("100.") ? " (Tailscale)" : ""}</option>`
                                )
                               .join("")}
                            </select>
                          </div>`
                        : ""
                    }
                    <div class="relay-url-box">${esc(activeLanPairUrl)}</div>
                    <div style="display:flex;gap:8px;flex-wrap:wrap">
                      <button class="btn sm primary" id="btn-copy-lan-pair">Salin Tautan Pairing</button>
                      <button class="btn sm" id="btn-open-lan-preview">Pratinjau di Browser Komputer Ini</button>
                    </div>
                  </div>
                </div>
              `
                  : `<div class="hint-text" style="padding:18px;text-align:center;background:var(--panel-subtle);border-radius:12px">Setelah mengklik “Aktifkan Sekarang” di atas, kode QR pairing jaringan lokal / Tailscale akan dibuat otomatis.</div>`
              }
              <div class="field" style="display:flex;flex-direction:row;align-items:center;gap:10px;margin:0">
                <label style="margin:0;white-space:nowrap">Port listen</label>
                <input id="m-relay-port" class="input" type="number" min="1024" max="65535" value="${esc(rm.portInput)}" style="width:110px" />
                <button class="btn sm" id="btn-save-relay-port">Terapkan Port</button>
                <span class="hint-text">Ponsel harus berada di Wi-Fi yang sama dengan komputer atau jaringan virtual Tailscale</span></div><div class="msg-err">⚠️ Keamanan: relay LAN memakai HTTP tanpa enkripsi — token pairing & isi chat bisa disadap di jaringan yang sama. Hanya aktifkan di Wi-Fi rumah tepercaya atau Tailscale, dan jangan bagikan QR/link pairing.</div><div style="display:none">
              </div>
            `
                : `
              <div class="field" style="margin:0">
                <label>Alamat relay Cloudflare Worker (enkripsi ujung-ke-ujung AES-256-GCM, server tidak dapat melihat teks asli)</label>
                <div style="display:flex;gap:8px;flex-wrap:wrap">
                  <input id="m-relay-url" class="input mono" value="${esc(rm.relayUrlInput)}" placeholder="Mis.: wss://muse-hub-relay.your-name.workers.dev" style="flex:1;min-width:220px" />
                  <button class="btn sm" id="btn-test-relay-url" ${rm.testing ? "disabled" : ""}>${rm.testing ? "Memeriksa…" : "Tes Relay"}</button>
                  <button class="btn sm primary" id="btn-save-relay-url" ${rm.testing ? "disabled" : ""}>Simpan & Hubungkan</button>
                </div>
                <div class="hint-text">
                  Buat sendiri gratis (100 ribu permintaan gratis per hari, mendukung tempel langsung https:// atau wss://):
                  <a href="#" data-open-url="https://github.com/henset11/muse-hub/tree/main/relay-worker">Lihat panduan deploy 1 menit</a>
                </div>
              </div>

              ${
                rm.diagResult
                  ? `<div class="relay-diag-card ${rm.diagResult.ok ? "ok" : "err"}">
                      <div class="relay-diag-head">
                        <span>${rm.diagResult.ok ? "✅" : "❌"} ${esc(rm.diagResult.summary)}</span>
                      </div>
                      <div class="relay-diag-steps">
                        ${rm.diagResult.steps
                         .map(
                            (step) => `
                            <div class="relay-diag-step ${step.ok ? "ok" : "err"}">
                              <span class="relay-diag-dot">${step.ok ? "✓" : "✕"}</span>
                              <span class="relay-diag-lbl">${esc(step.label)}</span>
                              <span class="relay-diag-det">${esc(step.detail)}</span>
                            </div>`
                          )
                         .join("")}
                      </div>
                      ${rm.diagResult.hint ? `<div class="relay-diag-hint">💡 ${esc(rm.diagResult.hint)}</div>` : ""}
                    </div>`
                  : ""
              }

              <div class="relay-trouble-box">
                <button class="relay-trouble-toggle" id="btn-toggle-troubleshoot" type="button">
                  <span>🔧 Error deploy / tidak yakin sudah beres? Tempel output terminal untuk diagnosis sekali klik</span>
                  <span>${rm.troubleshootOpen ? "▴" : "▾"}</span>
                </button>
                ${
                  rm.troubleshootOpen
                    ? `<div class="relay-trouble-body">
                        <textarea id="m-relay-troubleshoot" class="input textarea mono" rows="3" placeholder="Tempel seluruh pesan error terminal (mis. ✘ [ERROR]...) atau URL yang dicetak setelah deploy di sini…">${esc(rm.troubleshootInput || "")}</textarea>
                        <div style="display:flex;gap:8px;align-items:center;justify-content:space-between;flex-wrap:wrap">
                          <span class="hint-text">Mengenali error deploy umum secara otomatis, atau mengekstrak URL dan menguji konektivitasnya</span>
                          <button class="btn sm primary" id="btn-run-troubleshoot" ${rm.testing ? "disabled" : ""}>Diagnosis Sekarang</button>
                        </div>
                        ${
                          rm.troubleshootOutcome
                            ? `<div class="relay-diag-card ${rm.troubleshootOutcome.status}">
                                <div class="relay-diag-head">${
                                  rm.troubleshootOutcome.status === "ok"
                                    ? "✅"
                                    : rm.troubleshootOutcome.status === "warn"
                                      ? "⚠️"
                                      : "❌"
                                } ${esc(rm.troubleshootOutcome.title)}</div>
                                <div class="relay-diag-hint" style="margin-top:4px"><strong>Penyebab: </strong>${esc(rm.troubleshootOutcome.reason)}</div>
                                <div class="relay-diag-hint" style="margin-top:4px"><strong>Solusi: </strong>${esc(rm.troubleshootOutcome.solution)}</div>
                                ${
                                  rm.troubleshootOutcome.fixCommand
                                    ? `<div class="relay-cmd-row">
                                        <code>${esc(rm.troubleshootOutcome.fixCommand)}</code>
                                        <button class="btn sm" id="btn-copy-fix-cmd" data-cmd="${esc(rm.troubleshootOutcome.fixCommand)}">Salin Perintah</button>
                                      </div>`
                                    : ""
                                }
                              </div>`
                            : ""
                        }
                      </div>`
                    : ""
                }
              </div>
              ${
                cfg.enabled && remotePairUrl
                  ? `
                <div class="relay-qr-wrap">
                  <div class="relay-qr-box">${makeQrSvg(remotePairUrl)}</div>
                  <div class="relay-qr-info">
                    <div style="font-weight:650;font-size:13.5px">Kode pairing terenkripsi ujung-ke-ujung internet 4G / 5G</div>
                    <div class="hint-text">Kunci enkripsi hanya disimpan di kode QR dan perangkat lokal; server relay hanya meneruskan teks terenkripsi.</div>
                    <div class="relay-url-box">${esc(remotePairUrl)}</div>
                    <div style="display:flex;gap:8px;flex-wrap:wrap">
                      <button class="btn sm primary" id="btn-copy-remote-pair">Salin Tautan Pairing Internet</button>
                    </div>
                  </div>
                </div>
              `
                  : `<div class="hint-text" style="padding:16px;text-align:center;background:var(--panel-subtle);border-radius:12px">Setelah alamat relay Cloudflare Worker diisi dan layanan diaktifkan, kode QR pairing terenkripsi ujung-ke-ujung untuk internet akan dibuat di sini.</div>`
              }
            `
            }
          </div>
          <div class="modal-foot" style="justify-content:space-between">
            <button class="btn sm" id="btn-reset-relay-secrets" title="Segera batalkan kode QR lama dan ponsel yang sudah ter-pairing">Atur Ulang Kunci Pairing</button>
            <button class="btn primary" id="btn-cancel-modal">Selesai</button>
          </div>
        </div>
      </div>
    `;
  }

  if (modal.kind === "downloads") {
    const items = snapshot.downloads || [];
    const hasFinished = items.some((d) => d.status !== "downloading");
    const rowsHtml =
      items.length === 0
        ? `<div class="hint-text" style="padding:20px 0;text-align:center">Belum ada riwayat unduhan</div>`
        : items
           .map((d) => {
              const isDl = d.status === "downloading";
              const isDone = d.status === "done";
              const isErr = d.status === "error";
              const hasTot = (d.totalBytes || 0) > 0;
              const pct = hasTot ? Math.min(100, Math.round((d.receivedBytes / d.totalBytes) * 100)) : 0;
              const meta = isDl
                ? hasTot
                  ? `${formatDownloadSize(d.receivedBytes)} / ${formatDownloadSize(d.totalBytes)} (${pct}%)`
                  : `${formatDownloadSize(d.receivedBytes)} · Mengunduh…`
                : isDone
                  ? `Tersimpan · ${formatDownloadSize(d.totalBytes || d.receivedBytes)}`
                  : isErr
                    ? `Unduhan gagal: ${d.error || "error tidak diketahui"}`
                    : "Dibatalkan";
              return `
                <div class="dl-modal-item" data-dl-item-id="${esc(d.id)}">
                  <div class="dl-modal-item-top">
                    <div class="dl-modal-item-info">
                      <div class="dl-modal-item-name" title="${esc(d.filename)}">${esc(d.filename)}</div>
                      <div class="dl-modal-item-meta ${isErr ? "danger" : ""}" data-dl-item-meta="${esc(d.id)}">${esc(meta)}</div>
                    </div>
                    <div class="dl-modal-item-ops">
                      ${
                        isDl
                          ? `<button class="btn xs" data-cancel-download="${esc(d.id)}">Batal</button>`
                          : isDone
                            ? `<button class="btn xs primary" data-reveal-download="${esc(d.path)}">${revealInFolderLabel()}</button>`
                            : ""
                      }
                    </div>
                  </div>
                  ${
                    isDl
                      ? `<div class="quota-bar"><div class="quota-fill ${hasTot ? "" : "syncing"}" data-dl-item-bar="${esc(d.id)}" style="width:${hasTot ? pct : 36}%"></div></div>`
                      : ""
                  }
                </div>
              `;
            })
           .join("");

    return `
      <div class="modal-backdrop" id="modal-backdrop">
        <div class="${modalBoxCls}">
          <div class="modal-head">
            <span>Manajemen Unduhan · disimpan ke folder “Unduhan”</span>
            <button class="icon-op" id="btn-close-modal">${ICO.close}</button>
          </div>
          <div class="modal-body">
            <div class="dl-modal-list">${rowsHtml}</div>
          </div>
          <div class="modal-foot">
            ${hasFinished ? `<button class="btn" id="btn-clear-downloads">Bersihkan yang Selesai</button>` : ""}
            <button class="btn" id="btn-open-downloads-dir">Buka Folder Unduhan</button>
            <button class="btn primary" id="btn-cancel-modal">Tutup</button>
          </div>
        </div>
      </div>
    `;
  }

  if (modal.kind === "update") {
    const upd = snapshot.updateState;
    const isBusy = upd?.status === "downloading" || upd?.status === "installing" || upd?.status === "checking";
    const pct = Math.round((upd?.progress || 0) * 100);
    return `
      <div class="modal-backdrop" id="modal-backdrop">
        <div class="${modalBoxCls}">
          <div class="modal-head">
            <span>Pembaruan Perangkat Lunak · Muse Hub</span>
            <button class="icon-op" id="btn-close-modal">${ICO.close}</button>
          </div>
          <div class="modal-body">
            <div class="field-row" style="flex-wrap:wrap">
              <span class="badge muted">Saat ini v${esc(snapshot.appVersion)}</span>
              ${
                upd?.latestVersion
                  ? `${ICO.arrowRight}<span class="badge ${upd.hasUpdate ? "" : "ok"}">Terbaru v${esc(upd.latestVersion)}</span>`
                  : ""
              }
              ${upd?.assetSize ? `<span class="hint-text">Paket instalasi sekitar ${esc(formatBytes(upd.assetSize))}</span>` : ""}
            </div>
            ${upd?.releaseTitle ? `<div style="font-weight:700;font-size:14px">${esc(upd.releaseTitle)}</div>` : ""}
            ${
              upd?.status === "downloading" || upd?.status === "installing"
                ? `<div class="update-banner">
                    <div class="quota-row"><strong data-upd-progress-msg="1">${esc(upd.message || "Memperbarui otomatis…")}</strong><span data-upd-progress-pct="1">${pct}%</span></div>
                    <div class="quota-bar"><div class="quota-fill" data-upd-progress-bar="1" style="width:${pct}%"></div></div>
                  </div>`
                : upd?.status === "error"
                  ? `<div class="update-error-banner">
                      <strong>⚠️ Pembaruan otomatis gagal (belum restart)</strong>
                      <div>${esc(upd.message || "Koneksi jaringan terputus, unduhan belum selesai")}</div>
                      <div class="err-tip">Mengklik “Coba Lagi Pembaruan Otomatis” di bawah akan mencoba lagi melalui kanal kompatibilitas; bila jaringan masih terbatas, klik “Ke GitHub” untuk mengunduh paket instalasi secara manual dan memasangnya menimpa yang lama.</div>
                    </div>`
                  : `<div class="hint-text">${esc(upd?.message || "")}</div>`
            }
            ${
              upd?.releaseNotes
                ? `<div class="release-notes-box">${esc(upd.releaseNotes)}</div>`
                : ""
            }
          </div>
          <div class="modal-foot">
            ${
              upd?.releaseUrl
                ? `<button class="btn" id="btn-open-release-url">Ke GitHub</button>`
                : ""
            }
            ${
              upd?.hasUpdate && upd.downloadUrl
                ? `<button class="btn" id="btn-dismiss-update-later" ${isBusy ? "disabled" : ""}>Nanti Saja</button>
                   <button class="btn primary" id="btn-install-update-now" ${isBusy ? "disabled" : ""}>${ICO.download} ${isBusy ? "Sedang memperbarui…" : upd.status === "error" ? "Coba Lagi Pembaruan Otomatis" : "Perbarui Otomatis & Restart Sekarang"}</button>`
                : `<button class="btn" id="btn-modal-recheck" ${isBusy ? "disabled" : ""}>${ICO.refresh} Periksa Ulang</button>
                   <button class="btn primary" id="btn-cancel-modal">Mengerti</button>`
            }
          </div>
        </div>
      </div>
    `;
  }

  if (modal.kind === "account") {
    return `
      <div class="modal-backdrop" id="modal-backdrop">
        <div class="modal-box">
          <div class="modal-head">
            <span>${modal.editingId ? t("accountSettings", languagePref) : t("loginMuseTitle", languagePref)}</span>
            <button class="icon-op" id="btn-close-modal">${ICO.close}</button>
          </div>
          <div class="modal-body">
            ${modal.editingId ? "" : `<div class="hint-text">${t("loginMuseHint", languagePref)}</div>`}
            <div class="field">
              <label>Nama akun / nama catatan (kosongkan untuk mengenali email otomatis)</label>
              <input id="m-acc-alias" class="input" placeholder="Mis. Muse utama / work@gmail.com" value="${esc(modal.alias)}" />
            </div>
            ${modal.editingId ? `
            <div class="field">
              <label>Email terkait login (terkunci otomatis setelah diubah, tidak akan ditimpa email kirim/terima yang terikat di Muse)</label>
              <input id="m-acc-email" class="input" placeholder="Kosongkan untuk mengenali ulang otomatis dari Pusat Akun Meta" value="${esc(modal.email)}" />
            </div>` : ""}
            <div class="field">
              <label>Catatan (opsional)</label>
              <input id="m-acc-note" class="input" placeholder="Mis.: langganan Plus / akun cadangan" value="${esc(modal.note)}" />
            </div>
            <div class="field">
              <label>Tag grup (opsional, pisahkan beberapa tag dengan koma)</label>
              <input id="m-acc-tags" class="input" placeholder="Mis.: utama, riset, cadangan gratis" value="${esc(modal.tags)}" />
            </div>
            <div class="field">
              <label>Proxy khusus (opsional, mendukung HTTP / SOCKS5, mis. http://127.0.0.1:7890)</label>
              <div class="field-row">
                <input id="m-acc-proxy" class="input" placeholder="Kosongkan untuk mengikuti proxy sistem" value="${esc(modal.proxyUrl)}" />
                <button class="btn sm" id="btn-test-proxy">Tes Koneksi</button>
              </div>
              ${modal.proxyTestMsg ? `<div class="hint-text">${esc(modal.proxyTestMsg)}</div>` : ""}
            </div>
            <div class="field">
              <label>Zona waktu kustom (opsional, mis. America/Los_Angeles, Asia/Jakarta)</label>
              <input id="m-acc-tz" class="input" placeholder="Kosongkan untuk mengikuti zona waktu sistem" value="${esc(modal.timezone)}" />
            </div>
            <details class="advanced-options" id="m-acc-advanced" ${modal.advancedOpen || modal.cookieText ? "open" : ""}>
              <summary>${t("advancedOptions", languagePref)}</summary>
              <div class="field">
                <label>${t("cookieImportLabel", languagePref)}</label>
                <textarea id="m-acc-cookie" class="textarea mono" rows="4" placeholder="Tempel Cookie muse.ai (dan opsional meta.com); sistem menyaring domain lain secara otomatis…">${esc(modal.cookieText)}</textarea>
                <div class="hint-text">${t("cookieImportHint", languagePref)}</div>
              </div>
            </details>
          </div>
          <div class="modal-foot">
            <button class="btn" id="btn-cancel-modal">Batal</button>
            <button class="btn primary" id="btn-submit-account">${modal.editingId ? "Simpan Perubahan" : t("createAndLogin", languagePref)}</button>
          </div>
        </div>
      </div>
    `;
  }

  if (modal.kind === "quick_prompts") {
    const prompts = snapshot.quickPrompts || [];
    return `
      <div class="modal-backdrop" id="modal-backdrop">
        <div class="modal-box">
          <div class="modal-head">
            <span>Kelola Prompt Cepat</span>
            <button class="icon-op" id="btn-close-modal">${ICO.close}</button>
          </div>
          <div class="modal-body">
            <div class="prompt-manage-list">
              ${
                prompts.length === 0
                  ? `<div class="hint-text">Belum ada prompt cepat; tambahkan di bawah.</div>`
                  : prompts
                     .map(
                        (qp) => `
                          <div class="prompt-manage-item">
                            <div style="min-width:0;flex:1">
                              <strong style="font-size:12.5px">${esc(qp.label)}</strong>
                              <div class="hint-text" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(qp.content)}</div>
                            </div>
                            <button class="icon-op" data-edit-prompt="${esc(qp.id)}" title="Edit">${ICO.edit}</button>
                            <button class="icon-op danger" data-delete-prompt="${esc(qp.id)}" title="Hapus">${ICO.trash}</button>
                          </div>
                        `
                      )
                     .join("")
              }
            </div>
            <div class="divider-h"></div>
            <div class="field">
              <label>${modal.editingId ? "Edit nama prompt" : "Nama prompt baru"}</label>
              <input id="m-qp-label" class="input" placeholder="Mis.: terjemahkan ke Inggris / buat laporan mingguan" value="${esc(modal.label)}" />
            </div>
            <div class="field">
              <label>Isi prompt (klik kapsul untuk mengisi kotak input Muse, Shift+klik untuk langsung mengirim)</label>
              <textarea id="m-qp-content" class="textarea" rows="3" placeholder="Masukkan prompt lengkap…">${esc(modal.content)}</textarea>
            </div>
          </div>
          <div class="modal-foot">
            <button class="btn" id="btn-cancel-modal">Tutup</button>
            <button class="btn primary" id="btn-submit-prompt">${modal.editingId ? "Simpan Perubahan" : "Tambah Prompt"}</button>
          </div>
        </div>
      </div>
    `;
  }

  if (modal.kind === "workspace") {
    const m = modal;
    const accountOpts = [
      `<option value="" ${m.accountId ? "" : "selected"}>${esc(t("wsNone", languagePref))}</option>`,
      ...snapshot.accounts.map(
        (a) =>
          `<option value="${esc(a.id)}" ${m.accountId === a.id ? "selected" : ""}>${esc(a.alias)}</option>`
      ),
    ].join("");
    const groupOpts = [
      `<option value="" ${m.groupId ? "" : "selected"}>${esc(t("wsNone", languagePref))}</option>`,
      ...snapshot.groupChats.map(
        (g) =>
          `<option value="${esc(g.id)}" ${m.groupId === g.id ? "selected" : ""}>${esc(g.name)}</option>`
      ),
    ].join("");
    const sectionOpts = (["accounts", "groups", "skills_plugins", "sync", "settings"] as AppSection[])
      .map(
        (sec) =>
          `<option value="${sec}" ${m.section === sec ? "selected" : ""}>${esc(workspaceSectionLabel(sec))}</option>`
      )
      .join("");
    const iconOpts = WORKSPACE_ICONS.map(
      (ic) =>
        `<button type="button" class="ws-icon-opt ${normalizeWorkspaceIcon(m.icon) === ic ? "selected" : ""}" data-ws-icon="${ic}" title="${esc(t("wsIcon", languagePref))}">${ic}</button>`
    ).join("");
    const skillChecks =
      globalSkills().length === 0
        ? `<div class="hint-text">${esc(t("wsSkillsEmpty", languagePref))}</div>`
        : globalSkills()
            .map(
              (sk) => `
              <label class="member-check-item">
                <input type="checkbox" data-ws-skill="${esc(sk.id)}" ${m.skillIds.includes(sk.id) ? "checked" : ""} />
                <span>${esc(sk.name)}</span>
                <span class="badge muted">/${esc(sk.slug)}</span>
              </label>`
            )
            .join("");
    const promptChecks =
      (snapshot.quickPrompts || []).length === 0
        ? `<div class="hint-text">${esc(t("wsQuickPromptsEmpty", languagePref))}</div>`
        : (snapshot.quickPrompts || [])
            .map(
              (qp) => `
              <label class="member-check-item">
                <input type="checkbox" data-ws-prompt="${esc(qp.id)}" ${m.quickPromptIds.includes(qp.id) ? "checked" : ""} />
                <span>${esc(qp.label)}</span>
              </label>`
            )
            .join("");
    return `
      <div class="modal-backdrop" id="modal-backdrop">
        <div class="modal-box">
          <div class="modal-head">
            <span>${esc(m.editingId ? t("wsEdit", languagePref) : t("wsNew", languagePref))} — ${esc(t("wsTitle", languagePref))}</span>
            <button class="icon-op" id="btn-close-modal">${ICO.close}</button>
          </div>
          <div class="modal-body">
            <div class="hint-text">${esc(t("wsHint", languagePref))}</div>
            <div class="field">
              <label>${esc(t("wsName", languagePref))}</label>
              <input id="m-ws-name" class="input" maxlength="${WORKSPACE_NAME_MAX}" placeholder="Mis.: KelasPaham / Kota Belajar / Logo" value="${esc(m.name)}" />
            </div>
            <div class="field">
              <label>${esc(t("wsAccount", languagePref))}</label>
              <select id="m-ws-account" class="select">${accountOpts}</select>
            </div>
            <div class="field">
              <label>${esc(t("wsGroup", languagePref))}</label>
              <select id="m-ws-group" class="select">${groupOpts}</select>
            </div>
            <div class="field">
              <label>${esc(t("wsSection", languagePref))}</label>
              <select id="m-ws-section" class="select">${sectionOpts}</select>
            </div>
            <div class="field">
              <label>${esc(t("wsIcon", languagePref))}</label>
              <div class="ws-icon-row" id="m-ws-icons">${iconOpts}</div>
            </div>
            <div class="field">
              <label>${esc(t("wsSkills", languagePref))}</label>
              <div class="member-check-list ws-check-list">${skillChecks}</div>
              <label class="member-check-item ws-apply-row">
                <input type="checkbox" class="switch" id="m-ws-apply-skills" ${m.applySkills ? "checked" : ""} />
                <span>${esc(t("wsApplySkills", languagePref))}</span>
              </label>
              <div class="hint-text">${esc(t("wsApplySkillsHint", languagePref))}</div>
            </div>
            <div class="field">
              <label>${esc(t("wsQuickPrompts", languagePref))}</label>
              <div class="member-check-list ws-check-list">${promptChecks}</div>
              <div class="hint-text">${esc(t("wsQuickPromptsHint", languagePref))}</div>
            </div>
            <div class="field">
              <label>${esc(t("wsProjectUrl", languagePref))}</label>
              <input id="m-ws-url" class="input" maxlength="${WORKSPACE_URL_MAX}" placeholder="https://github.com/…/kelas-paham" value="${esc(m.projectUrl)}" />
            </div>
            <div class="field">
              <label>${esc(t("wsFolderPath", languagePref))}</label>
              <input id="m-ws-folder" class="input" maxlength="${WORKSPACE_FOLDER_MAX}" placeholder="C:\\Proyek\\KelasPaham" value="${esc(m.folderPath)}" />
            </div>
            <div class="field">
              <label>${esc(t("wsNote", languagePref))}</label>
              <textarea id="m-ws-note" class="textarea" rows="2" maxlength="${WORKSPACE_NOTE_MAX}" placeholder="Mis.: fokus rapor &amp; rombel">${esc(m.note)}</textarea>
            </div>
          </div>
          <div class="modal-foot">
            <button class="btn" id="btn-cancel-modal">${esc(t("wsCancel", languagePref))}</button>
            <button class="btn primary" id="btn-submit-workspace">${esc(t("wsSave", languagePref))}</button>
          </div>
        </div>
      </div>
    `;
  }

  if (modal.kind === "group") {
    const allCandidates: Array<{ key: MemberKey; label: string; tag: string }> = [
     ...snapshot.accounts.map((a) => ({
        key: { kind: "muse" as const, id: a.id },
        label: a.alias,
        tag: "Muse",
      })),
     ...snapshot.externalAgents.map((e) => ({
        key: { kind: (e.kind === "openai_api" ? "api" : "cli") as MemberKind, id: e.id },
        label: e.name,
        tag: e.kind === "openai_api" ? "API" : "CLI",
      })),
    ];

    return `
      <div class="modal-backdrop" id="modal-backdrop">
        <div class="modal-box">
          <div class="modal-head">
            <span>${modal.editingId ? "Edit Obrolan Grup" : "Obrolan Grup Baru"}</span>
            <button class="icon-op" id="btn-close-modal">${ICO.close}</button>
          </div>
          <div class="modal-body">
            <div class="field">
              <label>Nama obrolan grup</label>
              <input id="m-grp-name" class="input" placeholder="Mis.: grup review arsitektur / grup diskusi Muse" value="${esc(modal.name)}" />
            </div>
            <div class="field">
              <label>Pilih anggota grup (dapat memilih beberapa akun Muse dan Agent API/CLI eksternal)</label>
              <div class="member-check-list">
                ${
                  allCandidates.length === 0
                    ? `<div class="hint-text">Belum ada akun atau Agent eksternal yang dapat dipilih; tambahkan dulu.</div>`
                    : allCandidates
                       .map((c) => {
                          const mid = memberId(c.key);
                          const checked = modal!.kind === "group" && modal!.members.some((m) => memberId(m) === mid);
                          return `
                            <label class="member-check-item">
                              <input type="checkbox" data-grp-member="${esc(mid)}" ${checked ? "checked" : ""} />
                              <span>${esc(c.label)}</span>
                              <span class="badge muted">${c.tag}</span>
                            </label>
                          `;
                        })
                       .join("")
                }
              </div>
            </div>
          </div>
          <div class="modal-foot">
            <button class="btn" id="btn-cancel-modal">Batal</button>
            <button class="btn primary" id="btn-submit-group">Simpan Obrolan Grup</button>
          </div>
        </div>
      </div>
    `;
  }

  if (modal.kind === "external_agents") {
    const existingHtml =
      snapshot.externalAgents.length === 0
        ? `<div class="hint-text">Belum ada Agent API eksternal atau CLI yang ditambahkan.</div>`
        : snapshot.externalAgents
           .map(
              (e) => `
            <div class="field-row" style="padding:7px 10px;border:1px solid var(--border);border-radius:9px;background:var(--panel-subtle)">
              <span class="badge">${e.kind === "openai_api" ? "API" : "CLI"}</span>
              <strong style="flex:1">${esc(e.name)}</strong>
              <span class="hint-text">${esc(e.kind === "openai_api" ? e.model : `${e.command} ${e.args.join(" ")}`)}</span>
              <button class="icon-op danger" data-del-ext="${esc(e.id)}" title="Hapus">${ICO.trash}</button>
            </div>
          `
            )
           .join("");

    return `
      <div class="modal-backdrop" id="modal-backdrop">
        <div class="modal-box">
          <div class="modal-head">
            <span>Manajemen Agent API Eksternal / CLI Lokal</span>
            <button class="icon-op" id="btn-close-modal">${ICO.close}</button>
          </div>
          <div class="modal-body">
            <div style="display:flex;flex-direction:column;gap:6px">${existingHtml}</div>
            <div class="divider-h"></div>
            <div class="field-row" style="flex-wrap:wrap">
              <span style="font-size:12px;font-weight:600">Isi cepat:</span>
              <button class="btn xs" data-ext-preset="openai">OpenAI</button>
              <button class="btn xs" data-ext-preset="deepseek">DeepSeek</button>
              <button class="btn xs" data-ext-preset="ollama">Ollama Lokal</button>
              <button class="btn xs" data-ext-preset="claude">Claude CLI</button>
              <button class="btn xs" data-ext-preset="codex">Codex CLI</button>
            </div>
            <div class="field-row">
              <div class="field" style="flex:1">
                <label>Jenis</label>
                <select id="m-ext-kind" class="select">
                  <option value="openai_api" ${modal.agentKind === "openai_api" ? "selected" : ""}>API Kompatibel OpenAI</option>
                  <option value="local_cli" ${modal.agentKind === "local_cli" ? "selected" : ""}>Alat CLI Lokal</option>
                </select>
              </div>
              <div class="field" style="flex:1">
                <label>Nama anggota</label>
                <input id="m-ext-name" class="input" value="${esc(modal.name)}" placeholder="Mis. DeepSeek / Claude-Code" />
              </div>
            </div>
            ${
              modal.agentKind === "openai_api"
                ? `
              <div class="field">
                <label>API Base URL</label>
                <input id="m-ext-url" class="input" value="${esc(modal.baseUrl)}" placeholder="https://api.openai.com/v1" />
              </div>
              <div class="field-row">
                <div class="field" style="flex:1">
                  <label>Model</label>
                  <input id="m-ext-model" class="input" value="${esc(modal.model)}" placeholder="gpt-4o / deepseek-chat" />
                </div>
                <div class="field" style="flex:1">
                  <label>API Key</label>
                  <input id="m-ext-key" class="input" type="password" value="${esc(modal.apiKey)}" placeholder="sk-..." />
                </div>
              </div>
            `
                : `
              <div class="field-row">
                <div class="field" style="flex:1">
                  <label>Perintah CLI</label>
                  <input id="m-ext-cmd" class="input" value="${esc(modal.command)}" placeholder="claude / codex" />
                </div>
                <div class="field" style="flex:1">
                  <label>Argumen (dipisahkan spasi, dapat memakai {prompt})</label>
                  <input id="m-ext-args" class="input" value="${esc(modal.args)}" placeholder="-p atau exec {prompt}" />
                </div>
              </div>
              <div class="field">
                <label>Folder kerja (opsional)</label>
                <input id="m-ext-workdir" class="input" value="${esc(modal.workdir)}" placeholder="/path/to/project" />
              </div>
            `
            }
          </div>
          <div class="modal-foot">
            <button class="btn" id="btn-cancel-modal">Tutup</button>
            <button class="btn primary" id="btn-submit-ext">${ICO.plus} Tambah Anggota</button>
          </div>
        </div>
      </div>
    `;
  }

  if (modal.kind === "group_knowledge") {
    const gkModal = modal;
    const g = snapshot.groupChats.find((x) => x.id === gkModal.groupId) || getActiveGroup();
    const tabContent =
      gkModal.tab === "context"
        ? `
          <div class="field">
            <label>Konteks latar bersama (disinkronkan otomatis ke semua anggota grup)</label>
            <textarea id="m-gk-ctx" class="textarea" rows="8" placeholder="Masukkan latar proyek, batasan tujuan, atau kesimpulan diskusi yang sudah disimpan…">${esc(gkModal.sharedContext)}</textarea>
          </div>
        `
        : gkModal.tab === "skills"
          ? `
            <div class="field-row" style="flex-wrap:wrap">
              <span style="font-size:12px;font-weight:600">Impor sekali klik dari pustaka Skill global:</span>
              ${snapshot.skills
               .map((sk) => {
                  const added = gkModal.sharedSkills.some((s) => s.name === sk.name);
                  return `<button class="btn xs" data-gk-import-skill="${esc(sk.id)}" ${added ? "disabled" : ""}>${added ? "✓" : "+"} ${esc(sk.name)}</button>`;
                })
               .join("")}
            </div>
            <div style="display:flex;flex-direction:column;gap:8px">
              ${
                gkModal.sharedSkills.length === 0
                  ? `<div class="hint-text">Grup ini belum memasang Skill; klik tombol di atas untuk mengimpor dari pustaka Skill.</div>`
                  : gkModal.sharedSkills
                     .map(
                        (s, idx) => `
                      <div class="panel-card" style="padding:11px">
                        <div class="panel-card-head">
                          <label class="field-row">
                            <input type="checkbox" class="switch" data-gk-toggle-skill="${idx}" ${s.enabled ? "checked" : ""} />
                            <strong>${esc(s.name)}</strong>
                          </label>
                          <button class="icon-op danger" data-gk-del-skill="${idx}" title="Hapus">${ICO.trash}</button>
                        </div>
                        <div class="hint-text">${esc(s.content.slice(0, 140))}</div>
                      </div>
                    `
                      )
                     .join("")
              }
            </div>
          `
          : `
            <div style="display:flex;flex-direction:column;gap:8px">
              ${(g?.members || [])
               .map((m) => {
                  const mid = memberId(m);
                  return `
                    <div class="field">
                      <label>${esc(resolveMemberName(m))}</label>
                      <input class="input" data-gk-role="${esc(mid)}" placeholder="Mis.: arsitek senior / auditor keamanan / manajer produk" value="${esc(gkModal.memberRoles[mid] || "")}" />
                    </div>
                  `;
                })
               .join("")}
            </div>
          `;

    return `
      <div class="modal-backdrop" id="modal-backdrop">
        <div class="modal-box">
          <div class="modal-head">
            <span>Basis Pengetahuan, Skill & Peran Grup</span>
            <button class="icon-op" id="btn-close-modal">${ICO.close}</button>
          </div>
          <div class="modal-body">
            <div class="tabs-row">
              <button class="btn sm ${gkModal.tab === "context" ? "primary" : ""}" data-gk-tab="context">Konteks Bersama</button>
              <button class="btn sm ${gkModal.tab === "skills" ? "primary" : ""}" data-gk-tab="skills">Skill Grup (${gkModal.sharedSkills.filter((s) => s.enabled).length})</button>
              <button class="btn sm ${gkModal.tab === "roles" ? "primary" : ""}" data-gk-tab="roles">Peran Anggota</button>
            </div>
            ${tabContent}
          </div>
          <div class="modal-foot">
            <button class="btn" id="btn-cancel-modal">Batal</button>
            <button class="btn primary" id="btn-submit-gk">Simpan Konfigurasi</button>
          </div>
        </div>
      </div>
    `;
  }

  if (modal.kind === "skill_editor") {
    return `
      <div class="modal-backdrop" id="modal-backdrop">
        <div class="modal-box">
          <div class="modal-head">
            <span>${modal.editingId ? "Edit Skill" : "Skill Kustom Baru"}</span>
            <button class="icon-op" id="btn-close-modal">${ICO.close}</button>
          </div>
          <div class="modal-body">
            <div class="field-row">
              <div class="field" style="flex:1">
                <label>Nama Skill</label>
                <input id="m-sk-name" class="input" placeholder="Mis.: review keamanan kode" value="${esc(modal.name)}" />
              </div>
              <div class="field" style="flex:1">
                <label>Kata pemicu Slash (/slug)</label>
                <input id="m-sk-slug" class="input" placeholder="Mis.: sec-review" value="${esc(modal.slug)}" />
              </div>
            </div>
            <div class="field-row">
              <div class="field" style="flex:1">
                <label>Kategori</label>
                <input id="m-sk-cat" class="input" placeholder="Teknik / Riset / Menulis" value="${esc(modal.category)}" />
              </div>
              <div class="field" style="flex:1">
                <label>Cakupan berlaku</label>
                <select id="m-sk-scope" class="select">
                  <option value="global" ${modal.scope === "global" ? "selected" : ""}>Global (obrolan Muse + obrolan grup)</option>
                  <option value="muse_chat" ${modal.scope === "muse_chat" ? "selected" : ""}>Hanya obrolan Muse</option>
                  <option value="group_chat" ${modal.scope === "group_chat" ? "selected" : ""}>Hanya obrolan grup</option>
                </select>
              </div>
            </div>
            <div class="field">
              <label>Deskripsi singkat</label>
              <input id="m-sk-desc" class="input" value="${esc(modal.description)}" placeholder="Jelaskan dalam satu kalimat apa yang dilakukan Skill ini" />
            </div>
            <div class="field">
              <label>Isi instruksi Skill (mendukung placeholder {{input}})</label>
              <textarea id="m-sk-content" class="textarea" rows="6" placeholder="Masukkan prompt terperinci atau instruksi alur kerja…">${esc(modal.content)}</textarea>
            </div>
          </div>
          <div class="modal-foot">
            <button class="btn" id="btn-cancel-modal">Batal</button>
            <button class="btn primary" id="btn-submit-skill">Simpan Skill</button>
          </div>
        </div>
      </div>
    `;
  }

  if (modal.kind === "plugin_install") {
    return `
      <div class="modal-backdrop" id="modal-backdrop">
        <div class="modal-box">
          <div class="modal-head">
            <span>Pasang Plugin Muse Kustom (manifes JSON)</span>
            <button class="icon-op" id="btn-close-modal">${ICO.close}</button>
          </div>
          <div class="modal-body">
            <div class="field-row">
              <span class="hint-text" style="flex:1">Mendukung deklarasi <code>customCss</code>, <code>slashCommands</code>, <code>webhooks</code>, dan <code>bundledSkills</code>.</span>
              <button class="btn xs" id="btn-fill-sample-plugin">Isi Plugin Contoh</button>
            </div>
            <textarea id="m-pl-json" class="textarea mono" rows="13" placeholder="Tempel JSON manifes plugin…">${esc(modal.rawJson)}</textarea>
          </div>
          <div class="modal-foot">
            <button class="btn" id="btn-cancel-modal">Batal</button>
            <button class="btn primary" id="btn-submit-plugin">Verifikasi & Pasang</button>
          </div>
        </div>
      </div>
    `;
  }

  if (modal.kind === "plugin_config") {
    const pcModal = modal;
    const pl = snapshot.plugins.find((p) => p.id === pcModal.pluginId);
    return `
      <div class="modal-backdrop" id="modal-backdrop">
        <div class="modal-box">
          <div class="modal-head">
            <span>Konfigurasi plugin: ${esc(pl?.name || pcModal.pluginId)}</span>
            <button class="icon-op" id="btn-close-modal">${ICO.close}</button>
          </div>
          <div class="modal-body">
            ${
              pcModal.pluginId === "builtin-auto-approve"
                ? `
              <div class="field">
                <label>Waktu cooldown klik (milidetik)</label>
                <input id="m-pc-cooldown" class="input" type="number" value="${pcModal.cooldownMs}" />
              </div>
              <div class="field">
                <label>Kata kunci berisiko tinggi tambahan yang diblokir (dipisahkan koma; bila cocok, tidak akan pernah diklik otomatis)</label>
                <input id="m-pc-danger" class="input" value="${esc(pcModal.extraDanger)}" placeholder="Mis.: drop table, lingkungan produksi, format" />
              </div>
            `
                : pcModal.pluginId === "builtin-quota-keepalive"
                  ? `
              <div class="field">
                <label>Interval pemeriksaan latar (menit, 0 berarti manual saja)</label>
                <input id="m-pc-interval" class="input" type="number" min="0" max="120" value="${pcModal.intervalMins}" />
              </div>
            `
                  : `
              <div class="field">
                <label>CSS kustom yang disisipkan ke halaman Muse</label>
                <textarea id="m-pc-css" class="textarea mono" rows="8">${esc(pcModal.customCss)}</textarea>
              </div>
            `
            }
          </div>
          <div class="modal-foot">
            <button class="btn" id="btn-cancel-modal">Batal</button>
            <button class="btn primary" id="btn-submit-plugin-cfg">Simpan Konfigurasi</button>
          </div>
        </div>
      </div>
    `;
  }

  if (modal.kind === "tasks") {
    const rows = modal.items
     .map(
        (it) => `
          <div class="panel-card" style="padding:10px 12px">
            <div class="panel-card-head" style="margin-bottom:0">
              <div style="min-width:0">
                <div class="panel-card-title" style="font-size:13px">
                  <span class="badge">${esc(it.accountAlias)}</span>
                  <span>${esc(it.title)}</span>
                </div>
                <div class="panel-card-desc">${esc(it.schedule)} · ${esc(it.status)}</div>
              </div>
              <button class="btn xs" data-task-open-acc="${esc(it.accountId)}">${t("tasksOpenAccount", languagePref)}</button>
            </div>
          </div>
        `
      )
     .join("");
    return `
      <div class="modal-backdrop" id="modal-backdrop">
        <div class="modal-box" style="max-width:560px">
          <div class="modal-head">
            <span>${ICO.calendar} ${t("tasksTitle", languagePref)}</span>
            <button class="icon-op" id="btn-close-modal">${ICO.close}</button>
          </div>
          <div class="modal-body" style="max-height:420px;overflow-y:auto">
            ${
              modal.loading
                ? `<div class="hint-text" style="padding:20px 0;text-align:center">${bi("Memindai tugas terjadwal di akun yang sudah disiapkan…", "Scanning warm accounts for scheduled tasks…")}</div>`
                : rows || `<div class="hint-text" style="padding:20px 0;text-align:center">${t("tasksEmpty", languagePref)}</div>`
            }
          </div>
          <div class="modal-foot">
            <button class="btn" id="btn-tasks-rescan" ${modal.loading ? "disabled" : ""}>${ICO.refresh} ${t("tasksRefresh", languagePref)}</button>
            <button class="btn primary" id="btn-cancel-modal">${bi("Tutup", "Close")}</button>
          </div>
        </div>
      </div>
    `;
  }

  if (modal.kind === "command_palette") {
    const q = modal.query.trim().toLowerCase();
    const accHits = snapshot.accounts.filter(
      (a) => !q || a.alias.toLowerCase().includes(q) || (a.email || "").toLowerCase().includes(q)
    );
    const actions: Array<{ id: string; label: string; hint: string }> = [
      { id: "mini", label: t("cmdMiniToggle", languagePref), hint: `${modKeyLabel()}M` },
      { id: "tasks", label: t("cmdTasksOpen", languagePref), hint: "" },
      { id: "best", label: t("cmdBestQuota", languagePref), hint: "" },
      { id: "handoff", label: t("cmdHandoff", languagePref), hint: "" },
      { id: "relay", label: t("cmdRelay", languagePref), hint: "" },
      { id: "zoom_in", label: t("cmdZoomIn", languagePref), hint: `${modKeyLabel()}+` },
      { id: "zoom_out", label: t("cmdZoomOut", languagePref), hint: `${modKeyLabel()}-` },
      { id: "zoom_reset", label: t("cmdZoomReset", languagePref), hint: `${modKeyLabel()}0` },
      { id: "theme", label: t("cmdTheme", languagePref), hint: "" },
      { id: "lang", label: t("cmdLang", languagePref), hint: "" },
     ...(privacyPin ? [{ id: "lock", label: t("cmdLock", languagePref), hint: "" }] : []),
    ].filter((a) => !q || a.label.toLowerCase().includes(q) || a.id.includes(q));
    const promptHits = filterQuickPromptsForWorkspace(snapshot.quickPrompts || [], activeWorkspace()).filter(
      (p) => !q || p.label.toLowerCase().includes(q) || p.content.toLowerCase().includes(q)
    );
    const hasAny = accHits.length > 0 || actions.length > 0 || promptHits.length > 0;
    return `
      <div class="modal-backdrop" id="modal-backdrop">
        <div class="modal-box" style="max-width:520px">
          <div class="modal-head">
            <span>${ICO.search} ${t("cmdTitle", languagePref)}</span>
            <button class="icon-op" id="btn-close-modal">${ICO.close}</button>
          </div>
          <div class="modal-body">
            <input id="cmd-palette-input" class="input" placeholder="${t("cmdPlaceholder", languagePref)}" value="${esc(modal.query)}" autofocus />
            <div class="cmd-list">
              ${
                !hasAny
                  ? `<div class="hint-text" style="padding:18px 8px;text-align:center">${t("cmdEmpty", languagePref)}</div>`
                  : `
                ${
                  accHits.length > 0
                    ? `<div class="cmd-section-label">${t("cmdSectionAccounts", languagePref)}</div>` +
                      accHits
                       .map(
                          (a, i) => `
                        <button class="cmd-item ${i === 0 ? "active" : ""}" data-cmd-acc="${esc(a.id)}">
                          <span>${esc(a.alias)}</span>
                          <span class="cmd-item-sub">${esc(a.email || a.quotaText || "")}</span>
                        </button>
                      `
                        )
                       .join("")
                    : ""
                }
                ${
                  actions.length > 0
                    ? `<div class="cmd-section-label">${t("cmdSectionActions", languagePref)}</div>` +
                      actions
                       .map(
                          (act) => `
                        <button class="cmd-item" data-cmd-action="${esc(act.id)}">
                          <span>${esc(act.label)}</span>
                          <span class="cmd-item-sub">${esc(act.hint)}</span>
                        </button>
                      `
                        )
                       .join("")
                    : ""
                }
                ${
                  promptHits.length > 0
                    ? `<div class="cmd-section-label">${t("cmdSectionPrompts", languagePref)}</div>` +
                      promptHits
                       .map(
                          (p) => `
                        <button class="cmd-item" data-cmd-prompt="${esc(p.id)}">
                          <span>${esc(p.label)}</span>
                          <span class="cmd-item-sub">${esc(p.content.slice(0, 36))}</span>
                        </button>
                      `
                        )
                       .join("")
                    : ""
                }
              `
              }
            </div>
          </div>
        </div>
      </div>
    `;
  }

  if (modal.kind === "pin_setup") {
    return `
      <div class="modal-backdrop" id="modal-backdrop">
        <div class="modal-box" style="max-width:380px">
          <div class="modal-head">
            <span>${ICO.lock} ${t("settingsPinTitle", languagePref)}</span>
            <button class="icon-op" id="btn-close-modal">${ICO.close}</button>
          </div>
          <div class="modal-body">
            <div class="field">
              <label>${bi("Masukkan PIN angka 4–8 digit", "Enter 4–8 digit PIN")}</label>
              <input id="m-pin-1" class="input" type="password" inputmode="numeric" maxlength="8" value="${esc(modal.pin1)}" placeholder="••••" />
            </div>
            <div class="field">
              <label>${bi("Konfirmasi PIN lagi", "Confirm PIN")}</label>
              <input id="m-pin-2" class="input" type="password" inputmode="numeric" maxlength="8" value="${esc(modal.pin2)}" placeholder="••••" />
            </div>
            ${modal.error ? `<div class="notice-bar error" style="margin:0">${esc(modal.error)}</div>` : ""}
          </div>
          <div class="modal-foot">
            <button class="btn" id="btn-cancel-modal">${bi("Batal", "Cancel")}</button>
            <button class="btn primary" id="btn-submit-pin">${bi("Simpan PIN", "Save PIN")}</button>
          </div>
        </div>
      </div>
    `;
  }

  return "";
}

function renderLockScreen(): string {
  if (!appLocked || !privacyPin) return "";
  return `
    <div class="lock-overlay">
      <div class="lock-card">
        <div class="lock-icon">${ICO.lock}</div>
        <h2 style="font-size:17px;font-weight:750;margin:0">${t("lockHeading", languagePref)}</h2>
        <p class="hint-text" style="margin:0">${t("lockSub", languagePref)}</p>
        <input id="lock-pin-input" class="input" type="password" inputmode="numeric" maxlength="8" placeholder="${t("lockPlaceholder", languagePref)}" style="text-align:center;letter-spacing:0.25em;font-size:16px" autofocus />
        ${lockError ? `<div class="notice-bar error" style="width:100%;margin:0">${esc(lockError)}</div>` : ""}
        <button class="btn primary" id="btn-unlock-pin" style="width:100%;justify-content:center">${t("lockUnlock", languagePref)}</button>
      </div>
    </div>
  `;
}

function render(): void {
  applyTheme();
  applyDynamicAvatarAccent();
  const root = document.getElementById("app");
  if (!root || !snapshot) return;

  if (appLocked && privacyPin) {
    void api.setModalOpen(true);
    root.innerHTML = renderLockScreen();
    const inp = document.getElementById("lock-pin-input") as HTMLInputElement | null;
    const tryUnlock = () => {
      if ((inp?.value || "").trim() === privacyPin) {
        appLocked = false;
        lockError = "";
        void api.setModalOpen(Boolean(modal));
        render();
      } else {
        lockError = t("lockWrong", languagePref);
        render();
      }
    };
    document.getElementById("btn-unlock-pin")?.addEventListener("click", tryUnlock);
    inp?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") tryUnlock();
    });
    inp?.focus();
    return;
  }

  const prevSidebarScroll = document.querySelector(".sidebar-body")?.scrollTop ?? 0;
  const prevStageScroll = document.querySelector(".stage-body")?.scrollTop ?? 0;

  let stageHtml = "";
  if (miniMode) stageHtml = `<main class="stage"></main>`;
  else if (snapshot.activeSection === "accounts") stageHtml = renderAccountsStage();
  else if (snapshot.activeSection === "groups") stageHtml = renderGroupStage();
  else if (snapshot.activeSection === "skills_plugins") stageHtml = renderSkillsPluginsStage();
  else if (snapshot.activeSection === "sync") stageHtml = renderSyncStage();
  else stageHtml = renderSettingsStage();

  root.innerHTML = `
    <div class="app-frame">
      ${renderTopBar()}
      ${renderStoreLockedBanner()}
      <div class="workspace">
        ${miniMode ? "" : renderSidebar()}
        ${stageHtml}
      </div>
    </div>
    ${renderModal()}
  `;
  modalNeedsAnim = false;

  bindEvents();

  const nextSidebar = document.querySelector(".sidebar-body");
  if (nextSidebar && prevSidebarScroll > 0) nextSidebar.scrollTop = prevSidebarScroll;
  const nextStage = document.querySelector(".stage-body");
  if (nextStage && prevStageScroll > 0) nextStage.scrollTop = prevStageScroll;
  const feed = document.getElementById("chat-feed");
  if (feed) feed.scrollTop = feed.scrollHeight;
}

// ------------------------------------------------------------------ Event Binding

function openAddAccountModal(): Promise<void> {
  return openModal({
    kind: "account",
    editingId: null,
    alias: "",
    email: "",
    note: "",
    tags: "",
    proxyUrl: "",
    timezone: "",
    cookieText: "",
    proxyTestMsg: "",
    advancedOpen: false,
  });
}

function openCreateGroupModal(): Promise<void> {
  return openModal({
    kind: "group",
    editingId: null,
    name: "",
    members: snapshot?.accounts.slice(0, 2).map((a) => ({ kind: "muse", id: a.id })) || [],
  });
}

function openNewSkillModal(): Promise<void> {
  return openModal({
    kind: "skill_editor",
    editingId: null,
    name: "",
    slug: "",
    description: "",
    category: "Kustom",
    scope: "global",
    content: "",
  });
}

function bindEvents(): void {
  document.querySelectorAll<HTMLElement>("[data-nav]").forEach((el) => {
    el.onclick = () => {
      const sec = el.dataset.nav as AppSection;
      void runAction(() => api.setSection(sec));
    };
  });

  document.querySelectorAll<HTMLElement>("[data-open-url]").forEach((el) => {
    el.onclick = (e) => {
      e.preventDefault();
      const url = el.dataset.openUrl;
      if (url) void runAction(() => api.openExternalUrl(url));
    };
  });

  document.getElementById("btn-back-workspace")?.addEventListener("click", () => {
    void runAction(() => api.setSection("accounts"));
  });

  document.getElementById("btn-toggle-sidebar")?.addEventListener("click", () => {
    void toggleSidebar();
  });

  document.getElementById("btn-toggle-theme")?.addEventListener("click", () => {
    const isDark = document.documentElement.dataset.theme === "dark";
    void runAction(() => api.updateSettings({ theme: isDark ? "light" : "dark" }));
  });

  const openTasksModal = async () => {
    await openModal({ kind: "tasks", loading: true, items: [] });
    try {
      const items = await api.scanScheduledTasks();
      if (modal?.kind === "tasks") {
        modal = { kind: "tasks", loading: false, items };
        render();
      }
    } catch {
      if (modal?.kind === "tasks") {
        modal = { kind: "tasks", loading: false, items: [] };
        render();
      }
    }
  };
  const toggleMiniCompanion = async () => {
    const next = !miniMode;
    try {
      if (next && snapshot && snapshot.activeSection !== "accounts") {
        await api.setSection("accounts");
      }
      if (modal) await openModal(null);
      const res = await api.setMiniMode(next);
      miniMode = Boolean(res?.mini);
      render();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), true);
    }
  };
  const lockAppNow = () => {
    if (!privacyPin) return;
    appLocked = true;
    lockError = "";
    void api.setModalOpen(true);
    render();
  };

  document.getElementById("btn-open-tasks-modal")?.addEventListener("click", () => {
    void openTasksModal();
  });
  document.getElementById("btn-toggle-mini-mode")?.addEventListener("click", () => {
    void toggleMiniCompanion();
  });
  document.getElementById("btn-lock-now")?.addEventListener("click", lockAppNow);
  document.getElementById("btn-settings-lock-now")?.addEventListener("click", lockAppNow);

  document.querySelectorAll<HTMLElement>("[data-mini-select-acc]").forEach((el) => {
    el.onclick = () => {
      void runAction(() => api.selectAccount(el.dataset.miniSelectAcc!));
    };
  });

  document.getElementById("btn-tasks-rescan")?.addEventListener("click", () => {
    void openTasksModal();
  });
  document.querySelectorAll<HTMLElement>("[data-task-open-acc]").forEach((el) => {
    el.onclick = () => {
      const accId = el.dataset.taskOpenAcc!;
      void (async () => {
        await openModal(null);
        await runAction(() => api.selectAccount(accId));
      })();
    };
  });

  const cmdInp = document.getElementById("cmd-palette-input") as HTMLInputElement | null;
  if (cmdInp && modal?.kind === "command_palette") {
    cmdInp.focus();
    cmdInp.setSelectionRange(cmdInp.value.length, cmdInp.value.length);
    cmdInp.addEventListener("input", () => {
      if (modal?.kind === "command_palette") {
        modal.query = cmdInp.value;
        render();
      }
    });
    cmdInp.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        document.querySelector<HTMLElement>(".cmd-list.cmd-item")?.click();
      }
    });
  }
  document.querySelectorAll<HTMLElement>("[data-cmd-acc]").forEach((el) => {
    el.onclick = () => {
      const id = el.dataset.cmdAcc!;
      void (async () => {
        await openModal(null);
        await runAction(() => api.selectAccount(id));
      })();
    };
  });
  document.querySelectorAll<HTMLElement>("[data-cmd-prompt]").forEach((el) => {
    el.onclick = () => {
      const qp = snapshot?.quickPrompts?.find((p) => p.id === el.dataset.cmdPrompt);
      if (!qp) return;
      void (async () => {
        await openModal(null);
        await api.setSection("accounts");
        await api.injectTextToActiveMuse(qp.content, false);
        showToast(bi(`Sudah diisi: “${qp.label}”`, `Inserted '${qp.label}'`));
      })();
    };
  });
  document.querySelectorAll<HTMLElement>("[data-cmd-action]").forEach((el) => {
    el.onclick = () => {
      const act = el.dataset.cmdAction!;
      void (async () => {
        await openModal(null);
        if (act === "mini") await toggleMiniCompanion();
        else if (act === "tasks") await openTasksModal();
        else if (act === "best") await runAction(() => api.switchToBestQuotaAccount());
        else if (act === "handoff") await runAction(() => api.continueConversationOnBestAccount());
        else if (act === "relay") document.getElementById("btn-open-relay-modal")?.click();
        else if (act === "zoom_in") {
          const r = await api.setActiveMuseZoom(0.1);
          showToast(`${bi("Zoom halaman", "Zoom")}: ${r.zoomPercent}%`);
        } else if (act === "zoom_out") {
          const r = await api.setActiveMuseZoom(-0.1);
          showToast(`${bi("Zoom halaman", "Zoom")}: ${r.zoomPercent}%`);
        } else if (act === "zoom_reset") {
          const r = await api.setActiveMuseZoom(0);
          showToast(`${bi("Zoom halaman", "Zoom")}: ${r.zoomPercent}%`);
        } else if (act === "theme") {
          const isDark = document.documentElement.dataset.theme === "dark";
          await runAction(() => api.updateSettings({ theme: isDark ? "light" : "dark" }));
        } else if (act === "lang") {
          const curLang = resolveLang(languagePref);
          languagePref = curLang === "id-ID" ? "en-US" : curLang === "en-US" ? "zh-CN" : "id-ID";
          saveLanguagePref(languagePref);
          render();
        } else if (act === "lock") {
          lockAppNow();
        }
      })();
    };
  });

  document.getElementById("btn-open-pin-setup")?.addEventListener("click", () => {
    void openModal({ kind: "pin_setup", pin1: "", pin2: "", error: "" });
  });
  document.getElementById("btn-clear-pin")?.addEventListener("click", () => {
    privacyPin = "";
    try { localStorage.removeItem("muse_privacy_pin_v1"); } catch {}
    showToast(bi("Kunci PIN privasi aplikasi dinonaktifkan", "Privacy PIN lock disabled"));
    render();
  });
  document.getElementById("btn-submit-pin")?.addEventListener("click", () => {
    if (modal?.kind !== "pin_setup") return;
    const p1 = ((document.getElementById("m-pin-1") as HTMLInputElement | null)?.value || "").trim();
    const p2 = ((document.getElementById("m-pin-2") as HTMLInputElement | null)?.value || "").trim();
    if (!/^\d{4,8}$/.test(p1)) {
      modal.pin1 = p1; modal.pin2 = p2;
      modal.error = bi("Masukkan PIN angka 4–8 digit", "Enter a 4–8 digit numeric PIN");
      render();
      return;
    }
    if (p1 !== p2) {
      modal.pin1 = p1; modal.pin2 = p2;
      modal.error = bi("Kedua PIN yang dimasukkan tidak sama", "PIN codes do not match");
      render();
      return;
    }
    privacyPin = p1;
    try { localStorage.setItem("muse_privacy_pin_v1", p1); } catch {}
    void openModal(null);
    showToast(bi("PIN privasi tersimpan", "Privacy PIN saved"));
  });

  document.getElementById("set-dynamic-accent")?.addEventListener("change", (e) => {
    dynamicAvatarAccent = (e.target as HTMLInputElement).checked;
    try { localStorage.setItem("muse_dynamic_accent_v1", dynamicAvatarAccent ? "1" : "0"); } catch {}
    applyDynamicAvatarAccent();
    render();
  });

  document.getElementById("btn-toggle-group-isolate")?.addEventListener("click", () => {
    groupIsolateMemory = !groupIsolateMemory;
    try { localStorage.setItem("muse_group_isolate_mem_v1", groupIsolateMemory ? "1" : "0"); } catch {}
    render();
  });

  document.getElementById("btn-top-primary-cta")?.addEventListener("click", () => {
    const sec = snapshot?.activeSection ?? "accounts";
    if (sec === "accounts") void openAddAccountModal();
    else if (sec === "groups") void openCreateGroupModal();
    else if (sec === "skills_plugins") {
      if (skillsTab === "skills") void openNewSkillModal();
      else if (skillsTab === "sync_hub") document.getElementById("btn-cap-send-audit")?.click();
      else void openModal({ kind: "plugin_install", rawJson: "" });
    }
  });

  document.getElementById("btn-open-relay-modal")?.addEventListener("click", () => {
    const cfg = snapshot?.settings.relay;
    void openModal({
      kind: "relay",
      tab: cfg?.relayUrl ? "remote" : "lan",
      selectedLanIdx: 0,
      portInput: String(cfg?.port || 17420),
      relayUrlInput: cfg?.relayUrl || "",
      testing: false,
      diagResult: null,
      troubleshootOpen: false,
      troubleshootInput: "",
      troubleshootOutcome: null,
    });
  });

  document.getElementById("btn-open-update-modal")?.addEventListener("click", () => {
    void openModal({ kind: "update" });
  });
  document.getElementById("btn-open-update-modal-settings")?.addEventListener("click", () => {
    void openModal({ kind: "update" });
  });
  document.getElementById("btn-empty-check-update")?.addEventListener("click", () => {
    void runAction(async () => {
      await api.checkForUpdates(false);
      await openModal({ kind: "update" });
    });
  });
  document.getElementById("btn-check-updates")?.addEventListener("click", () => {
    void runAction(() => api.checkForUpdates(false));
  });

  document.getElementById("account-search-input")?.addEventListener("input", (e) => {
    accountSearch = (e.target as HTMLInputElement).value;
    render();
    const inp = document.getElementById("account-search-input") as HTMLInputElement | null;
    if (inp) {
      inp.focus();
      inp.setSelectionRange(accountSearch.length, accountSearch.length);
    }
  });

  document.getElementById("btn-empty-add")?.addEventListener("click", () => void openAddAccountModal());
  document.getElementById("btn-empty-legacy")?.addEventListener("click", () => {
    void runAction(() => api.importLegacyChromeExport());
  });
  document.getElementById("btn-open-downloads-modal")?.addEventListener("click", () => {
    void openModal({ kind: "downloads" });
  });

  document.getElementById("btn-dismiss-notice")?.addEventListener("click", () => {
    if (localToast) {
      localToast = null;
    } else if (snapshot?.notice) {
      dismissedSnapshotNotice = snapshot.notice;
    }
    render();
  });

  document.getElementById("btn-refresh-all")?.addEventListener("click", () => {
    void runAction(() => api.refreshAccountQuota());
  });

  document.querySelectorAll<HTMLElement>("[data-stop-prop]").forEach((el) => {
    el.addEventListener("click", (e) => e.stopPropagation());
  });

  document.querySelectorAll<HTMLElement>("[data-select-account]").forEach((el) => {
    const accId = el.dataset.selectAccount!;
    el.onclick = () => {
      void runAction(() => api.selectAccount(accId));
    };
    el.addEventListener("dragstart", (e) => {
      draggedAccountId = accId;
      el.classList.add("dragging");
      e.dataTransfer?.setData("text/plain", accId);
    });
    el.addEventListener("dragend", () => {
      draggedAccountId = null;
      el.classList.remove("dragging");
      document.querySelectorAll(".acc-card.drag-over").forEach((c) => c.classList.remove("drag-over"));
    });
    el.addEventListener("dragover", (e) => {
      if (!draggedAccountId || draggedAccountId === accId) return;
      e.preventDefault();
      el.classList.add("drag-over");
    });
    el.addEventListener("dragleave", () => {
      el.classList.remove("drag-over");
    });
    el.addEventListener("drop", (e) => {
      e.preventDefault();
      el.classList.remove("drag-over");
      if (!draggedAccountId || draggedAccountId === accId || !snapshot) return;
      const ids = snapshot.accounts.map((a) => a.id);
      const fromIdx = ids.indexOf(draggedAccountId);
      const toIdx = ids.indexOf(accId);
      if (fromIdx < 0 || toIdx < 0) return;
      ids.splice(fromIdx, 1);
      ids.splice(toIdx, 0, draggedAccountId);
      draggedAccountId = null;
      void runAction(() => api.reorderAccounts(ids));
    });
  });

  document.querySelectorAll<HTMLElement>("[data-filter-tag]").forEach((el) => {
    el.onclick = () => {
      selectedAccountTag = el.dataset.filterTag || "";
      render();
    };
  });

  document.querySelectorAll<HTMLElement>("[data-pin-account]").forEach((el) => {
    el.onclick = () => {
      void runAction(() => api.togglePinAccount(el.dataset.pinAccount!));
    };
  });

  document.querySelectorAll<HTMLElement>("[data-mute-account]").forEach((el) => {
    el.onclick = () => {
      void runAction(() => api.toggleAccountMute(el.dataset.muteAccount!));
    };
  });

  document.getElementById("account-sort-mode")?.addEventListener("change", (e) => {
    const mode = (e.target as HTMLSelectElement).value === "activity" ? "activity" : "manual";
    void runAction(() => api.updateSettings({ accountSortMode: mode }));
  });

  document.querySelectorAll<HTMLElement>("[data-edit-account]").forEach((el) => {
    el.onclick = () => {
      const acc = snapshot?.accounts.find((a) => a.id === el.dataset.editAccount);
      if (!acc) return;
      void openModal({
        kind: "account",
        editingId: acc.id,
        alias: acc.alias,
        email: acc.email || "",
        note: acc.note,
        tags: (acc.tags || []).join(", "),
        proxyUrl: acc.proxyUrl || "",
        timezone: acc.timezone || "",
        cookieText: "",
        proxyTestMsg: "",
        advancedOpen: false,
      });
    };
  });

  document.querySelectorAll<HTMLElement>("[data-copy-cookie]").forEach((el) => {
    el.onclick = () => {
      void runAction(() => api.copyAccountCookies(el.dataset.copyCookie!, "netscape"));
    };
  });

  document.querySelectorAll<HTMLElement>("[data-meta-center]").forEach((el) => {
    el.onclick = () => {
      void runAction(() => api.openMetaAccountCenter(el.dataset.metaCenter!));
    };
  });

  document.querySelectorAll<HTMLElement>("[data-clear-account]").forEach((el) => {
    el.onclick = () => {
      if (!confirm("Bersihkan semua status login di kontainer terisolasi akun ini dan login ulang?")) return;
      void runAction(() => api.clearAccountSession(el.dataset.clearAccount!));
    };
  });

  document.querySelectorAll<HTMLElement>("[data-delete-account]").forEach((el) => {
    el.onclick = () => {
      if (!confirm("Hapus akun ini beserta data kontainer terisolasinya?")) return;
      void runAction(() => api.deleteAccount(el.dataset.deleteAccount!));
    };
  });

  document.getElementById("btn-reload-muse")?.addEventListener("click", () => {
    void runAction(() => api.reloadActiveMuse());
  });
  document.getElementById("btn-muse-back")?.addEventListener("click", () => {
    void runAction(() => api.navigateActiveMuse("back"));
  });
  document.getElementById("btn-muse-forward")?.addEventListener("click", () => {
    void runAction(() => api.navigateActiveMuse("forward"));
  });
  document.getElementById("btn-muse-home")?.addEventListener("click", () => {
    void runAction(() => api.navigateActiveMuse("home"));
  });
  document.getElementById("btn-muse-copy-url")?.addEventListener("click", () => {
    void runAction(() => api.copyActiveMuseUrl());
  });
  document.getElementById("btn-switch-best-quota")?.addEventListener("click", () => {
    void runAction(() => api.switchToBestQuotaAccount());
  });
  document.getElementById("btn-continue-best")?.addEventListener("click", () => {
    void runAction(() => api.continueConversationOnBestAccount());
  });
  document.querySelectorAll<HTMLElement>("[data-run-prompt]").forEach((el) => {
    el.onclick = (e) => {
      const qp = (snapshot?.quickPrompts || []).find((p) => p.id === el.dataset.runPrompt);
      if (!qp) return;
      const autoSend = (e as MouseEvent).shiftKey;
      void runAction(async () => {
        const res = await api.injectTextToActiveMuse(qp.content, autoSend);
        if (!res.ok) throw new Error(res.error || "Gagal menyisipkan");
      }, autoSend ? `Sudah dikirim: “${qp.label}”` : `Sudah diisi: “${qp.label}” ke kotak input Muse`);
    };
  });
  document.getElementById("btn-manage-prompts")?.addEventListener("click", () => {
    void openModal({ kind: "quick_prompts", editingId: null, label: "", content: "" });
  });
  document.getElementById("btn-refresh-cur-quota")?.addEventListener("click", () => {
    if (snapshot?.activeAccountId) void runAction(() => api.refreshAccountQuota(snapshot!.activeAccountId!));
  });
  document.getElementById("btn-open-spaces")?.addEventListener("click", () => {
    if (snapshot?.activeAccountId) void runAction(() => api.openMuseSpaces(snapshot!.activeAccountId!));
  });
  document.getElementById("btn-export-md")?.addEventListener("click", () => {
    void runAction(() => api.exportActiveConversation());
  });
  document.getElementById("quick-inject-skill")?.addEventListener("change", (e) => {
    const sel = e.target as HTMLSelectElement;
    const sk = snapshot?.skills.find((s) => s.id === sel.value);
    sel.value = "";
    if (!sk) return;
    void runAction(async () => {
      const res = await api.injectTextToActiveMuse(sk.content, false);
      if (!res.ok) throw new Error(res.error || "Gagal menyisipkan");
    }, `Sudah mengisi Skill “${sk.name}” ke kotak input Muse`);
  });

  document.getElementById("btn-empty-group")?.addEventListener("click", () => void openCreateGroupModal());

  document.getElementById("btn-manage-ext")?.addEventListener("click", () => {
    void openModal({
      kind: "external_agents",
      editingId: null,
      agentKind: "openai_api",
      name: "",
      baseUrl: "https://api.openai.com/v1",
      apiKey: "",
      model: "gpt-4o",
      command: "claude",
      args: "-p",
      workdir: "",
    });
  });

  document.querySelectorAll<HTMLElement>("[data-activate-workspace]").forEach((el) => {
    el.onclick = () => {
      const ws: WorkspaceRecord | undefined = (snapshot?.workspaces || []).find(
        (w) => w.id === el.dataset.activateWorkspace
      );
      if (ws) activateWorkspaceById(ws);
    };
  });

  // Tombol tautan/folder hanya membuka tujuan tersimpan; tidak mengaktifkan workspace.
  document.querySelectorAll<HTMLElement>("[data-ws-open-link]").forEach((el) => {
    el.onclick = (e) => {
      e.stopPropagation();
      void runAction(async () => {
        const ok = await api.openWorkspaceLink(el.dataset.wsOpenLink!);
        if (!ok) throw new Error(t("wsUrlInvalid", languagePref));
      });
    };
  });
  document.querySelectorAll<HTMLElement>("[data-ws-open-folder]").forEach((el) => {
    el.onclick = (e) => {
      e.stopPropagation();
      void runAction(async () => {
        const ok = await api.openWorkspaceFolder(el.dataset.wsOpenFolder!);
        if (!ok) throw new Error(t("wsFolderMissing", languagePref));
      });
    };
  });

  document.querySelectorAll<HTMLElement>("[data-edit-workspace]").forEach((el) => {
    el.onclick = () => {
      const ws = (snapshot?.workspaces || []).find((w) => w.id === el.dataset.editWorkspace);
      if (!ws) return;
      void openModal({
        kind: "workspace",
        editingId: ws.id,
        name: ws.name,
        accountId: ws.accountId,
        groupId: ws.groupId,
        section: ws.section,
        note: ws.note || "",
        icon: normalizeWorkspaceIcon(ws.icon),
        skillIds: [...(ws.skillIds || [])],
        applySkills: ws.applySkills === true,
        quickPromptIds: [...(ws.quickPromptIds || [])],
        projectUrl: ws.projectUrl || "",
        folderPath: ws.folderPath || "",
      });
    };
  });

  document.querySelectorAll<HTMLElement>("[data-delete-workspace]").forEach((el) => {
    el.onclick = () => {
      const ws = (snapshot?.workspaces || []).find((w) => w.id === el.dataset.deleteWorkspace);
      if (!ws) return;
      if (!confirm(`${t("wsDeleteConfirm", languagePref)} «${ws.name}»?`)) return;
      void runAction(() => api.deleteWorkspace(ws.id));
    };
  });

  document.getElementById("btn-ws-save-current")?.addEventListener("click", () => {
    if (!snapshot) return;
    const grp = getActiveGroup();
    const acc = getActiveAccount();
    const enabledSkillIds = globalSkills().filter((sk) => sk.enabled).map((sk) => sk.id);
    void openModal({
      kind: "workspace",
      editingId: null,
      name: suggestWorkspaceName({
        groupName: grp?.name,
        accountAlias: acc?.alias,
        existingNames: (snapshot.workspaces || []).map((w) => w.name),
      }),
      accountId: snapshot.activeAccountId,
      groupId: snapshot.activeGroupId,
      section: snapshot.activeSection,
      note: "",
      icon: "📁",
      skillIds: enabledSkillIds,
      applySkills: globalSkills().length > 0,
      quickPromptIds: [],
      projectUrl: "",
      folderPath: "",
    });
  });

  document.getElementById("btn-ws-new")?.addEventListener("click", () => {
    void openModal({
      kind: "workspace",
      editingId: null,
      name: "",
      accountId: null,
      groupId: null,
      section: "accounts",
      note: "",
      icon: "📁",
      skillIds: [],
      applySkills: false,
      quickPromptIds: [],
      projectUrl: "",
      folderPath: "",
    });
  });

  document.querySelectorAll<HTMLElement>("[data-select-group]").forEach((el) => {
    el.onclick = () => {
      selectedGroupTargets = [];
      selectedAutoChannels = [];
      void runAction(() => api.selectGroupChat(el.dataset.selectGroup!));
    };
  });

  document.querySelectorAll<HTMLElement>("[data-edit-group]").forEach((el) => {
    el.onclick = () => {
      const g = snapshot?.groupChats.find((x) => x.id === el.dataset.editGroup);
      if (!g) return;
      void openModal({
        kind: "group",
        editingId: g.id,
        name: g.name,
        members: [...g.members],
      });
    };
  });

  document.querySelectorAll<HTMLElement>("[data-delete-group]").forEach((el) => {
    el.onclick = () => {
      if (!confirm("Hapus obrolan grup ini?")) return;
      void runAction(() => api.deleteGroupChat(el.dataset.deleteGroup!));
    };
  });

  document.getElementById("btn-group-knowledge")?.addEventListener("click", () => {
    const g = getActiveGroup();
    if (!g) return;
    const roles: Record<string, string> = {};
    for (const r of g.memberRoles) roles[memberId(r.member)] = r.role;
    void openModal({
      kind: "group_knowledge",
      groupId: g.id,
      tab: "context",
      sharedContext: g.sharedContext,
      sharedSkills: g.sharedSkills.map((s) => ({...s })),
      memberRoles: roles,
    });
  });

  document.getElementById("btn-group-pin-round")?.addEventListener("click", () => {
    const g = getActiveGroup();
    if (g) void runAction(() => api.pinLatestRoundConclusion(g.id));
  });

  document.getElementById("btn-group-reset-threads")?.addEventListener("click", () => {
    const g = getActiveGroup();
    if (!g) return;
    if (!confirm(bi(
      "Mulai ruang baru? Ikatan percakapan khusus grup ini dikosongkan, jadi kiriman berikutnya membuka percakapan segar di tiap akun anggota. Riwayat grup di sini tetap tersimpan dan percakapan lama di akun tidak dihapus.",
      "Start a fresh room? This group's dedicated-conversation bindings are cleared, so the next send opens a fresh conversation in each member account. Group history here is kept and old account conversations are not deleted."
    ))) return;
    void runAction(
      () => api.resetGroupThreadBindings(g.id),
      bi("Ikatan percakapan grup dikosongkan", "Group conversation bindings cleared")
    );
  });

  document.getElementById("btn-group-new-topic")?.addEventListener("click", () => {
    const g = getActiveGroup();
    if (!g) return;
    const keep = confirm("Mulai topik baru: klik “OK” untuk mempertahankan konteks bersama, klik “Batal” untuk sekaligus mengosongkan konteks bersama.");
    void runAction(() => api.startGroupNewTopic(g.id, keep));
  });

  document.querySelectorAll<HTMLElement>("[data-wf-mode]").forEach((el) => {
    el.onclick = () => {
      const g = getActiveGroup();
      if (!g) return;
      void runAction(() =>
        api.updateGroupWorkflow(g.id, el.dataset.wfMode as GroupWorkflowMode, g.maxRelayHops)
      );
    };
  });

  document.querySelectorAll<HTMLElement>("[data-wf-hops]").forEach((el) => {
    el.onclick = () => {
      const g = getActiveGroup();
      if (!g) return;
      void runAction(() =>
        api.updateGroupWorkflow(g.id, g.workflowMode, Number(el.dataset.wfHops))
      );
    };
  });

  document.getElementById("chip-target-all")?.addEventListener("click", () => {
    selectedGroupTargets = [];
    selectedAutoChannels = [];
    render();
  });

  document.querySelectorAll<HTMLElement>("[data-auto-channel]").forEach((el) => {
    el.onclick = () => {
      const ch = el.dataset.autoChannel as MemberKind;
      selectedAutoChannels = selectedAutoChannels.includes(ch)
        ? selectedAutoChannels.filter((x) => x !== ch)
        : [...selectedAutoChannels, ch];
      render();
    };
  });

  document.querySelectorAll<HTMLElement>("[data-toggle-target]").forEach((el) => {
    el.onclick = () => {
      const [kind, id] = el.dataset.toggleTarget!.split(":") as [MemberKind, string];
      const key: MemberKey = { kind, id };
      const exists = selectedGroupTargets.some((t) => memberId(t) === memberId(key));
      selectedGroupTargets = exists
        ? selectedGroupTargets.filter((t) => memberId(t) !== memberId(key))
        : [...selectedGroupTargets, key];
      render();
    };
  });

  const groupInput = document.getElementById("group-input") as HTMLTextAreaElement | null;
  if (groupInput) {
    groupInput.addEventListener("input", () => {
      groupDraftInput = groupInput.value;
    });
    groupInput.addEventListener("keydown", (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        e.preventDefault();
        document.getElementById("btn-group-send")?.click();
      }
    });
  }

  document.getElementById("btn-group-send")?.addEventListener("click", () => {
    const g = getActiveGroup();
    if (!g) return;
    const rawText = groupDraftInput.trim();
    if (!rawText) return;
    const text = groupIsolateMemory
      ? wrapGroupMemoryIsolationPrompt(rawText, resolveLang(languagePref))
      : rawText;
    groupDraftInput = "";
    void runAction(() =>
      api.sendGroupMessage({
        groupId: g.id,
        content: text,
        targetMembers: selectedGroupTargets.length > 0 ? selectedGroupTargets : undefined,
        autoChannels: selectedAutoChannels.length > 0 ? selectedAutoChannels : undefined,
      })
    );
  });

  document.querySelectorAll<HTMLElement>("[data-pin-msg]").forEach((el) => {
    el.onclick = () => {
      const g = getActiveGroup();
      const msg = g?.messages.find((m) => m.id === el.dataset.pinMsg);
      if (!g || !msg) return;
      void runAction(() =>
        api.appendGroupSharedContext(g.id, `[${msg.senderName}] ${msg.content.slice(0, 600)}`)
      );
    };
  });

  document.querySelectorAll<HTMLElement>("[data-retry-msg]").forEach((el) => {
    el.onclick = () => {
      const g = getActiveGroup();
      if (g) void runAction(() => api.retryGroupMessage(g.id, el.dataset.retryMsg!));
    };
  });

  document.querySelectorAll<HTMLElement>("[data-sp-tab]").forEach((el) => {
    el.onclick = () => {
      skillsTab = el.dataset.spTab as "skills" | "plugins" | "sync_hub";
      render();
    };
  });

  document.getElementById("cap-source-select")?.addEventListener("change", (e) => {
    capSourceAccountId = (e.target as HTMLSelectElement).value;
    render();
  });
  document.getElementById("cap-target-select")?.addEventListener("change", (e) => {
    capTargetAccountId = (e.target as HTMLSelectElement).value;
    render();
  });
  document.getElementById("btn-cap-toggle-paste")?.addEventListener("click", () => {
    capPasteOpen = !capPasteOpen;
    render();
  });
  document.getElementById("cap-paste-textarea")?.addEventListener("input", (e) => {
    capPasteText = (e.target as HTMLTextAreaElement).value;
  });
  document.getElementById("btn-cap-send-audit")?.addEventListener("click", () => {
    const srcId =
      (document.getElementById("cap-source-select") as HTMLSelectElement | null)?.value ||
      snapshot?.activeAccountId ||
      snapshot?.accounts[0]?.id;
    if (!srcId) return;
    capSourceAccountId = srcId;
    const prompt = buildAuditCapabilitiesPrompt(resolveLang(languagePref));
    void runAction(async () => {
      await api.selectAccount(srcId);
      const res = await api.injectTextToActiveMuse(prompt, true);
      if (!res.ok) throw new Error(res.error || bi("Gagal mengirim prompt audit; buka akun itu dulu", "Failed to send audit prompt"));
    }, bi("Prompt audit kemampuan sudah dikirim; setelah Muse membalas, kembali ke “Sinkronisasi Antar-Akun” dan klik “Impor Balasan Terakhir”", "Audit prompt sent. Click 'Import Latest Reply' once Muse finishes."));
  });
  document.getElementById("btn-cap-read-reply")?.addEventListener("click", () => {
    const srcId =
      (document.getElementById("cap-source-select") as HTMLSelectElement | null)?.value ||
      snapshot?.activeAccountId ||
      snapshot?.accounts[0]?.id;
    if (!srcId) return;
    const srcAcc = snapshot?.accounts.find((a) => a.id === srcId);
    void runAction(async () => {
      if (snapshot?.activeAccountId !== srcId) {
        await api.selectAccount(srcId);
      }
      const res = await api.readActiveMuseLatestReply();
      if (!res.ok || !res.text) {
        throw new Error(bi("Isi balasan tidak terbaca; buka “Tempel JSON Manual” untuk mengimpor", "Could not read latest reply. You can paste JSON manually."));
      }
      const items = parseCapabilitiesReply(res.text, srcId, srcAcc?.alias || "Muse");
      if (items.length === 0) {
        throw new Error(bi("Daftar kemampuan JSON yang valid tidak ter-parse dari balasan; pastikan Muse sudah selesai membalas", "No valid Skill/MCP JSON array found in latest reply."));
      }
      const n = mergeSharedCapabilities(items);
      showToast(bi(`Sudah mengimpor dari “${srcAcc?.alias || "Muse"}”: ${n} kemampuan`, `Imported ${n} capabilities from ${srcAcc?.alias || "Muse"}`));
      render();
    });
  });
  document.getElementById("btn-cap-import-pasted")?.addEventListener("click", () => {
    const srcId =
      (document.getElementById("cap-source-select") as HTMLSelectElement | null)?.value ||
      snapshot?.activeAccountId ||
      snapshot?.accounts[0]?.id ||
      "manual";
    const srcAcc = snapshot?.accounts.find((a) => a.id === srcId);
    const items = parseCapabilitiesReply(capPasteText, srcId, srcAcc?.alias || "Muse");
    if (items.length === 0) {
      showToast(bi("Array JSON yang valid tidak ter-parse; periksa formatnya", "No valid JSON array found"), true);
      return;
    }
    const n = mergeSharedCapabilities(items);
    capPasteText = "";
    capPasteOpen = false;
    showToast(bi(`Sudah mengimpor ${n} kemampuan bersama`, `Imported ${n} shared capabilities`));
    render();
  });
  document.getElementById("btn-cap-batch-sync")?.addEventListener("click", () => {
    const targetId =
      (document.getElementById("cap-target-select") as HTMLSelectElement | null)?.value ||
      capTargetAccountId;
    if (!targetId) return;
    const unsynced = sharedCapabilities.filter((c) => !c.syncedAccountIds.includes(targetId));
    if (unsynced.length === 0) return;
    const prompt = buildBatchImportCapabilitiesPrompt(unsynced, resolveLang(languagePref));
    void runAction(async () => {
      await api.selectAccount(targetId);
      const res = await api.injectTextToActiveMuse(prompt, false);
      if (!res.ok) throw new Error(res.error || bi("Gagal mengisi prompt sinkronisasi", "Failed to fill sync prompt"));
      for (const item of unsynced) {
        if (!item.syncedAccountIds.includes(targetId)) item.syncedAccountIds.push(targetId);
      }
      saveSharedCapabilities();
    }, bi(`Sudah mengisi ${unsynced.length} prompt sinkronisasi kemampuan ke kotak input akun tujuan; periksa lalu kirim`, `Filled ${unsynced.length} capabilities into target account composer`));
  });
  document.querySelectorAll<HTMLElement>("[data-sync-one-cap]").forEach((el) => {
    el.onclick = () => {
      const cap = sharedCapabilities.find((c) => c.id === el.dataset.syncOneCap);
      const targetId =
        (document.getElementById("cap-target-select") as HTMLSelectElement | null)?.value ||
        capTargetAccountId ||
        snapshot?.accounts.find((a) => a.id !== cap?.sourceAccountId)?.id;
      if (!cap || !targetId) return;
      const prompt = buildBatchImportCapabilitiesPrompt([cap], resolveLang(languagePref));
      void runAction(async () => {
        await api.selectAccount(targetId);
        const res = await api.injectTextToActiveMuse(prompt, false);
        if (!res.ok) throw new Error(res.error || bi("Gagal mengisi prompt sinkronisasi", "Failed to fill sync prompt"));
        if (!cap.syncedAccountIds.includes(targetId)) cap.syncedAccountIds.push(targetId);
        saveSharedCapabilities();
      }, bi(`Sudah mengisi “${cap.name}” ke kotak input akun tujuan`, `Filled '${cap.name}' sync prompt into target account`));
    };
  });
  document.querySelectorAll<HTMLElement>("[data-delete-cap]").forEach((el) => {
    el.onclick = () => {
      sharedCapabilities = sharedCapabilities.filter((c) => c.id !== el.dataset.deleteCap);
      saveSharedCapabilities();
      render();
    };
  });

  document.getElementById("skill-search-input")?.addEventListener("input", (e) => {
    skillSearch = (e.target as HTMLInputElement).value;
    render();
    const inp = document.getElementById("skill-search-input") as HTMLInputElement | null;
    if (inp) {
      inp.focus();
      inp.setSelectionRange(skillSearch.length, skillSearch.length);
    }
  });

  document.getElementById("btn-new-skill")?.addEventListener("click", () => void openNewSkillModal());
  document.getElementById("btn-import-skill-md")?.addEventListener("click", () => {
    void runAction(() => api.importSkillMarkdownFiles());
  });
  document.getElementById("btn-scan-skill-dir")?.addEventListener("click", () => {
    void runAction(() => api.scanLocalSkillsFolder());
  });

  const openInstallPlugin = () => openModal({ kind: "plugin_install", rawJson: "" });
  document.getElementById("btn-install-plugin")?.addEventListener("click", openInstallPlugin);
  document.getElementById("btn-top-install-plugin")?.addEventListener("click", openInstallPlugin);
  document.getElementById("btn-import-plugin-file")?.addEventListener("click", () => {
    if (!window.confirm("Peringatan keamanan: plugin dapat menyuntikkan CSS ke halaman Muse dan memanggil webhook. Hanya impor plugin dari sumber tepercaya. Lanjutkan?")) return;
    void runAction(() => api.importPluginJsonFile());
  });

  document.querySelectorAll<HTMLElement>("[data-add-preset-skill]").forEach((el) => {
    el.onclick = () => {
      const preset = BUILTIN_SKILL_PRESETS[Number(el.dataset.addPresetSkill)];
      if (!preset) return;
      void runAction(() => api.upsertSkill(preset), `Skill preset sudah ditambahkan: “${preset.name}”`);
    };
  });

  document.querySelectorAll<HTMLInputElement>("[data-toggle-skill]").forEach((el) => {
    el.onchange = () => {
      void runAction(() => api.toggleSkill(el.dataset.toggleSkill!, el.checked));
    };
  });

  document.querySelectorAll<HTMLElement>("[data-inject-skill]").forEach((el) => {
    el.onclick = () => {
      const sk = snapshot?.skills.find((s) => s.id === el.dataset.injectSkill);
      if (!sk) return;
      void runAction(async () => {
        await api.setSection("accounts");
        const res = await api.injectTextToActiveMuse(sk.content, false);
        if (!res.ok) throw new Error(res.error || "Pilih dan buka satu akun Muse dulu");
      }, `Sudah mengisi “${sk.name}” ke kotak input Muse`);
    };
  });

  document.querySelectorAll<HTMLElement>("[data-attach-skill-group]").forEach((el) => {
    el.onclick = () => {
      const sel = document.getElementById("attach-target-group") as HTMLSelectElement | null;
      const gid = sel?.value || snapshot?.groupChats[0]?.id;
      if (!gid) return;
      void runAction(() => api.attachSkillToGroup(el.dataset.attachSkillGroup!, gid));
    };
  });

  document.querySelectorAll<HTMLElement>("[data-export-skill]").forEach((el) => {
    el.onclick = () => {
      void runAction(() => api.exportSkillMarkdown(el.dataset.exportSkill!));
    };
  });

  document.querySelectorAll<HTMLElement>("[data-edit-skill]").forEach((el) => {
    el.onclick = () => {
      const sk = snapshot?.skills.find((s) => s.id === el.dataset.editSkill);
      if (!sk) return;
      void openModal({
        kind: "skill_editor",
        editingId: sk.id,
        name: sk.name,
        slug: sk.slug,
        description: sk.description,
        category: sk.category,
        scope: sk.scope,
        content: sk.content,
      });
    };
  });

  document.querySelectorAll<HTMLElement>("[data-delete-skill]").forEach((el) => {
    el.onclick = () => {
      if (!confirm("Hapus Skill ini?")) return;
      void runAction(() => api.deleteSkill(el.dataset.deleteSkill!));
    };
  });

  document.querySelectorAll<HTMLInputElement>("[data-toggle-plugin]").forEach((el) => {
    el.onchange = () => {
      void runAction(() => api.togglePlugin(el.dataset.togglePlugin!, el.checked));
    };
  });

  document.querySelectorAll<HTMLElement>("[data-config-plugin]").forEach((el) => {
    el.onclick = () => {
      const pl = snapshot?.plugins.find((p) => p.id === el.dataset.configPlugin);
      if (!pl) return;
      void openModal({
        kind: "plugin_config",
        pluginId: pl.id,
        customCss: pl.customCss || "",
        extraDanger: String(pl.config?.extraDangerKeywords ?? ""),
        cooldownMs: Number(pl.config?.cooldownMs ?? 4000),
        intervalMins: Number(pl.config?.intervalMins ?? snapshot?.settings.silentSyncIntervalMins ?? 15),
      });
    };
  });

  document.querySelectorAll<HTMLElement>("[data-export-plugin]").forEach((el) => {
    el.onclick = () => {
      void runAction(() => api.exportPluginJson(el.dataset.exportPlugin!));
    };
  });

  document.querySelectorAll<HTMLElement>("[data-delete-plugin]").forEach((el) => {
    el.onclick = () => {
      if (!confirm("Copot plugin kustom ini beserta Skill bawaannya?")) return;
      void runAction(() => api.deletePlugin(el.dataset.deletePlugin!));
    };
  });

  document.querySelectorAll<HTMLElement>("[data-run-wh]").forEach((el) => {
    el.onclick = () => {
      const [pid, wid] = el.dataset.runWh!.split(":");
      const inp = document.querySelector<HTMLInputElement>(`[data-wh-input="${pid}:${wid}"]`);
      void runAction(() => api.runPluginWebhook(pid, wid, inp?.value || ""));
    };
  });

  const syncPassInp = document.getElementById("sync-passphrase") as HTMLInputElement | null;
  if (syncPassInp) {
    syncPassInp.addEventListener("input", () => {
      syncPassphrase = syncPassInp.value;
    });
  }

  // Banner pemulihan store terkunci (lihat renderStoreLockedBanner).
  const lockedPassInp = document.getElementById("store-locked-passphrase") as HTMLInputElement | null;
  if (lockedPassInp) {
    lockedPassInp.addEventListener("input", () => {
      syncPassphrase = lockedPassInp.value;
    });
  }
  document.getElementById("btn-store-locked-import")?.addEventListener("click", () => {
    if (!window.confirm("Peringatan keamanan: file backup dapat berisi konfigurasi perintah CLI, plugin, webhook, dan cookie. Hanya impor backup buatanmu sendiri dari sumber tepercaya. Impor yang berhasil akan menggantikan store lama yang terkunci. Lanjutkan?")) return;
    void runAction(() => api.importEncryptedBackup(syncPassphrase));
  });
  document.getElementById("btn-store-locked-reset")?.addEventListener("click", () => {
    if (!window.confirm("Reset store terkunci? Store lama yang tidak bisa dibuka (akun, grup, pengaturan, API key di dalamnya) akan dihapus permanen dan diganti store baru terenkripsi. Tindakan ini tidak bisa dibatalkan.")) return;
    if (!window.confirm("Yakin? Bila kamu masih punya backup .musebackup atau salinan WebDAV, impor/pull lebih aman daripada reset.")) return;
    void runAction(() => api.resetLockedStore("RESET"));
  });
  const readWebDavForm = () => ({
    url: (document.getElementById("wd-url") as HTMLInputElement)?.value || "",
    username: (document.getElementById("wd-user") as HTMLInputElement)?.value || "",
    password: (document.getElementById("wd-pass") as HTMLInputElement)?.value || "",
    filename: (document.getElementById("wd-file") as HTMLInputElement)?.value || "muse-switcher-sync.musebackup",
  });

  document.getElementById("btn-export-backup")?.addEventListener("click", () => {
    void runAction(() => api.exportEncryptedBackup(syncPassphrase));
  });
  document.getElementById("btn-import-backup")?.addEventListener("click", () => {
    // Muse Hub: backup bisa membawa konfigurasi CLI/plugin/webhook/cookie.
    if (!window.confirm("Peringatan keamanan: file backup dapat berisi konfigurasi perintah CLI, plugin, webhook, dan cookie. Hanya impor backup buatanmu sendiri dari sumber tepercaya. Lanjutkan?")) return;
    void runAction(() => api.importEncryptedBackup(syncPassphrase));
  });
  document.getElementById("btn-wd-test")?.addEventListener("click", () => {
    void runAction(async () => {
      const res = await api.testWebDav(readWebDavForm());
      showToast(res.message, !res.ok);
    });
  });
  document.getElementById("btn-wd-push")?.addEventListener("click", () => {
    void runAction(() => api.pushWebDav(readWebDavForm(), syncPassphrase));
  });
  document.getElementById("btn-wd-pull")?.addEventListener("click", () => {
    void runAction(() => api.pullWebDav(readWebDavForm(), syncPassphrase));
  });
  document.getElementById("btn-import-legacy-chrome")?.addEventListener("click", () => {
    if (!window.confirm("Peringatan keamanan: file ini berisi cookie sesi akun. Hanya impor file buatanmu sendiri. Lanjutkan?")) return;
    void runAction(() => api.importLegacyChromeExport());
  });

  document.getElementById("set-auto-updates")?.addEventListener("change", (e) => {
    void runAction(() => api.updateSettings({ autoCheckUpdates: (e.target as HTMLInputElement).checked }));
  });
  document.getElementById("set-auto-approve")?.addEventListener("change", (e) => {
    void runAction(() => api.updateSettings({ autoApprove: (e.target as HTMLInputElement).checked }));
  });
  document.getElementById("set-same-proxy-limit")?.addEventListener("change", (e) => {
    const val = Number((e.target as HTMLSelectElement).value);
    void runAction(() =>
      api.updateSettings({
        sameProxyWarmLimit: val,
        isolateSameProxyKeepAlive: val <= 1,
      })
    );
  });
  document.getElementById("set-pause-bg-conns")?.addEventListener("change", (e) => {
    void runAction(() =>
      api.updateSettings({ pauseBackgroundConnections: (e.target as HTMLInputElement).checked })
    );
  });
  document.getElementById("set-desktop-notify")?.addEventListener("change", (e) => {
    void runAction(() =>
      api.updateSettings({ desktopNotifications: (e.target as HTMLInputElement).checked })
    );
  });
  document.getElementById("set-tray")?.addEventListener("change", (e) => {
    void runAction(() => api.updateSettings({ minimizeToTray: (e.target as HTMLInputElement).checked }));
  });
  document.getElementById("set-sync-interval")?.addEventListener("change", (e) => {
    void runAction(() =>
      api.updateSettings({ silentSyncIntervalMins: Number((e.target as HTMLSelectElement).value) })
    );
  });
  document.getElementById("set-language")?.addEventListener("change", (e) => {
    const next = (e.target as HTMLSelectElement).value as LanguageMode;
    languagePref = next;
    saveLanguagePref(next);
    render();
  });
  document.getElementById("set-theme")?.addEventListener("change", (e) => {
    void runAction(() =>
      api.updateSettings({ theme: (e.target as HTMLSelectElement).value as "system" | "light" | "dark" })
    );
  });
  document.getElementById("btn-save-adapters")?.addEventListener("click", () => {
    const raw = (document.getElementById("site-adapters-json") as HTMLTextAreaElement)?.value || "";
    void runAction(() => api.saveSiteAdapterOverrides(raw));
  });
  document.getElementById("btn-reset-adapters")?.addEventListener("click", () => {
    void runAction(() => api.resetSiteAdapterOverrides());
  });

  const closeCurrentModal = () => {
    if (modal?.kind === "cli_confirm") {
      // Menutup modal konfirmasi (X / klik backdrop) berarti menolak.
      const cid = modal.confirmationId;
      void (async () => {
        await runAction(() => api.respondCliConfirmation({ id: cid, decision: "deny" }));
        if (modal?.kind === "cli_confirm" && modal.confirmationId === cid) {
          await openModal(null);
          syncCliConfirmationModal(snapshot);
        }
      })();
      return;
    }
    if (modal?.kind === "update" && snapshot?.updateState?.hasUpdate && snapshot.updateState.latestVersion) {
      rememberDismissedUpdateVersion(snapshot.updateState.latestVersion);
    }
    void (async () => {
      await openModal(null);
      syncCliConfirmationModal(snapshot);
    })();
  };
  document.querySelectorAll<HTMLElement>("[data-cli-decision]").forEach((el) => {
    el.onclick = () => {
      if (modal?.kind !== "cli_confirm") return;
      const cid = modal.confirmationId;
      const decision = el.dataset.cliDecision as CliConfirmationDecision;
      void (async () => {
        const snap = await runAction(() => api.respondCliConfirmation({ id: cid, decision }));
        if (snap) syncCliConfirmationModal(snap);
      })();
    };
  });
  document.getElementById("btn-close-modal")?.addEventListener("click", closeCurrentModal);
  document.getElementById("btn-cancel-modal")?.addEventListener("click", closeCurrentModal);
  document.getElementById("modal-backdrop")?.addEventListener("click", (e) => {
    if (e.target === e.currentTarget) closeCurrentModal();
  });

  if (modal?.kind === "relay") {
    const rm = modal;
    const cfg = snapshot?.settings.relay;
    document.getElementById("btn-relay-toggle")?.addEventListener("click", () => {
      const nextEnabled = !(cfg?.enabled);
      void runAction(() => api.updateRelayConfig({ enabled: nextEnabled }));
    });
    document.getElementById("btn-relay-tab-lan")?.addEventListener("click", () => {
      rm.tab = "lan";
      render();
    });
    document.getElementById("btn-relay-tab-remote")?.addEventListener("click", () => {
      rm.tab = "remote";
      render();
    });
    document.getElementById("m-relay-lan-select")?.addEventListener("change", (e) => {
      rm.selectedLanIdx = Number((e.target as HTMLSelectElement).value) || 0;
      render();
    });
    document.getElementById("m-relay-port")?.addEventListener("input", (e) => {
      rm.portInput = (e.target as HTMLInputElement).value;
    });
    document.getElementById("btn-save-relay-port")?.addEventListener("click", () => {
      const p = Number(rm.portInput);
      if (!Number.isFinite(p) || p < 1024 || p > 65535) {
        showToast("Rentang port harus antara 1024 ~ 65535", true);
        return;
      }
      void runAction(() => api.updateRelayConfig({ port: Math.round(p) }));
    });
    const runRelayTest = async (targetUrl: string): Promise<void> => {
      const clean = targetUrl.trim();
      if (!clean) {
        rm.diagResult = {
          ok: false,
          normalizedUrl: "",
          summary: "Masukkan alamat relay dulu",
          hint: "Isi alamat Cloudflare Worker lalu klik tes, atau klik asisten diagnosis di bawah dan tempel log deploy.",
          steps: [],
        };
        render();
        return;
      }
      rm.testing = true;
      render();
      try {
        const res = await api.testRelayEndpoint(clean);
        rm.diagResult = res;
        if (res.normalizedUrl) {
          rm.relayUrlInput = res.normalizedUrl;
        }
        showToast(res.ok ? res.summary : `Pemeriksaan gagal: ${res.summary}`, !res.ok);
      } catch (err) {
        rm.diagResult = {
          ok: false,
          normalizedUrl: clean,
          summary: "Pemeriksaan gagal dijalankan",
          hint: String((err as Error)?.message || err),
          steps: [],
        };
      } finally {
        rm.testing = false;
        render();
      }
    };
    document.getElementById("m-relay-url")?.addEventListener("input", (e) => {
      rm.relayUrlInput = (e.target as HTMLInputElement).value;
    });
    document.getElementById("btn-test-relay-url")?.addEventListener("click", () => {
      void runRelayTest(rm.relayUrlInput);
    });
    document.getElementById("btn-save-relay-url")?.addEventListener("click", () => {
      const url = rm.relayUrlInput.trim();
      void (async () => {
        await runAction(() => api.updateRelayConfig({ relayUrl: url, enabled: true }));
        if (url) {
          await runRelayTest(url);
        } else {
          rm.diagResult = null;
          render();
        }
      })();
    });
    document.getElementById("btn-toggle-troubleshoot")?.addEventListener("click", () => {
      rm.troubleshootOpen = !rm.troubleshootOpen;
      render();
    });
    document.getElementById("m-relay-troubleshoot")?.addEventListener("input", (e) => {
      rm.troubleshootInput = (e.target as HTMLTextAreaElement).value;
    });
    document.getElementById("btn-run-troubleshoot")?.addEventListener("click", () => {
      const outcome = diagnoseRelayLogText(rm.troubleshootInput || "");
      rm.troubleshootOutcome = outcome;
      if (outcome.extractedUrl) {
        rm.relayUrlInput = outcome.extractedUrl;
        render();
        void runRelayTest(outcome.extractedUrl);
      } else {
        render();
      }
    });
    document.getElementById("btn-copy-fix-cmd")?.addEventListener("click", (e) => {
      const cmd = (e.currentTarget as HTMLElement).dataset.cmd || "";
      if (cmd) {
        void navigator.clipboard?.writeText(cmd).catch(() => {});
        showToast("Perintah perbaikan sudah disalin ke clipboard");
      }
    });
    document.getElementById("btn-copy-lan-pair")?.addEventListener("click", () => {
      const lanUrls = snapshot?.relayState?.lanUrls || [];
      const base = lanUrls[Math.min(rm.selectedLanIdx, Math.max(0, lanUrls.length - 1))] || "";
      const link = base && cfg?.token ? `${base}/#pair=${cfg.token}` : snapshot?.relayState?.pairUrl || "";
      if (link) {
        void navigator.clipboard?.writeText(link).catch(() => {});
        showToast("Tautan pairing jaringan lokal sudah disalin");
      }
    });
    document.getElementById("btn-open-lan-preview")?.addEventListener("click", () => {
      const lanUrls = snapshot?.relayState?.lanUrls || [];
      const base = lanUrls[Math.min(rm.selectedLanIdx, Math.max(0, lanUrls.length - 1))] || "";
      const link = base && cfg?.token ? `${base}/#pair=${cfg.token}` : snapshot?.relayState?.pairUrl || "";
      if (link) void runAction(() => api.openExternalUrl(link));
    });
    document.getElementById("btn-copy-remote-pair")?.addEventListener("click", () => {
      const link = snapshot?.relayState?.remotePairUrl || "";
      if (link) {
        void navigator.clipboard?.writeText(link).catch(() => {});
        showToast("Tautan pairing terenkripsi internet sudah disalin");
      }
    });
    document.getElementById("btn-reset-relay-secrets")?.addEventListener("click", () => {
      if (!confirm("Atur ulang kunci pairing? Kode QR lama dan ponsel yang sudah ter-pairing akan langsung terputus dan harus memindai ulang.")) return;
      void runAction(() => api.resetRelaySecrets());
    });
  }

  if (modal?.kind === "downloads") {
    document.querySelectorAll<HTMLElement>("[data-cancel-download]").forEach((el) => {
      el.onclick = () => void runAction(() => api.cancelDownload(el.dataset.cancelDownload!));
    });
    document.querySelectorAll<HTMLElement>("[data-reveal-download]").forEach((el) => {
      el.onclick = () => void runAction(() => api.revealDownload(el.dataset.revealDownload!));
    });
    document.getElementById("btn-open-downloads-dir")?.addEventListener("click", () => {
      void runAction(() => api.revealDownload(""));
    });
    document.getElementById("btn-clear-downloads")?.addEventListener("click", () => {
      void runAction(async () => {
        await api.clearFinishedDownloads();
        if ((snapshot?.downloads || []).length === 0) await openModal(null);
      });
    });
  }

  if (modal?.kind === "update") {
    document.getElementById("btn-dismiss-update-later")?.addEventListener("click", closeCurrentModal);
    document.getElementById("btn-modal-recheck")?.addEventListener("click", () => {
      void runAction(() => api.checkForUpdates(false));
    });
    document.getElementById("btn-install-update-now")?.addEventListener("click", () => {
      void runAction(() => api.installUpdate());
    });
    document.getElementById("btn-open-release-url")?.addEventListener("click", () => {
      const url = snapshot?.updateState?.releaseUrl;
      if (url) void runAction(() => api.openExternalUrl(url));
    });
  }

  if (modal?.kind === "account") {
    const m = modal;
    // Impor cookie adalah jalur legacy: tersembunyi di "Opsi lanjutan".
    // Ingat status bukanya agar tidak tertutup lagi saat modal dirender ulang.
    document.getElementById("m-acc-advanced")?.addEventListener("toggle", (ev) => {
      m.advancedOpen = (ev.currentTarget as HTMLDetailsElement).open;
    });
    document.getElementById("btn-test-proxy")?.addEventListener("click", () => {
      const proxy = (document.getElementById("m-acc-proxy") as HTMLInputElement)?.value || "";
      m.alias = (document.getElementById("m-acc-alias") as HTMLInputElement)?.value || "";
      m.email = (document.getElementById("m-acc-email") as HTMLInputElement)?.value || m.email || "";
      m.note = (document.getElementById("m-acc-note") as HTMLInputElement)?.value || "";
      m.tags = (document.getElementById("m-acc-tags") as HTMLInputElement)?.value || "";
      m.proxyUrl = proxy;
      m.timezone = (document.getElementById("m-acc-tz") as HTMLInputElement)?.value || "";
      m.cookieText = (document.getElementById("m-acc-cookie") as HTMLTextAreaElement)?.value || "";
      m.proxyTestMsg = "Mengukur kecepatan…";
      render();
      void runAction(async () => {
        const res = await api.testProxy(proxy);
        m.proxyTestMsg = res.message;
        render();
      });
    });

    document.getElementById("btn-submit-account")?.addEventListener("click", () => {
      const alias = (document.getElementById("m-acc-alias") as HTMLInputElement)?.value || "";
      const emailEl = document.getElementById("m-acc-email") as HTMLInputElement | null;
      const email = emailEl ? emailEl.value.trim() : undefined;
      const note = (document.getElementById("m-acc-note") as HTMLInputElement)?.value || "";
      const tagsRaw = (document.getElementById("m-acc-tags") as HTMLInputElement)?.value || "";
      const tags = tagsRaw
       .split(/[,,, ;; ]+/)
       .map((t) => t.trim())
       .filter(Boolean);
      const proxyUrl = (document.getElementById("m-acc-proxy") as HTMLInputElement)?.value || "";
      const timezone = (document.getElementById("m-acc-tz") as HTMLInputElement)?.value || "";
      const cookieText = (document.getElementById("m-acc-cookie") as HTMLTextAreaElement)?.value || "";
      void runAction(async () => {
        if (m.editingId) {
          await api.updateAccount({
            accountId: m.editingId,
            alias,
            email: emailEl ? (email || null) : undefined,
            note,
            tags,
            proxyUrl: proxyUrl || null,
            timezone: timezone || null,
            cookieText: cookieText || undefined,
          });
        } else {
          await api.createAccount({ alias, note, tags, proxyUrl, timezone, cookieText });
        }
        await openModal(null);
      });
    });
  }

  if (modal?.kind === "quick_prompts") {
    const m = modal;
    document.querySelectorAll<HTMLElement>("[data-edit-prompt]").forEach((el) => {
      el.onclick = () => {
        const qp = (snapshot?.quickPrompts || []).find((p) => p.id === el.dataset.editPrompt);
        if (!qp) return;
        m.editingId = qp.id;
        m.label = qp.label;
        m.content = qp.content;
        render();
      };
    });
    document.querySelectorAll<HTMLElement>("[data-delete-prompt]").forEach((el) => {
      el.onclick = () => {
        void runAction(() => api.deleteQuickPrompt(el.dataset.deletePrompt!));
      };
    });
    document.getElementById("btn-submit-prompt")?.addEventListener("click", () => {
      const label = (document.getElementById("m-qp-label") as HTMLInputElement)?.value || "";
      const content = (document.getElementById("m-qp-content") as HTMLTextAreaElement)?.value || "";
      void runAction(async () => {
        await api.upsertQuickPrompt({ id: m.editingId || undefined, label, content });
        m.editingId = null;
        m.label = "";
        m.content = "";
        render();
      });
    });
  }

  if (modal?.kind === "workspace") {
    const m = modal;
    document.querySelectorAll<HTMLElement>("[data-ws-icon]").forEach((el) => {
      el.onclick = () => {
        m.icon = normalizeWorkspaceIcon(el.dataset.wsIcon);
        document
          .querySelectorAll<HTMLElement>("[data-ws-icon]")
          .forEach((x) => x.classList.toggle("selected", x === el));
      };
    });
    document.getElementById("btn-submit-workspace")?.addEventListener("click", () => {
      const checkedIds = (sel: string) =>
        Array.from(document.querySelectorAll<HTMLInputElement>(sel)).map(
          (cb) => cb.dataset.wsSkill || cb.dataset.wsPrompt || ""
        );
      const checked = validateWorkspaceDraft({
        id: m.editingId || undefined,
        name: (document.getElementById("m-ws-name") as HTMLInputElement)?.value || "",
        accountId: (document.getElementById("m-ws-account") as HTMLSelectElement)?.value || null,
        groupId: (document.getElementById("m-ws-group") as HTMLSelectElement)?.value || null,
        section: (document.getElementById("m-ws-section") as HTMLSelectElement)?.value || "accounts",
        note: (document.getElementById("m-ws-note") as HTMLTextAreaElement)?.value || "",
        icon: m.icon,
        skillIds: checkedIds("[data-ws-skill]:checked"),
        applySkills: (document.getElementById("m-ws-apply-skills") as HTMLInputElement)?.checked === true,
        quickPromptIds: checkedIds("[data-ws-prompt]:checked"),
        projectUrl: (document.getElementById("m-ws-url") as HTMLInputElement)?.value || "",
        folderPath: (document.getElementById("m-ws-folder") as HTMLInputElement)?.value || "",
      });
      if (!checked.ok) {
        showToast(
          checked.error === "name_empty"
            ? t("wsNameEmpty", languagePref)
            : checked.error === "url_invalid"
              ? t("wsUrlInvalid", languagePref)
              : `${t("wsName", languagePref)} maks ${WORKSPACE_NAME_MAX} / ${t("wsNote", languagePref)} maks ${WORKSPACE_NOTE_MAX}`,
          true
        );
        return;
      }
      void runAction(async () => {
        await api.upsertWorkspace(checked.draft);
        await openModal(null);
      });
    });
  }

  if (modal?.kind === "group") {
    const m = modal;
    document.getElementById("btn-submit-group")?.addEventListener("click", () => {
      const name = (document.getElementById("m-grp-name") as HTMLInputElement)?.value || "";
      const members: MemberKey[] = [];
      document.querySelectorAll<HTMLInputElement>("[data-grp-member]:checked").forEach((cb) => {
        const [kind, id] = cb.dataset.grpMember!.split(":") as [MemberKind, string];
        members.push({ kind, id });
      });
      void runAction(async () => {
        if (m.editingId) await api.updateGroupChat(m.editingId, name, members);
        else await api.createGroupChat(name, members);
        await openModal(null);
      });
    });
  }

  if (modal?.kind === "external_agents") {
    const m = modal;
    document.getElementById("m-ext-kind")?.addEventListener("change", (e) => {
      m.agentKind = (e.target as HTMLSelectElement).value as ExternalAgentKind;
      render();
    });
    document.querySelectorAll<HTMLElement>("[data-ext-preset]").forEach((el) => {
      el.onclick = () => {
        const p = el.dataset.extPreset;
        if (p === "openai") Object.assign(m, { agentKind: "openai_api", name: "GPT-4o", baseUrl: "https://api.openai.com/v1", model: "gpt-4o" });
        if (p === "deepseek") Object.assign(m, { agentKind: "openai_api", name: "DeepSeek", baseUrl: "https://api.deepseek.com/v1", model: "deepseek-chat" });
        if (p === "ollama") Object.assign(m, { agentKind: "openai_api", name: "Ollama-Qwen", baseUrl: "http://127.0.0.1:11434/v1", model: "qwen2.5:14b" });
        if (p === "claude") Object.assign(m, { agentKind: "local_cli", name: "Claude-Code", command: "claude", args: "-p" });
        if (p === "codex") Object.assign(m, { agentKind: "local_cli", name: "Codex-CLI", command: "codex", args: "exec {prompt}" });
        render();
      };
    });
    document.querySelectorAll<HTMLElement>("[data-del-ext]").forEach((el) => {
      el.onclick = () => {
        void runAction(() => api.deleteExternalAgent(el.dataset.delExt!));
      };
    });
    document.getElementById("btn-submit-ext")?.addEventListener("click", () => {
      const name = (document.getElementById("m-ext-name") as HTMLInputElement)?.value || "";
      const baseUrl = (document.getElementById("m-ext-url") as HTMLInputElement)?.value || "";
      const model = (document.getElementById("m-ext-model") as HTMLInputElement)?.value || "";
      const apiKey = (document.getElementById("m-ext-key") as HTMLInputElement)?.value || "";
      const command = (document.getElementById("m-ext-cmd") as HTMLInputElement)?.value || "";
      const argsRaw = (document.getElementById("m-ext-args") as HTMLInputElement)?.value || "";
      const workdir = (document.getElementById("m-ext-workdir") as HTMLInputElement)?.value || "";
      void runAction(async () => {
        await api.upsertExternalAgent({
          kind: m.agentKind,
          name,
          baseUrl,
          apiKey,
          model,
          command,
          args: argsRaw.split(/\s+/).filter(Boolean),
          workdir: workdir || null,
        });
        m.name = "";
        render();
      }, "Agent eksternal sudah ditambahkan");
    });
  }

  if (modal?.kind === "group_knowledge") {
    const m = modal;
    const syncDrafts = () => {
      const ctxEl = document.getElementById("m-gk-ctx") as HTMLTextAreaElement | null;
      if (ctxEl) m.sharedContext = ctxEl.value;
      document.querySelectorAll<HTMLInputElement>("[data-gk-role]").forEach((inp) => {
        m.memberRoles[inp.dataset.gkRole!] = inp.value;
      });
    };
    document.querySelectorAll<HTMLElement>("[data-gk-tab]").forEach((el) => {
      el.onclick = () => {
        syncDrafts();
        m.tab = el.dataset.gkTab as "context" | "skills" | "roles";
        render();
      };
    });
    document.querySelectorAll<HTMLElement>("[data-gk-import-skill]").forEach((el) => {
      el.onclick = () => {
        const sk = snapshot?.skills.find((s) => s.id === el.dataset.gkImportSkill);
        if (!sk) return;
        m.sharedSkills.push({
          id: crypto.randomUUID(),
          name: sk.name,
          description: sk.description,
          content: sk.content,
          enabled: true,
          globalSkillId: sk.id,
        });
        render();
      };
    });
    document.querySelectorAll<HTMLInputElement>("[data-gk-toggle-skill]").forEach((el) => {
      el.onchange = () => {
        const idx = Number(el.dataset.gkToggleSkill);
        if (m.sharedSkills[idx]) m.sharedSkills[idx].enabled = el.checked;
      };
    });
    document.querySelectorAll<HTMLElement>("[data-gk-del-skill]").forEach((el) => {
      el.onclick = () => {
        m.sharedSkills.splice(Number(el.dataset.gkDelSkill), 1);
        render();
      };
    });
    document.getElementById("btn-submit-gk")?.addEventListener("click", () => {
      syncDrafts();
      const memberRoles = Object.entries(m.memberRoles)
       .filter(([, role]) => role.trim())
       .map(([keyStr, role]) => {
          const [kind, id] = keyStr.split(":") as [MemberKind, string];
          return { member: { kind, id }, role };
        });
      void runAction(async () => {
        await api.updateGroupKnowledge({
          groupId: m.groupId,
          sharedContext: m.sharedContext,
          sharedSkills: m.sharedSkills,
          memberRoles,
        });
        await openModal(null);
      }, "Pengetahuan & Skill grup tersimpan");
    });
  }

  if (modal?.kind === "skill_editor") {
    const m = modal;
    document.getElementById("btn-submit-skill")?.addEventListener("click", () => {
      void runAction(async () => {
        await api.upsertSkill({
          id: m.editingId || undefined,
          name: (document.getElementById("m-sk-name") as HTMLInputElement).value,
          slug: (document.getElementById("m-sk-slug") as HTMLInputElement).value,
          category: (document.getElementById("m-sk-cat") as HTMLInputElement).value,
          scope: (document.getElementById("m-sk-scope") as HTMLSelectElement).value as SkillScope,
          description: (document.getElementById("m-sk-desc") as HTMLInputElement).value,
          content: (document.getElementById("m-sk-content") as HTMLTextAreaElement).value,
        });
        await openModal(null);
      }, "Skill tersimpan");
    });
  }

  if (modal?.kind === "plugin_install") {
    const m = modal;
    document.getElementById("btn-fill-sample-plugin")?.addEventListener("click", () => {
      m.rawJson = SAMPLE_CUSTOM_PLUGIN_MANIFEST;
      render();
    });
    document.getElementById("btn-submit-plugin")?.addEventListener("click", () => {
      const raw = (document.getElementById("m-pl-json") as HTMLTextAreaElement).value;
      void runAction(async () => {
        await api.installCustomPlugin(raw);
        await openModal(null);
      });
    });
  }

  if (modal?.kind === "plugin_config") {
    const m = modal;
    document.getElementById("btn-submit-plugin-cfg")?.addEventListener("click", () => {
      void runAction(async () => {
        if (m.pluginId === "builtin-auto-approve") {
          const cooldownMs = Number((document.getElementById("m-pc-cooldown") as HTMLInputElement).value || 4000);
          const extraDangerKeywords = (document.getElementById("m-pc-danger") as HTMLInputElement).value || "";
          await api.updatePluginConfig(m.pluginId, { cooldownMs, extraDangerKeywords });
        } else if (m.pluginId === "builtin-quota-keepalive") {
          const intervalMins = Number((document.getElementById("m-pc-interval") as HTMLInputElement).value || 15);
          await api.updatePluginConfig(m.pluginId, { intervalMins });
        } else {
          const css = (document.getElementById("m-pc-css") as HTMLTextAreaElement).value || "";
          await api.updatePluginConfig(m.pluginId, {}, css);
        }
        await openModal(null);
      });
    });
  }
}

// Global Native macOS Titlebar Drag, Double-Click Zoom & ⌘\ Sidebar Toggle
function setupNativeWindowInteractions(): void {
  const isInteractiveTarget = (target: EventTarget | null): boolean => {
    const el = target instanceof HTMLElement ? target : null;
    if (!el) return true;
    return Boolean(el.closest("button, a, input, select, textarea, [data-no-drag]"));
  };

  document.addEventListener("mousedown", (e) => {
    if (e.button !== 0 || e.detail > 1) return;
    const el = e.target instanceof HTMLElement ? e.target : null;
    if (!el?.closest("[data-window-drag]")) return;
    if (isInteractiveTarget(el)) return;
    e.preventDefault();
    void api.startWindowDrag();
  });

  document.addEventListener("dblclick", (e) => {
    const el = e.target instanceof HTMLElement ? e.target : null;
    if (!el?.closest("[data-window-drag]")) return;
    if (isInteractiveTarget(el)) return;
    void api.toggleWindowZoom();
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && modal && !appLocked) {
      e.preventDefault();
      void openModal(null);
      return;
    }
    // Ctrl+Alt+1..9 / Cmd+Option+1..9: aktifkan workspace urutan tampilan ke-n.
    // Tidak bentrok dengan ganti akun Ctrl/Cmd+1..9 (tanpa Alt) di bawah.
    const wsIdx = workspaceShortcutIndex(e);
    if (wsIdx !== null && !appLocked && !modal) {
      const target = e.target as HTMLElement | null;
      const typing =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        target?.isContentEditable === true;
      if (!typing && snapshot) {
        const ws = sortWorkspaces(snapshot.workspaces || [])[wsIdx];
        if (ws) {
          e.preventDefault();
          activateWorkspaceById(ws);
          return;
        }
      }
    }
    const mod = e.metaKey || e.ctrlKey;
    if (!mod || e.altKey || appLocked) return;
    const k = e.key.toLowerCase();
    if (k === "k") {
      e.preventDefault();
      if (modal?.kind === "command_palette") void openModal(null);
      else void openModal({ kind: "command_palette", query: "" });
      return;
    }
    if (k === "m") {
      e.preventDefault();
      document.getElementById("btn-toggle-mini-mode")?.click();
      return;
    }
    if (e.key === "=" || e.key === "+") {
      e.preventDefault();
      void api.setActiveMuseZoom(0.1).then((r) => showToast(`${bi("Zoom halaman", "Zoom")}: ${r.zoomPercent}%`));
      return;
    }
    if (e.key === "-") {
      e.preventDefault();
      void api.setActiveMuseZoom(-0.1).then((r) => showToast(`${bi("Zoom halaman", "Zoom")}: ${r.zoomPercent}%`));
      return;
    }
    if (e.key === "0") {
      e.preventDefault();
      void api.setActiveMuseZoom(0).then((r) => showToast(`${bi("Zoom halaman", "Zoom")}: ${r.zoomPercent}%`));
      return;
    }
    if (e.key === "\\") {
      e.preventDefault();
      void toggleSidebar();
      return;
    }
    if (isWinPlatform() && snapshot && snapshot.accounts.length > 0 && !modal) {
      if (e.key >= "1" && e.key <= "9") {
        const idx = Number(e.key) - 1;
        if (idx < snapshot.accounts.length) {
          e.preventDefault();
          void runAction(() => api.selectAccount(snapshot!.accounts[idx].id));
        }
      } else if (e.key === "[" || e.key === "]") {
        const cur = snapshot.accounts.findIndex((a) => a.id === snapshot!.activeAccountId);
        const len = snapshot.accounts.length;
        const nextIdx = e.key === "[" ? (cur <= 0 ? len - 1 : cur - 1) : (cur < 0 ? 0 : (cur + 1) % len);
        e.preventDefault();
        void runAction(() => api.selectAccount(snapshot!.accounts[nextIdx].id));
      }
    }
  });
}

function patchUpdateProgressInPlace(next: ManagerSnapshot): boolean {
  const prevUpd = snapshot?.updateState;
  const nextUpd = next.updateState;
  if (!prevUpd || !nextUpd) return false;
  const bothUpdating =
    (prevUpd.status === "downloading" || prevUpd.status === "installing") &&
    (nextUpd.status === "downloading" || nextUpd.status === "installing");
  if (!bothUpdating) return false;
  if (snapshot?.activeSection !== next.activeSection) return false;
  if (snapshot?.notice !== next.notice) return false;

  const pct = Math.round((nextUpd.progress || 0) * 100);
  const bars = document.querySelectorAll<HTMLElement>("[data-upd-progress-bar]");
  if (bars.length === 0) return false;

  bars.forEach((bar) => {
    bar.style.width = `${pct}%`;
  });
  document.querySelectorAll<HTMLElement>("[data-upd-progress-pct]").forEach((el) => {
    el.textContent = `${pct}%`;
  });
  document.querySelectorAll<HTMLElement>("[data-upd-progress-msg]").forEach((el) => {
    el.textContent = nextUpd.message || "Memperbarui otomatis…";
  });
  const topPill = document.getElementById("btn-open-update-modal");
  if (topPill) topPill.innerHTML = `${ICO.download} Memperbarui ${pct}%`;
  const setBtn = document.getElementById("btn-open-update-modal-settings");
  if (setBtn) setBtn.innerHTML = `${ICO.download} Memperbarui ${pct}%`;
  return true;
}

function patchDownloadProgressInPlace(next: ManagerSnapshot): boolean {
  const prevDls = snapshot?.downloads || [];
  const nextDls = next.downloads || [];
  if (prevDls.length === 0 || prevDls.length !== nextDls.length) return false;
  if (snapshot?.activeSection !== next.activeSection) return false;
  if (snapshot?.notice !== next.notice) return false;
  if (snapshot?.activeAccountId !== next.activeAccountId) return false;
  const sameShape = prevDls.every((d, i) => d.id === nextDls[i].id && d.status === nextDls[i].status);
  if (!sameShape) return false;
  const hasActive = nextDls.some((d) => d.status === "downloading");
  if (!hasActive) return false;

  const summary = summarizeDownloads(nextDls);
  const metaEl = document.querySelector<HTMLElement>("[data-dl-pill-meta]");
  const barEl = document.querySelector<HTMLElement>("[data-dl-pill-bar]");
  if (metaEl) metaEl.textContent = summary.metaText;
  if (barEl) {
    barEl.classList.toggle("indeterminate", !summary.hasKnownTotal);
    barEl.style.width = `${summary.hasKnownTotal ? summary.pct.toFixed(1) : "38"}%`;
  }

  for (const d of nextDls) {
    if (d.status !== "downloading") continue;
    const hasTot = (d.totalBytes || 0) > 0;
    const pct = hasTot ? Math.min(100, Math.round((d.receivedBytes / d.totalBytes) * 100)) : 0;
    const itemMeta = document.querySelector<HTMLElement>(`[data-dl-item-meta="${d.id}"]`);
    if (itemMeta) {
      itemMeta.textContent = hasTot
        ? `${formatDownloadSize(d.receivedBytes)} / ${formatDownloadSize(d.totalBytes)} (${pct}%)`
        : `${formatDownloadSize(d.receivedBytes)} · Mengunduh…`;
    }
    const itemBar = document.querySelector<HTMLElement>(`[data-dl-item-bar="${d.id}"]`);
    if (itemBar) {
      itemBar.classList.toggle("syncing", !hasTot);
      itemBar.style.width = `${hasTot ? pct : 36}%`;
    }
  }
  return Boolean(metaEl || modal?.kind === "downloads");
}

async function init(): Promise<void> {
  setupNativeWindowInteractions();
  api.onSnapshot((next) => {
    document.documentElement.dataset.platform = next.platform || "darwin";
    if (patchUpdateProgressInPlace(next) || patchDownloadProgressInPlace(next)) {
      snapshot = next;
      // Gerbang CLI tidak boleh tertelan patch progres unduhan/update.
      if ((next.pendingCliConfirmations?.length ?? 0) > 0 || modal?.kind === "cli_confirm") {
        syncCliConfirmationModal(next);
      }
      return;
    }
    snapshot = next;
    render();
    syncCliConfirmationModal(next);
    maybeAutoPromptUpdate(next);
  });
  snapshot = await api.getSnapshot();
  document.documentElement.dataset.platform = snapshot.platform || "darwin";
  render();
  syncCliConfirmationModal(snapshot);
  maybeAutoPromptUpdate(snapshot);
}

void init();
