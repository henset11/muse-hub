export type MemberKind = "muse" | "api" | "cli";
export type AuthState = "unknown" | "authenticated" | "logged_out";
export type ThemeMode = "system" | "light" | "dark";
export type LanguageMode = "auto" | "id-ID" | "zh-CN" | "en-US";
export type AppSection = "accounts" | "groups" | "skills_plugins" | "sync" | "settings";

export interface ScheduledTaskItem {
  id: string;
  accountId: string;
  accountAlias: string;
  title: string;
  schedule: string;
  status: string;
}

export interface SharedCapabilityItem {
  id: string;
  kind: "skill" | "mcp";
  name: string;
  description: string;
  content?: string;
  mcpUrl?: string;
  mcpTransport?: string;
  mcpCommand?: string;
  sourceAccountId: string;
  sourceAccountAlias: string;
  syncedAccountIds: string[];
  updatedAtMs: number;
}

export interface MemberKey {
  kind: MemberKind;
  id: string;
}

export interface QuotaDetail {
  planLabel: string;
  planValue: string;
  planSubtext: string | null;
  planUsedPercent: number | null;
  extraLabel: string | null;
  extraValue: string | null;
  extraSubtext: string | null;
  extraUsedPercent: number | null;
  /** Waktu reset kuota mingguan (ms epoch) bila backend menyediakannya. */
  resetAtMs?: number | null;
}

export interface MuseAccountRecord {
  id: string;
  alias: string;
  email: string | null;
  displayName: string | null;
  note: string;
  createdAtMs: number;
  autoAlias: boolean;
  proxyUrl: string | null;
  timezone: string | null;
  avatarUrl: string | null;
  quotaText: string | null;
  quotaPercent: number | null;
  quotaDetail: QuotaDetail | null;
  authState: AuthState;
  cookieExpiresAtMs: number | null;
  cookieSessionOnly: boolean;
  lastSyncedAtMs: number | null;
  pinned?: boolean;
  tags?: string[];
  /** Bisukan notifikasi desktop untuk akun ini. */
  notificationsMuted?: boolean;
  /** Balasan selesai yang belum dilihat (reset saat akun dibuka). */
  unreadCount?: number;
  /** Aktivitas terakhir (dibuka / balasan selesai) untuk urutan aktivitas. */
  lastActivityAtMs?: number | null;
  /** Penanda peringatan kuota: kunci siklus + ambang tertinggi yang sudah diperingatkan. */
  quotaWarnedCycleKey?: string | null;
  quotaWarnedLevel?: number;
}

export interface QuickPromptRecord {
  id: string;
  label: string;
  content: string;
}

/**
 * Mode Proyek / Workspace: tombol pintas sekali klik untuk satu proyek —
 * akun tujuan, grup aktif, halaman tujuan, preset skill, pilihan prompt
 * cepat, tautan & folder proyek, ikon, dan catatan. Aktivasi hanya
 * berpindah tampilan dan (bila applySkills) menyalakan/mematikan skill
 * global sesuai preset; tidak pernah menjalankan CLI/prompt/file apa pun.
 * Field preset bersifat aditif: store/backup lama tanpa field ini tetap
 * terbaca dengan nilai bawaan kosong.
 */
export interface WorkspaceRecord {
  id: string;
  name: string;
  accountId: string | null;
  groupId: string | null;
  section: AppSection;
  note: string;
  /** Emoji ikon dari daftar yang diizinkan (WORKSPACE_ICONS). */
  icon: string;
  /** Skill global (scope bukan group_chat) dalam preset. */
  skillIds: string[];
  /** Bila true, aktivasi menyetel enabled skill global persis skillIds. */
  applySkills: boolean;
  /** Prompt cepat yang ditampilkan saat workspace ini aktif; kosong = semua. */
  quickPromptIds: string[];
  /** Tautan proyek (hanya http/https), dibuka manual lewat tombol. */
  projectUrl: string;
  /** Folder proyek lokal, dibuka manual lewat tombol bila masih ada. */
  folderPath: string;
  createdAtMs: number;
  updatedAtMs: number;
  lastUsedAtMs: number | null;
}

export interface AccountPageError {
  accountId: string;
  message: string;
}

export interface AccountBotState {
  accountId: string;
  status: "idle" | "working" | "needs_auth";
}

export interface DownloadItemRecord {
  id: string;
  filename: string;
  path: string;
  receivedBytes: number;
  totalBytes: number;
  status: "downloading" | "done" | "error" | "canceled";
  error?: string | null;
  updatedAtMs: number;
}

export type ExternalAgentKind = "openai_api" | "local_cli";

export interface ExternalAgentRecord {
  id: string;
  kind: ExternalAgentKind;
  name: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  command: string;
  args: string[];
  workdir: string | null;
  createdAtMs: number;
}

export type SkillScope = "global" | "muse_chat" | "group_chat";

export interface SkillRecord {
  id: string;
  name: string;
  slug: string;
  description: string;
  category: string;
  content: string;
  enabled: boolean;
  scope: SkillScope;
  sourcePath: string | null;
  pluginId: string | null;
  updatedAtMs: number;
}

export interface PluginSlashCommand {
  command: string;
  title: string;
  description: string;
  template: string;
}

export interface PluginWebhookAction {
  id: string;
  name: string;
  description: string;
  url: string;
  method: "POST" | "GET";
  headers: Record<string, string>;
  bodyTemplate: string;
  insertMode: "append_composer" | "copy" | "notify";
}

export interface PluginRecord {
  id: string;
  name: string;
  version: string;
  description: string;
  author: string;
  builtin: boolean;
  enabled: boolean;
  category: "automation" | "ui" | "prompt" | "connector" | "bundle";
  config: Record<string, unknown>;
  customCss?: string;
  slashCommands?: PluginSlashCommand[];
  webhooks?: PluginWebhookAction[];
  bundledSkills?: Array<{
    name: string;
    slug?: string;
    description: string;
    category?: string;
    content: string;
  }>;
  updatedAtMs: number;
}

export type GroupReplyStatus =
  | "queued"
  | "sending"
  | "streaming"
  | "done"
  | "needs_auth"
  | "error";

export interface GroupSharedSkill {
  id: string;
  name: string;
  description: string;
  content: string;
  enabled: boolean;
  globalSkillId?: string | null;
}

export interface GroupMemberRole {
  member: MemberKey;
  role: string;
}

export type GroupWorkflowMode = "parallel" | "review" | "a2a_relay";

export interface GroupThreadBinding {
  member: MemberKey;
  threadUrl: string;
  updatedAtMs: number;
}

export interface GroupChatMessage {
  id: string;
  role: "user" | "assistant";
  sender: MemberKey | null;
  senderName: string;
  content: string;
  createdAtMs: number;
  status: GroupReplyStatus;
  targets: MemberKey[];
  error: string | null;
  stageLabel?: string | null;
  hopDepth?: number;
  autoRoutedChannel?: string | null;
}

export interface GroupChatRecord {
  id: string;
  name: string;
  members: MemberKey[];
  createdAtMs: number;
  messages: GroupChatMessage[];
  sharedContext: string;
  sharedSkills: GroupSharedSkill[];
  memberRoles: GroupMemberRole[];
  workflowMode: GroupWorkflowMode;
  maxRelayHops: number;
  /** Windows mengirim peta "kind:id" -> URL; macOS mengirim daftar. */
  threadBindings: GroupThreadBinding[] | Record<string, string>;
}

export interface SiteAdapterConfig {
  id: string;
  name: string;
  hostPatterns: string[];
  composerSelectors: string[];
  sendButtonSelectors: string[];
  stopButtonSelectors: string[];
  messageListSelectors: string[];
  assistantMessageSelectors: string[];
  newChatSelectors: string[];
  newChatUrl: string | null;
  threadUrlPatterns: string[];
  transientStatusWords: string[];
  chatApiPatterns: string[];
  preferEnterSubmit: boolean;
  asyncAgent: boolean;
}

export interface SiteAdaptersSnapshot {
  adapters: SiteAdapterConfig[];
  hasOverrides: boolean;
  overrideJson: string;
}

export interface WebDavConfig {
  url: string;
  username: string;
  password: string;
  filename: string;
}

export interface RelayConfig {
  enabled: boolean;
  port: number;
  token: string;
  relayUrl: string;
  roomId: string;
  e2eeKey: string;
  mobileBaseUrl: string;
}

export interface RelayState {
  running: boolean;
  port: number;
  lanUrls: string[];
  pairUrl: string | null;
  remoteConnected: boolean;
  remotePairUrl: string | null;
  lastClientAtMs: number | null;
  connectedPeers: number;
  error: string | null;
}

export interface AppSettings {
  theme: ThemeMode;
  language?: LanguageMode;
  minimizeToTray: boolean;
  globalShortcut: string;
  autoApprove: boolean;
  isolateSameProxyKeepAlive: boolean;
  sameProxyWarmLimit?: number;
  pauseBackgroundConnections?: boolean;
  desktopNotifications?: boolean;
  /** Urutan daftar akun: manual (bawaan) atau aktivitas terbaru. */
  accountSortMode?: "manual" | "activity";
  silentSyncIntervalMins: number;
  skillsWatchDir: string;
  webdav: WebDavConfig;
  autoCheckUpdates?: boolean;
  relay?: RelayConfig;
}

export type UpdateStatusKind =
  | "idle"
  | "checking"
  | "available"
  | "up_to_date"
  | "downloading"
  | "installing"
  | "error";

export interface UpdateState {
  status: UpdateStatusKind;
  currentVersion: string;
  latestVersion: string | null;
  hasUpdate: boolean;
  releaseTitle: string | null;
  releaseNotes: string | null;
  releaseUrl: string | null;
  downloadUrl: string | null;
  checksumUrl: string | null;
  assetName: string | null;
  assetSize: number | null;
  publishedAt: string | null;
  checkedAtMs: number | null;
  progress: number;
  message: string | null;
}

export interface ProxyTestResult {
  ok: boolean;
  latencyMs: number;
  statusCode: number | null;
  targetHost: string;
  usedProxy: boolean;
  message: string;
}

export interface CookieSpec {
  name: string;
  value: string;
  domain: string;
  path: string;
  secure: boolean;
  httpOnly: boolean;
  sameSite?: "lax" | "strict" | "none" | "unspecified";
  expirationDate?: number;
  hostOnly?: boolean;
  session?: boolean;
}

export interface CookieExpirySummary {
  expiresAtMs: number | null;
  sessionOnly: boolean;
}

export interface SyncImportSummary {
  addedAccounts: number;
  updatedAccounts: number;
  importedCookieAccounts: number;
  mergedGroups: number;
  mergedWorkspaces?: number;
  mergedExternalAgents: number;
  mergedSkills: number;
  mergedPlugins: number;
}

export interface WebDavTestResult {
  ok: boolean;
  remoteUrl: string;
  fileExists: boolean;
  message: string;
}

export interface WebDavPushResult {
  remoteUrl: string;
  accountCount: number;
  cookieAccountCount: number;
  sizeBytes: number;
}

export interface MuseStoreFile {
  version: number;
  accounts: MuseAccountRecord[];
  lastActiveAccountId: string | null;
  groupChats: GroupChatRecord[];
  externalAgents: ExternalAgentRecord[];
  skills: SkillRecord[];
  plugins: PluginRecord[];
  quickPrompts?: QuickPromptRecord[];
  workspaces?: WorkspaceRecord[];
  activeWorkspaceId?: string | null;
  siteAdapterOverrides: SiteAdapterConfig[];
  settings: AppSettings;
}

/** Asal pemicu eksekusi CLI lokal dari chat grup (gerbang konfirmasi desktop). */
export type CliTriggerOrigin =
  | "desktop_explicit"
  | "desktop_implicit"
  | "relay"
  | "agent";

export type CliConfirmationDecision = "deny" | "allow_once" | "trust_group_session";

/** Permintaan konfirmasi CLI yang sedang ditahan native, ditampilkan sebagai modal desktop. */
export interface PendingCliConfirmation {
  id: string;
  groupId: string;
  groupName: string;
  agentName: string;
  /** Perintah + args ringkas (placeholder prompt disamarkan), bukan prompt lengkap. */
  commandSummary: string;
  /** Cuplikan tugas/prompt yang akan dikirim ke CLI. */
  taskSnippet: string;
  origin: CliTriggerOrigin;
  createdAtMs: number;
}

export interface ManagerSnapshot {
  platform: string;
  appVersion: string;
  activeSection: AppSection;
  accounts: MuseAccountRecord[];
  activeAccountId: string | null;
  warmAccountIds: string[];
  accountErrors: AccountPageError[];
  accountBotStates?: AccountBotState[];
  syncingAccountIds?: string[];
  groupChats: GroupChatRecord[];
  activeGroupId: string | null;
  externalAgents: ExternalAgentRecord[];
  skills: SkillRecord[];
  plugins: PluginRecord[];
  quickPrompts?: QuickPromptRecord[];
  workspaces?: WorkspaceRecord[];
  activeWorkspaceId?: string | null;
  siteAdapters: SiteAdaptersSnapshot;
  settings: AppSettings;
  globalShortcutActive: boolean;
  globalShortcutError: string | null;
  notice: string | null;
  userDataDir: string;
  skillsDir: string;
  updateState?: UpdateState;
  downloads?: DownloadItemRecord[];
  relayState?: RelayState;
  pendingCliConfirmations?: PendingCliConfirmation[];
  /**
   * Mode terkunci store v4: berkas store ada tetapi tidak bisa
   * didekripsi/dibaca (mis. dari mesin/pengguna lain atau rusak).
   * Persist diblokir native dan berkas tidak ditimpa; renderer
   * menampilkan banner pemulihan (impor backup/WebDAV atau reset).
   */
  storeLockedMessage?: string | null;
}
