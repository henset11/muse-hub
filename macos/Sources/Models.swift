import CryptoKit
import Foundation
import Security

struct MemberKey: Codable, Equatable, Hashable {
  var kind: String // "muse" | "api" | "cli"
  var id: String

  var keyId: String { "\(kind):\(id)" }
}

struct QuotaDetail: Codable, Equatable {
  var planLabel: String
  var planValue: String
  var planSubtext: String?
  var planUsedPercent: Int?
  var extraLabel: String?
  var extraValue: String?
  var extraSubtext: String?
  var extraUsedPercent: Int?
  var resetAtMs: Int64?
}

struct MuseAccountRecord: Codable, Equatable {
  var id: String
  var alias: String
  var email: String?
  var displayName: String?
  var note: String
  var createdAtMs: Int64
  var autoAlias: Bool
  var proxyUrl: String?
  var timezone: String?
  var avatarUrl: String?
  var quotaText: String?
  var quotaPercent: Int?
  var quotaDetail: QuotaDetail?
  var authState: String // "unknown" | "authenticated" | "logged_out"
  var cookieExpiresAtMs: Int64?
  var cookieSessionOnly: Bool
  var lastSyncedAtMs: Int64?
  var pinned: Bool = false
  var tags: [String] = []
  var emailLocked: Bool = false
  var notificationsMuted: Bool = false
  var unreadCount: Int = 0
  var lastActivityAtMs: Int64?
  var quotaWarnedCycleKey: String?
  var quotaWarnedLevel: Int = 0

  enum CodingKeys: String, CodingKey {
    case id, alias, email, displayName, note, createdAtMs, autoAlias, proxyUrl, timezone
    case avatarUrl, quotaText, quotaPercent, quotaDetail, authState, cookieExpiresAtMs
    case cookieSessionOnly, lastSyncedAtMs, pinned, tags, emailLocked
    case notificationsMuted, unreadCount, lastActivityAtMs, quotaWarnedCycleKey, quotaWarnedLevel
  }

  init(
    id: String, alias: String, email: String?, displayName: String?, note: String,
    createdAtMs: Int64, autoAlias: Bool, proxyUrl: String?, timezone: String?,
    avatarUrl: String?, quotaText: String?, quotaPercent: Int?, quotaDetail: QuotaDetail?,
    authState: String, cookieExpiresAtMs: Int64?, cookieSessionOnly: Bool, lastSyncedAtMs: Int64?,
    pinned: Bool = false, tags: [String] = [], emailLocked: Bool = false,
    notificationsMuted: Bool = false, unreadCount: Int = 0, lastActivityAtMs: Int64? = nil,
    quotaWarnedCycleKey: String? = nil, quotaWarnedLevel: Int = 0
  ) {
    self.id = id; self.alias = alias; self.email = email; self.displayName = displayName
    self.note = note; self.createdAtMs = createdAtMs; self.autoAlias = autoAlias
    self.proxyUrl = proxyUrl; self.timezone = timezone; self.avatarUrl = avatarUrl
    self.quotaText = quotaText; self.quotaPercent = quotaPercent; self.quotaDetail = quotaDetail
    self.authState = authState; self.cookieExpiresAtMs = cookieExpiresAtMs
    self.cookieSessionOnly = cookieSessionOnly; self.lastSyncedAtMs = lastSyncedAtMs
    self.pinned = pinned; self.tags = tags; self.emailLocked = emailLocked
    self.notificationsMuted = notificationsMuted; self.unreadCount = unreadCount
    self.lastActivityAtMs = lastActivityAtMs
    self.quotaWarnedCycleKey = quotaWarnedCycleKey; self.quotaWarnedLevel = quotaWarnedLevel
  }

  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    id = try c.decode(String.self, forKey: .id)
    alias = try c.decode(String.self, forKey: .alias)
    email = try c.decodeIfPresent(String.self, forKey: .email)
    displayName = try c.decodeIfPresent(String.self, forKey: .displayName)
    note = try c.decodeIfPresent(String.self, forKey: .note) ?? ""
    createdAtMs = try c.decodeIfPresent(Int64.self, forKey: .createdAtMs) ?? nowMs()
    autoAlias = try c.decodeIfPresent(Bool.self, forKey: .autoAlias) ?? false
    proxyUrl = try c.decodeIfPresent(String.self, forKey: .proxyUrl)
    timezone = try c.decodeIfPresent(String.self, forKey: .timezone)
    avatarUrl = try c.decodeIfPresent(String.self, forKey: .avatarUrl)
    quotaText = try c.decodeIfPresent(String.self, forKey: .quotaText)
    quotaPercent = try c.decodeIfPresent(Int.self, forKey: .quotaPercent)
    quotaDetail = try c.decodeIfPresent(QuotaDetail.self, forKey: .quotaDetail)
    authState = try c.decodeIfPresent(String.self, forKey: .authState) ?? "unknown"
    cookieExpiresAtMs = try c.decodeIfPresent(Int64.self, forKey: .cookieExpiresAtMs)
    cookieSessionOnly = try c.decodeIfPresent(Bool.self, forKey: .cookieSessionOnly) ?? false
    lastSyncedAtMs = try c.decodeIfPresent(Int64.self, forKey: .lastSyncedAtMs)
    pinned = try c.decodeIfPresent(Bool.self, forKey: .pinned) ?? false
    tags = try c.decodeIfPresent([String].self, forKey: .tags) ?? []
    emailLocked = try c.decodeIfPresent(Bool.self, forKey: .emailLocked) ?? false
    notificationsMuted = try c.decodeIfPresent(Bool.self, forKey: .notificationsMuted) ?? false
    unreadCount = try c.decodeIfPresent(Int.self, forKey: .unreadCount) ?? 0
    lastActivityAtMs = try c.decodeIfPresent(Int64.self, forKey: .lastActivityAtMs)
    quotaWarnedCycleKey = try c.decodeIfPresent(String.self, forKey: .quotaWarnedCycleKey)
    quotaWarnedLevel = try c.decodeIfPresent(Int.self, forKey: .quotaWarnedLevel) ?? 0
  }
}

struct QuickPromptRecord: Codable, Equatable {
  var id: String
  var label: String
  var content: String
}

/// Mode Proyek / Workspace: tombol pintas sekali klik untuk satu proyek
/// (akun + grup + halaman + preset skill + pilihan prompt cepat + tautan
/// & folder proyek + ikon + catatan). Aktivasi hanya berpindah tampilan
/// dan (bila applySkills) menyetel skill global; tidak pernah menjalankan
/// CLI/prompt/file. Field preset aditif: store/backup lama tetap terbaca.
struct WorkspaceRecord: Codable, Equatable {
  var id: String
  var name: String
  var accountId: String?
  var groupId: String?
  /// accounts | groups | skills_plugins | sync | settings
  var section: String
  var note: String
  var icon: String
  var skillIds: [String]
  var applySkills: Bool
  var quickPromptIds: [String]
  var projectUrl: String
  var folderPath: String
  var createdAtMs: Int64
  var updatedAtMs: Int64
  var lastUsedAtMs: Int64?

  enum CodingKeys: String, CodingKey {
    case id, name, accountId, groupId, section, note
    case icon, skillIds, applySkills, quickPromptIds, projectUrl, folderPath
    case createdAtMs, updatedAtMs, lastUsedAtMs
  }

  init(
    id: String, name: String, accountId: String?, groupId: String?,
    section: String, note: String, icon: String = workspaceIconDefault,
    skillIds: [String] = [], applySkills: Bool = false,
    quickPromptIds: [String] = [], projectUrl: String = "", folderPath: String = "",
    createdAtMs: Int64, updatedAtMs: Int64,
    lastUsedAtMs: Int64? = nil
  ) {
    self.id = id; self.name = name; self.accountId = accountId; self.groupId = groupId
    self.section = section; self.note = note; self.icon = icon
    self.skillIds = skillIds; self.applySkills = applySkills
    self.quickPromptIds = quickPromptIds; self.projectUrl = projectUrl; self.folderPath = folderPath
    self.createdAtMs = createdAtMs; self.updatedAtMs = updatedAtMs; self.lastUsedAtMs = lastUsedAtMs
  }

  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    id = try c.decode(String.self, forKey: .id)
    name = try c.decodeIfPresent(String.self, forKey: .name) ?? ""
    accountId = try c.decodeIfPresent(String.self, forKey: .accountId)
    groupId = try c.decodeIfPresent(String.self, forKey: .groupId)
    section = try c.decodeIfPresent(String.self, forKey: .section) ?? "accounts"
    note = try c.decodeIfPresent(String.self, forKey: .note) ?? ""
    icon = normalizeWorkspaceIcon(try c.decodeIfPresent(String.self, forKey: .icon))
    skillIds = try c.decodeIfPresent([String].self, forKey: .skillIds) ?? []
    applySkills = try c.decodeIfPresent(Bool.self, forKey: .applySkills) ?? false
    quickPromptIds = try c.decodeIfPresent([String].self, forKey: .quickPromptIds) ?? []
    projectUrl = try c.decodeIfPresent(String.self, forKey: .projectUrl) ?? ""
    folderPath = try c.decodeIfPresent(String.self, forKey: .folderPath) ?? ""
    createdAtMs = try c.decodeIfPresent(Int64.self, forKey: .createdAtMs) ?? 0
    updatedAtMs = try c.decodeIfPresent(Int64.self, forKey: .updatedAtMs) ?? createdAtMs
    lastUsedAtMs = try c.decodeIfPresent(Int64.self, forKey: .lastUsedAtMs)
  }
}

/// Ikon emoji workspace yang diizinkan (sama persis dengan renderer/Rust).
let workspaceIcons = ["📁", "🎓", "🎮", "🎨", "💻", "📚", "🚀", "🧪", "💡", "🏫", "🎵", "🛠"]
let workspaceIconDefault = "📁"

func normalizeWorkspaceIcon(_ raw: String?) -> String {
  if let raw, workspaceIcons.contains(raw) { return raw }
  return workspaceIconDefault
}

/// Tautan proyek aman: hanya http/https ber-host, tanpa spasi/kontrol,
/// maks 2048. Nil bila kosong/tidak valid. Dipakai saat simpan DAN membuka
/// (backup impor bisa berisi skema berbahaya).
func normalizeWorkspaceUrl(_ raw: String?) -> String? {
  let trimmed = (raw ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
  guard !trimmed.isEmpty, trimmed.count <= 2048 else { return nil }
  guard trimmed.rangeOfCharacter(from: .whitespacesAndNewlines) == nil,
        trimmed.rangeOfCharacter(from: .controlCharacters) == nil,
        let comps = URLComponents(string: trimmed),
        let scheme = comps.scheme?.lowercased(),
        scheme == "http" || scheme == "https",
        let host = comps.host, !host.isEmpty
  else { return nil }
  return trimmed
}

/// Folder proyek: maks 1024, karakter kontrol membuat nilai ditolak ("").
func normalizeWorkspaceFolder(_ raw: String?) -> String {
  let trimmed = (raw ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
  if trimmed.rangeOfCharacter(from: .controlCharacters) != nil { return "" }
  return String(trimmed.prefix(1024))
}

/// Bersihkan daftar id: trim, buang kosong, dedupe urutan pertama menang.
func cleanWorkspaceIdList(_ raw: [String]) -> [String] {
  var seen = Set<String>()
  var out: [String] = []
  for v in raw {
    let id = v.trimmingCharacters(in: .whitespacesAndNewlines)
    if id.isEmpty || seen.contains(id) { continue }
    seen.insert(id)
    out.append(id)
  }
  return out
}

/// Halaman tujuan workspace yang valid; selain ini dinormalisasi ke "accounts".
func normalizeWorkspaceSection(_ raw: String?) -> String {
  switch raw {
  case "accounts", "groups", "skills_plugins", "sync", "settings":
    return raw!
  default:
    return "accounts"
  }
}

struct AccountPageError: Codable, Equatable {
  var accountId: String
  var message: String
}

struct AccountBotState: Codable, Equatable {
  var accountId: String
  var status: String // "idle" | "working" | "needs_auth"
}

struct DownloadItemRecord: Codable, Equatable {
  var id: String
  var filename: String
  var path: String
  var receivedBytes: Int64
  var totalBytes: Int64
  var status: String // "downloading" | "done" | "error" | "canceled"
  var error: String?
  var updatedAtMs: Int64
}

struct ExternalAgentRecord: Codable, Equatable {
  var id: String
  var kind: String // "openai_api" | "local_cli"
  var name: String
  var baseUrl: String
  var apiKey: String
  var model: String
  var command: String
  var args: [String]
  var workdir: String?
  var createdAtMs: Int64

  var memberKey: MemberKey {
    MemberKey(kind: kind == "openai_api" ? "api" : "cli", id: id)
  }
}

struct SkillRecord: Codable, Equatable {
  var id: String
  var name: String
  var slug: String
  var description: String
  var category: String
  var content: String
  var enabled: Bool
  var scope: String // "global" | "muse_chat" | "group_chat"
  var sourcePath: String?
  var pluginId: String?
  var updatedAtMs: Int64
}

struct PluginSlashCommand: Codable, Equatable {
  var command: String
  var title: String
  var description: String
  var template: String
}

struct PluginWebhookAction: Codable, Equatable {
  var id: String
  var name: String
  var description: String
  var url: String
  var method: String // "POST" | "GET"
  var headers: [String: String]
  var bodyTemplate: String
  var insertMode: String // "append_composer" | "copy" | "notify"
}

struct BundledSkillDef: Codable, Equatable {
  var name: String
  var slug: String?
  var description: String
  var category: String?
  var content: String
}

enum AnyCodableValue: Codable, Equatable {
  case string(String)
  case int(Int)
  case double(Double)
  case bool(Bool)
  case null

  init(from decoder: Decoder) throws {
    let c = try decoder.singleValueContainer()
    if c.decodeNil() { self = .null; return }
    if let b = try? c.decode(Bool.self) { self = .bool(b); return }
    if let i = try? c.decode(Int.self) { self = .int(i); return }
    if let d = try? c.decode(Double.self) { self = .double(d); return }
    if let s = try? c.decode(String.self) { self = .string(s); return }
    self = .null
  }

  func encode(to encoder: Encoder) throws {
    var c = encoder.singleValueContainer()
    switch self {
    case .string(let s): try c.encode(s)
    case .int(let i): try c.encode(i)
    case .double(let d): try c.encode(d)
    case .bool(let b): try c.encode(b)
    case .null: try c.encodeNil()
    }
  }

  var stringValue: String? {
    if case .string(let s) = self { return s }
    return nil
  }

  var intValue: Int? {
    switch self {
    case .int(let i): return i
    case .double(let d): return Int(d)
    default: return nil
    }
  }

  var boolValue: Bool? {
    if case .bool(let b) = self { return b }
    return nil
  }
}

struct PluginRecord: Codable, Equatable {
  var id: String
  var name: String
  var version: String
  var description: String
  var author: String
  var builtin: Bool
  var enabled: Bool
  var category: String
  var config: [String: AnyCodableValue]
  var customCss: String?
  var slashCommands: [PluginSlashCommand]?
  var webhooks: [PluginWebhookAction]?
  var bundledSkills: [BundledSkillDef]?
  var updatedAtMs: Int64
}

struct GroupSharedSkill: Codable, Equatable {
  var id: String
  var name: String
  var description: String
  var content: String
  var enabled: Bool
  var globalSkillId: String?
}

struct GroupMemberRole: Codable, Equatable {
  var member: MemberKey
  var role: String
}

struct GroupThreadBinding: Codable, Equatable {
  var member: MemberKey
  var threadUrl: String
  var updatedAtMs: Int64
}

struct GroupChatMessage: Codable, Equatable {
  var id: String
  var role: String // "user" | "assistant"
  var sender: MemberKey?
  var senderName: String
  var content: String
  var createdAtMs: Int64
  var status: String // "queued" | "sending" | "streaming" | "done" | "needs_auth" | "error"
  var targets: [MemberKey]
  var error: String?
  var stageLabel: String?
  var hopDepth: Int?
  var autoRoutedChannel: String?
}

struct GroupChatRecord: Codable, Equatable {
  var id: String
  var name: String
  var members: [MemberKey]
  var createdAtMs: Int64
  var messages: [GroupChatMessage]
  var sharedContext: String
  var sharedSkills: [GroupSharedSkill]
  var memberRoles: [GroupMemberRole]
  var workflowMode: String // "parallel" | "review" | "a2a_relay"
  var maxRelayHops: Int
  var threadBindings: [GroupThreadBinding]
}

struct SiteAdapterConfig: Codable, Equatable {
  var id: String
  var name: String
  var hostPatterns: [String]
  var composerSelectors: [String]
  var sendButtonSelectors: [String]
  var stopButtonSelectors: [String]
  var messageListSelectors: [String]
  var assistantMessageSelectors: [String]
  var newChatSelectors: [String]
  var newChatUrl: String?
  var threadUrlPatterns: [String]
  var transientStatusWords: [String]
  var chatApiPatterns: [String]
  var preferEnterSubmit: Bool
  var asyncAgent: Bool
}

struct SiteAdaptersSnapshot: Codable {
  var adapters: [SiteAdapterConfig]
  var hasOverrides: Bool
  var overrideJson: String
}

struct WebDavConfig: Codable, Equatable {
  var url: String
  var username: String
  var password: String
  var filename: String
}

func generateRandomBytes(_ count: Int) -> Data {
  var bytes = [UInt8](repeating: 0, count: count)
  _ = SecRandomCopyBytes(kSecRandomDefault, count, &bytes)
  return Data(bytes)
}

func generateRandomHex(_ byteCount: Int) -> String {
  generateRandomBytes(byteCount).map { String(format: "%02x", $0) }.joined()
}

func generateRelayE2EEKey() -> String {
  generateRandomBytes(32)
    .base64EncodedString()
    .replacingOccurrences(of: "+", with: "-")
    .replacingOccurrences(of: "/", with: "_")
    .replacingOccurrences(of: "=", with: "")
}

struct RelayConfig: Codable, Equatable {
  var enabled: Bool
  var port: Int
  var token: String
  var relayUrl: String
  var roomId: String
  var e2eeKey: String
  var mobileBaseUrl: String

  enum CodingKeys: String, CodingKey {
    case enabled, port, token, relayUrl, roomId, e2eeKey, mobileBaseUrl
  }

  init(
    enabled: Bool = false,
    port: Int = 17420,
    token: String = generateRandomHex(16),
    relayUrl: String = "",
    roomId: String = generateRandomHex(12),
    e2eeKey: String = generateRelayE2EEKey(),
    mobileBaseUrl: String = "https://henset11.github.io/muse-hub/mobile/"
  ) {
    self.enabled = enabled
    self.port = port
    self.token = token
    self.relayUrl = relayUrl
    self.roomId = roomId
    self.e2eeKey = e2eeKey
    self.mobileBaseUrl = mobileBaseUrl
  }

  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    enabled = try c.decodeIfPresent(Bool.self, forKey: .enabled) ?? false
    let p = try c.decodeIfPresent(Int.self, forKey: .port) ?? 17420
    port = (p >= 1024 && p <= 65535) ? p : 17420
    let tok = (try c.decodeIfPresent(String.self, forKey: .token) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    token = tok.count >= 12 ? tok : generateRandomHex(16)
    relayUrl = (try c.decodeIfPresent(String.self, forKey: .relayUrl) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    let rid = (try c.decodeIfPresent(String.self, forKey: .roomId) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    roomId = rid.count >= 12 ? rid : generateRandomHex(12)
    let key = (try c.decodeIfPresent(String.self, forKey: .e2eeKey) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    e2eeKey = key.count >= 32 ? key : generateRelayE2EEKey()
    let base = (try c.decodeIfPresent(String.self, forKey: .mobileBaseUrl) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    mobileBaseUrl = base.isEmpty ? "https://henset11.github.io/muse-hub/mobile/" : base
  }
}

struct RelayState: Codable, Equatable {
  var running: Bool
  var port: Int
  var lanUrls: [String]
  var pairUrl: String?
  var remoteConnected: Bool
  var remotePairUrl: String?
  var lastClientAtMs: Int64?
  var connectedPeers: Int
  var error: String?

  static func idle(port: Int = 17420) -> RelayState {
    RelayState(
      running: false,
      port: port,
      lanUrls: [],
      pairUrl: nil,
      remoteConnected: false,
      remotePairUrl: nil,
      lastClientAtMs: nil,
      connectedPeers: 0,
      error: nil
    )
  }
}

struct AppSettings: Codable, Equatable {
  var theme: String // "system" | "light" | "dark"
  var minimizeToTray: Bool
  var globalShortcut: String
  var autoApprove: Bool
  var isolateSameProxyKeepAlive: Bool
  var sameProxyWarmLimit: Int = 2
  var pauseBackgroundConnections: Bool = true
  var desktopNotifications: Bool = true
  var accountSortMode: String = "manual"
  var silentSyncIntervalMins: Int
  var skillsWatchDir: String
  var webdav: WebDavConfig
  var autoCheckUpdates: Bool = false
  var relay: RelayConfig = RelayConfig()

  enum CodingKeys: String, CodingKey {
    case theme, minimizeToTray, globalShortcut, autoApprove, isolateSameProxyKeepAlive
    case sameProxyWarmLimit, pauseBackgroundConnections, desktopNotifications, accountSortMode
    case silentSyncIntervalMins, skillsWatchDir, webdav, autoCheckUpdates, relay
  }

  init(
    theme: String,
    minimizeToTray: Bool,
    globalShortcut: String,
    autoApprove: Bool,
    isolateSameProxyKeepAlive: Bool,
    sameProxyWarmLimit: Int = 2,
    pauseBackgroundConnections: Bool = true,
    desktopNotifications: Bool = true,
    accountSortMode: String = "manual",
    silentSyncIntervalMins: Int,
    skillsWatchDir: String,
    webdav: WebDavConfig,
    autoCheckUpdates: Bool = false,
    relay: RelayConfig = RelayConfig()
  ) {
    self.theme = theme
    self.minimizeToTray = minimizeToTray
    self.globalShortcut = globalShortcut
    self.autoApprove = autoApprove
    self.isolateSameProxyKeepAlive = isolateSameProxyKeepAlive
    self.sameProxyWarmLimit = sameProxyWarmLimit
    self.pauseBackgroundConnections = pauseBackgroundConnections
    self.desktopNotifications = desktopNotifications
    self.accountSortMode = accountSortMode
    self.silentSyncIntervalMins = silentSyncIntervalMins
    self.skillsWatchDir = skillsWatchDir
    self.webdav = webdav
    self.autoCheckUpdates = autoCheckUpdates
    self.relay = relay
  }

  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    theme = try c.decodeIfPresent(String.self, forKey: .theme) ?? "system"
    minimizeToTray = try c.decodeIfPresent(Bool.self, forKey: .minimizeToTray) ?? true
    globalShortcut = try c.decodeIfPresent(String.self, forKey: .globalShortcut) ?? "CommandOrControl+Shift+M"
    autoApprove = try c.decodeIfPresent(Bool.self, forKey: .autoApprove) ?? false
    let iso = try c.decodeIfPresent(Bool.self, forKey: .isolateSameProxyKeepAlive) ?? false
    isolateSameProxyKeepAlive = iso
    sameProxyWarmLimit = try c.decodeIfPresent(Int.self, forKey: .sameProxyWarmLimit) ?? (iso ? 1 : 2)
    pauseBackgroundConnections = try c.decodeIfPresent(Bool.self, forKey: .pauseBackgroundConnections) ?? true
    desktopNotifications = try c.decodeIfPresent(Bool.self, forKey: .desktopNotifications) ?? true
    accountSortMode = try c.decodeIfPresent(String.self, forKey: .accountSortMode) ?? "manual"
    silentSyncIntervalMins = try c.decodeIfPresent(Int.self, forKey: .silentSyncIntervalMins) ?? 15
    skillsWatchDir = try c.decodeIfPresent(String.self, forKey: .skillsWatchDir) ?? ""
    webdav = try c.decodeIfPresent(WebDavConfig.self, forKey: .webdav) ?? WebDavConfig(url: "", username: "", password: "", filename: "muse-switcher-sync.musebackup")
    autoCheckUpdates = try c.decodeIfPresent(Bool.self, forKey: .autoCheckUpdates) ?? false
    relay = try c.decodeIfPresent(RelayConfig.self, forKey: .relay) ?? RelayConfig()
  }
}

struct UpdateState: Codable, Equatable {
  var status: String // "idle" | "checking" | "available" | "up_to_date" | "downloading" | "installing" | "error"
  var currentVersion: String
  var latestVersion: String?
  var hasUpdate: Bool
  var releaseTitle: String?
  var releaseNotes: String?
  var releaseUrl: String?
  var downloadUrl: String?
  var checksumUrl: String?
  var assetName: String?
  var assetSize: Int64?
  var publishedAt: String?
  var checkedAtMs: Int64?
  var progress: Double
  var message: String?

  static func initial(currentVersion: String) -> UpdateState {
    UpdateState(
      status: "idle",
      currentVersion: currentVersion,
      latestVersion: nil,
      hasUpdate: false,
      releaseTitle: nil,
      releaseNotes: nil,
      releaseUrl: nil,
      downloadUrl: nil,
      checksumUrl: nil,
      assetName: nil,
      assetSize: nil,
      publishedAt: nil,
      checkedAtMs: nil,
      progress: 0,
      message: nil
    )
  }
}

struct CookieSpec: Codable, Equatable {
  var name: String
  var value: String
  var domain: String
  var path: String
  var secure: Bool
  var httpOnly: Bool
  var sameSite: String?
  var expirationDate: Double?
  var hostOnly: Bool?
  var session: Bool?
}

struct CookieExpirySummary {
  var expiresAtMs: Int64?
  var sessionOnly: Bool
}

struct ProxyTestResult: Codable {
  var ok: Bool
  var latencyMs: Int
  var statusCode: Int?
  var targetHost: String
  var usedProxy: Bool
  var message: String
}

struct SyncImportSummary: Codable {
  var addedAccounts: Int
  var updatedAccounts: Int
  var importedCookieAccounts: Int
  var mergedGroups: Int
  var mergedWorkspaces: Int = 0
  var mergedExternalAgents: Int
  var mergedSkills: Int
  var mergedPlugins: Int
}

struct WebDavTestResult: Codable {
  var ok: Bool
  var remoteUrl: String
  var fileExists: Bool
  var message: String
}

struct WebDavPushResult: Codable {
  var remoteUrl: String
  var accountCount: Int
  var cookieAccountCount: Int
  var sizeBytes: Int
}

struct MuseStoreFile: Codable {
  var version: Int
  var accounts: [MuseAccountRecord]
  var lastActiveAccountId: String?
  var groupChats: [GroupChatRecord]
  var externalAgents: [ExternalAgentRecord]
  var skills: [SkillRecord]
  var plugins: [PluginRecord]
  var quickPrompts: [QuickPromptRecord]
  var workspaces: [WorkspaceRecord]
  var lastActiveWorkspaceId: String?
  var siteAdapterOverrides: [SiteAdapterConfig]
  var settings: AppSettings

  enum CodingKeys: String, CodingKey {
    case version, accounts, lastActiveAccountId, groupChats, externalAgents
    case skills, plugins, quickPrompts, workspaces, lastActiveWorkspaceId
    case siteAdapterOverrides, settings
  }

  init(
    version: Int, accounts: [MuseAccountRecord], lastActiveAccountId: String?,
    groupChats: [GroupChatRecord], externalAgents: [ExternalAgentRecord],
    skills: [SkillRecord], plugins: [PluginRecord], quickPrompts: [QuickPromptRecord] = defaultQuickPrompts(),
    workspaces: [WorkspaceRecord] = [], lastActiveWorkspaceId: String? = nil,
    siteAdapterOverrides: [SiteAdapterConfig], settings: AppSettings
  ) {
    self.version = version; self.accounts = accounts; self.lastActiveAccountId = lastActiveAccountId
    self.groupChats = groupChats; self.externalAgents = externalAgents
    self.skills = skills; self.plugins = plugins; self.quickPrompts = quickPrompts
    self.workspaces = workspaces; self.lastActiveWorkspaceId = lastActiveWorkspaceId
    self.siteAdapterOverrides = siteAdapterOverrides; self.settings = settings
  }

  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    version = try c.decodeIfPresent(Int.self, forKey: .version) ?? 1
    accounts = try c.decodeIfPresent([MuseAccountRecord].self, forKey: .accounts) ?? []
    lastActiveAccountId = try c.decodeIfPresent(String.self, forKey: .lastActiveAccountId)
    groupChats = try c.decodeIfPresent([GroupChatRecord].self, forKey: .groupChats) ?? []
    externalAgents = try c.decodeIfPresent([ExternalAgentRecord].self, forKey: .externalAgents) ?? []
    skills = try c.decodeIfPresent([SkillRecord].self, forKey: .skills) ?? []
    plugins = try c.decodeIfPresent([PluginRecord].self, forKey: .plugins) ?? []
    quickPrompts = try c.decodeIfPresent([QuickPromptRecord].self, forKey: .quickPrompts) ?? defaultQuickPrompts()
    // Store lama (sebelum v1.1.0) tidak punya field ini: anggap kosong.
    workspaces = try c.decodeIfPresent([WorkspaceRecord].self, forKey: .workspaces) ?? []
    lastActiveWorkspaceId = try c.decodeIfPresent(String.self, forKey: .lastActiveWorkspaceId)
    siteAdapterOverrides = try c.decodeIfPresent([SiteAdapterConfig].self, forKey: .siteAdapterOverrides) ?? []
    settings = try c.decodeIfPresent(AppSettings.self, forKey: .settings) ?? defaultSettings()
  }
}

/// Permintaan konfirmasi eksekusi CLI lokal yang ditahan gerbang desktop.
/// Hanya hidup di memori selama sesi berjalan; tidak pernah disimpan ke store.
struct PendingCliConfirmation: Codable {
  var id: String
  var groupId: String
  var groupName: String
  var agentName: String
  var commandSummary: String
  var taskSnippet: String
  /// desktop_explicit | desktop_implicit | relay | agent
  var origin: String
  var createdAtMs: Int64
}

struct ManagerSnapshot: Codable {
  var platform: String
  var appVersion: String
  var activeSection: String
  var accounts: [MuseAccountRecord]
  var activeAccountId: String?
  var warmAccountIds: [String]
  var accountErrors: [AccountPageError]
  var accountBotStates: [AccountBotState]
  var syncingAccountIds: [String]
  var groupChats: [GroupChatRecord]
  var activeGroupId: String?
  var externalAgents: [ExternalAgentRecord]
  var skills: [SkillRecord]
  var plugins: [PluginRecord]
  var quickPrompts: [QuickPromptRecord]
  var workspaces: [WorkspaceRecord] = []
  var activeWorkspaceId: String? = nil
  var siteAdapters: SiteAdaptersSnapshot
  var settings: AppSettings
  var globalShortcutActive: Bool
  var globalShortcutError: String?
  var notice: String?
  var userDataDir: String
  var skillsDir: String
  var updateState: UpdateState
  var downloads: [DownloadItemRecord]
  var relayState: RelayState
  var pendingCliConfirmations: [PendingCliConfirmation] = []
  /// Pesan mode terkunci store v4: berkas store ada tetapi tidak bisa
  /// didekripsi/dibaca, jadi persist diblokir dan berkas tidak ditimpa.
  /// nil = store normal. Renderer menampilkan banner pemulihan.
  var storeLockedMessage: String? = nil
}

func defaultQuickPrompts() -> [QuickPromptRecord] {
  [
    QuickPromptRecord(id: "qp-summary", label: "总结要点", content: "请将以上内容提炼为 3~5 条核心结论，并列出下一步行动建议。"),
    QuickPromptRecord(id: "qp-verify", label: "核查来源", content: "请核查上述结论的关键事实、数据与原始来源，标注存疑之处。"),
    QuickPromptRecord(id: "qp-table", label: "转成表格", content: "请将以上信息整理成结构清晰的 Markdown 对比表格，突出核心差异。"),
    QuickPromptRecord(id: "qp-deep", label: "继续深入", content: "请基于刚才的结论继续深入分析底层原因、潜在风险与可执行方案。"),
  ]
}

func nowMs() -> Int64 {
  Int64(Date().timeIntervalSince1970 * 1000.0)
}

func slugifySkillName(_ name: String) -> String {
  let lower = name.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
  let replaced = lower.replacingOccurrences(
    of: "[^a-z0-9\\u{4e00}-\\u{9fa5}_-]+",
    with: "-",
    options: .regularExpression
  ).trimmingCharacters(in: CharacterSet(charactersIn: "-"))
  return replaced.isEmpty ? "skill" : String(replaced.prefix(32))
}

func defaultSettings() -> AppSettings {
  AppSettings(
    theme: "system",
    minimizeToTray: true,
    globalShortcut: "CommandOrControl+Shift+M",
    autoApprove: false,
    isolateSameProxyKeepAlive: false,
    sameProxyWarmLimit: 2,
    pauseBackgroundConnections: true,
    silentSyncIntervalMins: 15,
    skillsWatchDir: "",
    webdav: WebDavConfig(url: "", username: "", password: "", filename: "muse-switcher-sync.musebackup")
  )
}

func defaultSkills(_ ts: Int64 = nowMs()) -> [SkillRecord] {
  [
    SkillRecord(
      id: "preset-concise-zh",
      name: "极致简洁中文",
      slug: "concise",
      description: "约束回复直接给结论和关键点，禁止寒暄和铺垫。",
      category: "通用",
      content: "统一使用简体中文回复；直接给结论、关键依据和可执行方案，禁止客套和冗余铺垫。",
      enabled: true,
      scope: "global",
      sourcePath: nil,
      pluginId: nil,
      updatedAtMs: ts
    ),
    SkillRecord(
      id: "preset-arch-review",
      name: "架构与风险评审",
      slug: "arch-review",
      description: "从稳定性、边界情况、安全性和性能四个维度输出意见。",
      category: "工程",
      content: "分析技术方案时优先检查边界情况、并发竞争、权限安全与资源占用，明确指出取舍、潜在风险和可落地的修复建议。",
      enabled: false,
      scope: "global",
      sourcePath: nil,
      pluginId: nil,
      updatedAtMs: ts
    ),
    SkillRecord(
      id: "preset-fact-check",
      name: "交叉事实核查",
      slug: "fact-check",
      description: "要求先指出前序发言或前提中的漏洞，再补充新结论。",
      category: "评审",
      content: "若共享上下文或前序成员发言存在事实错误、逻辑矛盾、假设漏洞或遗漏，请先逐条指出并修正，再给出补充判断。",
      enabled: false,
      scope: "group_chat",
      sourcePath: nil,
      pluginId: nil,
      updatedAtMs: ts
    ),
    SkillRecord(
      id: "preset-deep-research",
      name: "深度调研报告",
      slug: "research",
      description: "结构化输出背景、多维对比表、核心结论与来源标注。",
      category: "调研",
      content: "请以结构化调研报告格式回答：1) 核心结论摘要（3条以内）；2) 关键维度对比表；3) 风险与盲区；4) 推荐下一步行动。",
      enabled: false,
      scope: "global",
      sourcePath: nil,
      pluginId: nil,
      updatedAtMs: ts
    ),
    SkillRecord(
      id: "preset-code-refactor",
      name: "代码重构专家",
      slug: "refactor",
      description: "聚焦可读性、模块化、类型安全与最小变更原则。",
      category: "工程",
      content: "审查或重构代码时遵循最小变更原则：优先消除隐蔽 bug、边界漏洞和重复逻辑，保持接口向后兼容，并附上关键改动说明与测试建议。",
      enabled: false,
      scope: "muse_chat",
      sourcePath: nil,
      pluginId: nil,
      updatedAtMs: ts
    ),
  ]
}

func defaultBuiltinPlugins(_ ts: Int64 = nowMs()) -> [PluginRecord] {
  [
    PluginRecord(
      id: "builtin-auto-approve",
      name: "工具权限自动审批",
      version: "1.0.0",
      description: "自动识别 Muse 页面中的工具/命令单次授权弹窗并点击「允许」，严格拦截删除、退出登录、支付、改密等高危操作。",
      author: "Muse Hub",
      builtin: true,
      enabled: false,
      category: "automation",
      config: [
        "preferSingleAllow": .bool(true),
        "cooldownMs": .int(4000),
        "extraDangerKeywords": .string(""),
      ],
      customCss: nil,
      slashCommands: nil,
      webhooks: nil,
      bundledSkills: nil,
      updatedAtMs: ts
    ),
    PluginRecord(
      id: "builtin-quick-skill-palette",
      name: "页内 Skill 快捷指令 (/slash)",
      version: "1.0.0",
      description: "在 Muse 对话框中输入 / 触发全局 Skill 与插件快捷指令补全，一键展开技能模板，并支持顶栏快捷注入。",
      author: "Muse Hub",
      builtin: true,
      enabled: true,
      category: "prompt",
      config: ["triggerPrefix": .string("/")],
      customCss: nil,
      slashCommands: [
        PluginSlashCommand(
          command: "summary",
          title: "总结要点",
          description: "将当前内容提炼为 3-5 条核心结论",
          template: "请将以下内容提炼为 3~5 条核心结论，并列出待办事项：\n\n{{input}}"
        ),
        PluginSlashCommand(
          command: "translate",
          title: "中英互译（信达雅）",
          description: "自动识别语言并给出自然流畅的译文",
          template: "请将以下内容自然流畅地翻译（中文翻英文，其他语言翻简体中文），保留术语准确性：\n\n{{input}}"
        ),
      ],
      webhooks: nil,
      bundledSkills: nil,
      updatedAtMs: ts
    ),
    PluginRecord(
      id: "builtin-conversation-exporter",
      name: "Muse 对话导出 Markdown",
      version: "1.0.0",
      description: "一键提取当前 Muse 会话的完整消息记录，导出为结构化 Markdown 文件。",
      author: "Muse Hub",
      builtin: true,
      enabled: true,
      category: "automation",
      config: ["includeTimestamp": .bool(true)],
      customCss: nil,
      slashCommands: nil,
      webhooks: nil,
      bundledSkills: nil,
      updatedAtMs: ts
    ),
    PluginRecord(
      id: "builtin-custom-theme-css",
      name: "Muse 页面布局与样式增强",
      version: "1.0.0",
      description: "向 Muse 页面安全注入自定义 CSS（如宽屏对话、紧凑排版、隐藏冗余横幅等）。",
      author: "Muse Hub",
      builtin: true,
      enabled: false,
      category: "ui",
      config: ["wideChat": .bool(true)],
      customCss: "/* Muse 宽屏阅读增强 */\nmain [class*='max-w-'] { max-width: 1080px !important; }",
      slashCommands: nil,
      webhooks: nil,
      bundledSkills: nil,
      updatedAtMs: ts
    ),
    PluginRecord(
      id: "builtin-quota-keepalive",
      name: "后台保活与额度自动巡检",
      version: "1.0.0",
      description: "定时检测已登录 Muse 账号的会话有效性与订阅/额外额度，支持后台预热秒切与可选同代理隔离。",
      author: "Muse Hub",
      builtin: true,
      enabled: true,
      category: "automation",
      config: ["intervalMins": .int(15), "isolateSameProxy": .bool(false)],
      customCss: nil,
      slashCommands: nil,
      webhooks: nil,
      bundledSkills: nil,
      updatedAtMs: ts
    ),
  ]
}

func ensureBuiltinPlugins(_ existing: [PluginRecord]) -> [PluginRecord] {
  let defaults = defaultBuiltinPlugins()
  var byId: [String: PluginRecord] = [:]
  for p in existing { byId[p.id] = p }
  var out: [PluginRecord] = []
  for def in defaults {
    if var prev = byId.removeValue(forKey: def.id) {
      prev.builtin = true
      for (k, v) in def.config where prev.config[k] == nil {
        prev.config[k] = v
      }
      out.append(prev)
    } else {
      out.append(def)
    }
  }
  for custom in existing where !custom.builtin {
    out.append(custom)
  }
  return out
}

func builtinSiteAdapters() -> [SiteAdapterConfig] {
  [
    SiteAdapterConfig(
      id: "muse",
      name: "Muse · Meta",
      hostPatterns: ["muse.ai", "*.muse.ai"],
      composerSelectors: ["textarea[placeholder*=\"消息\"]", "textarea[placeholder*=\"Message\" i]", "textarea"],
      sendButtonSelectors: ["button[aria-label*=\"发送\"]", "button[title*=\"发送\"]", "button[aria-label*=\"Send\" i]", "button[type=\"submit\"]"],
      stopButtonSelectors: ["button[aria-label*=\"停止\"]", "button[aria-label*=\"Stop\" i]", "button[data-testid*=\"stop\" i]"],
      messageListSelectors: ["[data-testid=\"message-list\"]"],
      assistantMessageSelectors: ["[data-message-author-role=\"assistant\"]", "[data-testid*=\"assistant\" i]"],
      newChatSelectors: ["button[aria-label*=\"新对话\"]", "button[aria-label*=\"New chat\" i]", "a[aria-label*=\"New chat\" i]"],
      newChatUrl: "https://muse.ai/",
      threadUrlPatterns: ["/c/", "/chat/", "/thread/", "/s/"],
      transientStatusWords: [
        "正在预热", "预热中", "空闲中", "已连接", "连接中", "正在连接", "仍在发送中", "发送中",
        "努力工作中", "工作中", "努力思考中", "检索中", "正在检索", "正在回复", "回复中",
        "正在分析", "分析中", "正在查询", "查询中", "正在处理", "处理中", "正在生成", "生成中",
        "正在准备", "准备中", "搜索中", "正在搜索", "正在搜索网页", "正在联网搜索",
        "Researching channels", "Researching", "Searching", "加载中", "待命中",
      ],
      chatApiPatterns: ["/api/", "/events", "/chat", "/view"],
      preferEnterSubmit: false,
      asyncAgent: true
    ),
    SiteAdapterConfig(
      id: "generic",
      name: "通用适配兜底",
      hostPatterns: ["*"],
      composerSelectors: ["textarea", "[contenteditable=\"true\"]", "[role=\"textbox\"]"],
      sendButtonSelectors: ["button[data-testid*=\"send\" i]", "button[aria-label*=\"Send\" i]", "button[aria-label*=\"发送\"]", "button[type=\"submit\"]"],
      stopButtonSelectors: ["button[aria-label*=\"Stop\" i]", "button[aria-label*=\"停止\"]", "button[data-testid*=\"stop\" i]", "[aria-busy=\"true\"]"],
      messageListSelectors: ["[data-testid=\"message-list\"]", "[data-testid*=\"chat-messages\" i]"],
      assistantMessageSelectors: ["[data-message-author-role=\"assistant\"]", "[data-role=\"assistant\"]"],
      newChatSelectors: ["button[aria-label*=\"New chat\" i]", "button[aria-label*=\"新对话\"]"],
      newChatUrl: nil,
      threadUrlPatterns: ["/c/", "/chat/", "/app/", "/s/", "cid="],
      transientStatusWords: [],
      chatApiPatterns: ["/api/", "/chat", "/conversation", "/completion", "/stream"],
      preferEnterSubmit: false,
      asyncAgent: false
    ),
  ]
}

func mergeSiteAdapters(_ overrides: [SiteAdapterConfig]) -> [SiteAdapterConfig] {
  var result = builtinSiteAdapters()
  for ov in overrides {
    if let idx = result.firstIndex(where: { $0.id == ov.id }) {
      result[idx] = ov
    } else if let gIdx = result.firstIndex(where: { $0.id == "generic" }) {
      result.insert(ov, at: gIdx)
    } else {
      result.append(ov)
    }
  }
  return result
}

func resolveAdapterForHost(_ overrides: [SiteAdapterConfig], host: String) -> SiteAdapterConfig {
  let h = host.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
  let adapters = mergeSiteAdapters(overrides)
  for a in adapters where a.id != "generic" {
    for pat in a.hostPatterns {
      let p = pat.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
      if p == "*" { return a }
      if p.hasPrefix("*.") {
        let suf = String(p.dropFirst(2))
        if h == suf || h.hasSuffix(".\(suf)") { return a }
      } else if h == p {
        return a
      }
    }
  }
  return adapters.first(where: { $0.id == "generic" }) ?? builtinSiteAdapters()[1]
}

/// Envelope store terenkripsi v4. Seluruh isi MuseStoreFile (termasuk API
/// key, password WebDAV, token/kunci relay, kredensial proxy) dienkripsi
/// AES-256-GCM dengan DEK acak 32 byte; nonce (iv) baru tiap save.
/// Di macOS DEK disimpan di Keychain (generic password), BUKAN di berkas,
/// jadi tidak ada field wrappedKey (field itu khusus Windows/DPAPI).
struct StoreEnvelopeV4: Codable {
  var format: String
  var version: Int
  /// "keychain" (macOS) | "dpapi" (Windows)
  var keyWrap: String
  var wrappedKey: String?
  var iv: String
  var tag: String
  var ciphertext: String
}

/// Hasil load store v4. `lockedMessage` terisi berarti berkas store ada
/// tetapi tidak bisa dibuka: store di memori hanya default sementara,
/// persist WAJIB diblokir, dan berkas asli tidak boleh ditimpa sampai
/// pengguna memulihkan lewat impor backup/WebDAV atau reset eksplisit.
struct LoadedStore {
  var store: MuseStoreFile
  var lockedMessage: String?
}

enum StorePersistence {
  static let formatV4 = "muse-hub-store-v4"
  /// Service/account item Keychain berisi DEK store v4.
  static let keychainService = "com.lucaisgrowing.muse-switcher"
  static let keychainAccount = "store-dek-v4"
  static let lockedHint =
    "Berkas store tidak ditimpa dan perubahan tidak akan disimpan. Pulihkan dengan mengimpor backup .musebackup / menarik dari WebDAV, atau reset store secara eksplisit dari banner pemulihan (reset menghapus store lama)."

  static func createDefaultStore() -> MuseStoreFile {
    let ts = nowMs()
    return MuseStoreFile(
      version: 3,
      accounts: [],
      lastActiveAccountId: nil,
      groupChats: [],
      externalAgents: [],
      skills: defaultSkills(ts),
      plugins: defaultBuiltinPlugins(ts),
      siteAdapterOverrides: [],
      settings: defaultSettings()
    )
  }

  /// Path cadangan plaintext sementara selama migrasi legacy -> v4.
  static func preV4BackupUrl(for url: URL) -> URL {
    URL(fileURLWithPath: url.path + ".pre-v4.bak")
  }

  static func removePreV4Backup(for url: URL) {
    try? FileManager.default.removeItem(at: preV4BackupUrl(for: url))
  }

  private static func locked(_ message: String) -> LoadedStore {
    LoadedStore(store: createDefaultStore(), lockedMessage: message)
  }

  /// Normalisasi store hasil parse (legacy maupun terdekripsi), sama
  /// seperti perilaku load lama. Mengembalikan juga flag migrasi versi
  /// model (<2/<3) agar pemanggil tahu isi berubah dari berkas asal.
  private static func normalize(_ input: MuseStoreFile) -> (store: MuseStoreFile, migrated: Bool) {
    var parsed = input
    parsed.plugins = ensureBuiltinPlugins(parsed.plugins)
    if parsed.skills.isEmpty { parsed.skills = defaultSkills() }
    var migrated = false
    if parsed.version < 2 {
      parsed.version = 2
      parsed.settings.isolateSameProxyKeepAlive = false
      if let kIdx = parsed.plugins.firstIndex(where: { $0.id == "builtin-quota-keepalive" }) {
        parsed.plugins[kIdx].config["isolateSameProxy"] = .bool(false)
      }
      migrated = true
    }
    if parsed.version < 3 {
      parsed.version = 3
      parsed.settings.sameProxyWarmLimit = parsed.settings.isolateSameProxyKeepAlive ? 1 : 2
      parsed.settings.pauseBackgroundConnections = true
      migrated = true
    }
    if let idx = parsed.plugins.firstIndex(where: { $0.id == "builtin-auto-approve" }) {
      parsed.plugins[idx].enabled = parsed.settings.autoApprove
    }
    for i in parsed.accounts.indices {
      if parsed.accounts[i].authState == "authenticated" && parsed.accounts[i].alias.hasPrefix("待登录账号") {
        let fallback = parsed.accounts[i].alias.replacingOccurrences(of: "待登录账号", with: "Muse 账号")
        parsed.accounts[i].alias = parsed.accounts[i].email ?? parsed.accounts[i].displayName ?? fallback
        parsed.accounts[i].autoAlias = true
      }
    }
    return (parsed, migrated)
  }

  /// Muat store dari disk (envelope v4, migrasi legacy plaintext, atau
  /// default bila berkas belum ada). Lihat LoadedStore untuk mode terkunci.
  static func load(from url: URL) -> LoadedStore {
    guard FileManager.default.fileExists(atPath: url.path) else {
      // Instalasi baru: default seperti sebelumnya. DEK Keychain dibuat
      // pada save pertama; bila Keychain menolak, save gagal dan
      // persistAndEmit mengunci (lihat AppController).
      return LoadedStore(store: createDefaultStore(), lockedMessage: nil)
    }
    guard let data = try? Data(contentsOf: url) else {
      return locked("Berkas store tidak bisa dibaca. \(lockedHint)")
    }
    guard let obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else {
      return locked("Berkas store rusak: bukan objek JSON yang valid. \(lockedHint)")
    }

    if let format = obj["format"] {
      // Ada field format: harus envelope v4 yang dikenal.
      guard (format as? String) == formatV4,
            let env = try? JSONDecoder().decode(StoreEnvelopeV4.self, from: data),
            env.version == 4 else {
        return locked("Format berkas store \(format) tidak dikenal versi aplikasi ini. \(lockedHint)")
      }
      guard env.keyWrap == "keychain" else {
        return locked(
          "Store terenkripsi dengan pembungkus kunci \"\(env.keyWrap)\" yang tidak bisa dibuka di macOS (berkas mungkin berasal dari Windows). \(lockedHint)")
      }
      guard let dek = keychainLoadDek() else {
        return locked(
          "Kunci enkripsi store (DEK) tidak ditemukan di Keychain atau akses Keychain ditolak, jadi store tidak bisa dibuka. \(lockedHint)")
      }
      guard let plain = decryptEnvelope(env, dek: dek) else {
        return locked(
          "Dekripsi store gagal: kunci Keychain tidak cocok atau berkas rusak/diubah (berkas mungkin berasal dari mesin lain). \(lockedHint)")
      }
      guard let parsed = try? JSONDecoder().decode(MuseStoreFile.self, from: plain) else {
        return locked("Isi store setelah dekripsi tidak bisa dibaca. \(lockedHint)")
      }
      // Load terenkripsi berhasil: cadangan plaintext pra-v4 (bila masih
      // ada dari migrasi sesi sebelumnya) sekarang aman dihapus.
      removePreV4Backup(for: url)
      let normalized = normalize(parsed)
      if normalized.migrated {
        // Migrasi versi model lama: tulis ulang terenkripsi; kegagalan
        // tulis tidak mengunci karena isi di memori tetap valid dan
        // persist berikutnya akan mencoba lagi.
        _ = saveAtomic(normalized.store, to: url)
      }
      return LoadedStore(store: normalized.store, lockedMessage: nil)
    }

    // Tanpa field format: plaintext legacy, migrasi sekali jalan.
    guard let parsed = try? JSONDecoder().decode(MuseStoreFile.self, from: data) else {
      return locked("Berkas store lama (plaintext) rusak dan tidak bisa dibaca. \(lockedHint)")
    }
    let store = normalize(parsed).store
    // Cadangan plaintext dulu, baru envelope. .bak dihapus setelah load
    // terenkripsi berikutnya berhasil (bukan langsung), agar masih ada
    // jalan pulih bila proses mati di tengah migrasi; ia tidak
    // ditinggalkan permanen.
    let backupUrl = preV4BackupUrl(for: url)
    do {
      try data.write(to: backupUrl, options: [])
    } catch {
      return locked(
        "Migrasi enkripsi store dibatalkan: gagal menulis cadangan sementara \(backupUrl.path); berkas lama dibiarkan utuh. \(lockedHint)")
    }
    // DEK: pakai yang sudah ada di Keychain bila ada (mis. migrasi ulang
    // setelah reset parsial), kalau tidak buat dan simpan yang baru.
    // Kegagalan Keychain membatalkan migrasi dan mengunci, berkas legacy utuh.
    let dek: Data
    if let existing = keychainLoadDek() {
      dek = existing
    } else if let created = keychainCreateDek() {
      dek = created
    } else {
      return locked(
        "Migrasi enkripsi store dibatalkan: gagal menyimpan kunci (DEK) ke Keychain; berkas lama dibiarkan utuh. \(lockedHint)")
    }
    guard saveAtomic(store, to: url, dek: dek) else {
      return locked(
        "Migrasi enkripsi store gagal saat menulis envelope. Cadangan plaintext sementara ada di \(backupUrl.path). \(lockedHint)")
    }
    // Verifikasi: baca ulang berkas yang baru ditulis, dekripsi, parse.
    let verified: Bool = {
      guard let written = try? Data(contentsOf: url),
            let env = try? JSONDecoder().decode(StoreEnvelopeV4.self, from: written),
            let plain = decryptEnvelope(env, dek: dek),
            (try? JSONDecoder().decode(MuseStoreFile.self, from: plain)) != nil else {
        return false
      }
      return true
    }()
    guard verified else {
      return locked(
        "Verifikasi migrasi enkripsi store gagal. Cadangan plaintext sementara ada di \(backupUrl.path) dan berkas tidak akan ditimpa. \(lockedHint)")
    }
    return LoadedStore(store: store, lockedMessage: nil)
  }

  /// Simpan store sebagai envelope v4 terenkripsi (tmp + fsync + rename,
  /// nonce baru tiap save). Mengembalikan false bila gagal (mis. Keychain
  /// menolak); pemanggil memutuskan mode terkunci. Tidak pernah menulis
  /// plaintext.
  @discardableResult
  static func saveAtomic(_ store: MuseStoreFile, to url: URL) -> Bool {
    // DEK dari Keychain; buat baru hanya bila belum ada sama sekali
    // (instalasi baru / setelah reset). Bila item ada tetapi tidak bisa
    // dibaca, keychainLoadDek nil dan kita TIDAK menimpa item itu dengan
    // DEK baru di sini, karena envelope lama akan jadi tak terbaca;
    // pembuatan DEK baru hanya lewat jalur pemulihan/reset eksplisit
    // (replaceDekForRecovery) atau migrasi/instalasi baru di bawah.
    if let dek = keychainLoadDek() {
      return saveAtomic(store, to: url, dek: dek)
    }
    if keychainItemExists() {
      return false
    }
    guard let dek = keychainCreateDek() else { return false }
    return saveAtomic(store, to: url, dek: dek)
  }

  @discardableResult
  static func saveAtomic(_ store: MuseStoreFile, to url: URL, dek: Data) -> Bool {
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
    guard let plain = try? encoder.encode(store),
          let env = encryptEnvelope(plain, dek: dek),
          let data = try? encoder.encode(env) else {
      return false
    }
    return writeAtomicFsync(data, to: url)
  }

  /// Tulis byte atomik: tmp di direktori yang sama, fsync tmp, rename.
  static func writeAtomicFsync(_ data: Data, to url: URL) -> Bool {
    let dir = url.deletingLastPathComponent()
    try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    let tmp = dir.appendingPathComponent(".muse-store.tmp.\(UUID().uuidString)")
    do {
      try data.write(to: tmp, options: [])
      // fsync sebelum rename agar isi sudah di disk, bukan hanya cache OS.
      let handle = try FileHandle(forWritingTo: tmp)
      try handle.synchronize()
      try handle.close()
      if FileManager.default.fileExists(atPath: url.path) {
        _ = try FileManager.default.replaceItemAt(url, withItemAt: tmp)
      } else {
        try FileManager.default.moveItem(at: tmp, to: url)
      }
      return true
    } catch {
      try? FileManager.default.removeItem(at: tmp)
      return false
    }
  }

  private static func encryptEnvelope(_ plain: Data, dek: Data) -> StoreEnvelopeV4? {
    let key = SymmetricKey(data: dek)
    let nonce = AES.GCM.Nonce() // acak 12 byte, baru tiap save
    guard let sealed = try? AES.GCM.seal(plain, using: key, nonce: nonce) else {
      return nil
    }
    return StoreEnvelopeV4(
      format: formatV4,
      version: 4,
      keyWrap: "keychain",
      wrappedKey: nil,
      iv: Data(nonce).base64EncodedString(),
      tag: sealed.tag.base64EncodedString(),
      ciphertext: sealed.ciphertext.base64EncodedString()
    )
  }

  private static func decryptEnvelope(_ env: StoreEnvelopeV4, dek: Data) -> Data? {
    guard let iv = Data(base64Encoded: env.iv), iv.count == 12,
          let tag = Data(base64Encoded: env.tag), tag.count == 16,
          let ct = Data(base64Encoded: env.ciphertext) else {
      return nil
    }
    let key = SymmetricKey(data: dek)
    guard let box = try? AES.GCM.SealedBox(nonce: AES.GCM.Nonce(data: iv), ciphertext: ct, tag: tag),
          let plain = try? AES.GCM.open(box, using: key) else {
      return nil
    }
    return plain
  }

  // MARK: - DEK di Keychain (generic password)

  private static func keychainBaseQuery() -> [String: Any] {
    [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: keychainService,
      kSecAttrAccount as String: keychainAccount,
    ]
  }

  /// Baca DEK dari Keychain. nil bila item tidak ada ATAU akses ditolak;
  /// bedakan lewat keychainItemExists() bila perlu.
  static func keychainLoadDek() -> Data? {
    var query = keychainBaseQuery()
    query[kSecReturnData as String] = true
    query[kSecMatchLimit as String] = kSecMatchLimitOne
    var item: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &item)
    guard status == errSecSuccess, let data = item as? Data, data.count == 32 else {
      return nil
    }
    return data
  }

  /// Apakah item DEK ada di Keychain (tanpa membaca isinya)?
  /// errSecInteractionNotAllowed dsb. dihitung "ada" agar save tidak
  /// menimpa DEK lama dengan yang baru secara diam-diam.
  static func keychainItemExists() -> Bool {
    var query = keychainBaseQuery()
    query[kSecReturnData as String] = false
    query[kSecMatchLimit as String] = kSecMatchLimitOne
    let status = SecItemCopyMatching(query as CFDictionary, nil)
    return status != errSecItemNotFound
  }

  /// Buat DEK acak 32 byte dan simpan ke Keychain dengan akses
  /// AfterFirstUnlockThisDeviceOnly (tidak ikut backup/iCloud, hanya
  /// perangkat ini). Mengembalikan DEK, atau nil bila Keychain menolak.
  static func keychainCreateDek() -> Data? {
    var dek = Data(count: 32)
    let randomStatus = dek.withUnsafeMutableBytes { ptr in
      SecRandomCopyBytes(kSecRandomDefault, 32, ptr.baseAddress!)
    }
    guard randomStatus == errSecSuccess else { return nil }
    var attrs = keychainBaseQuery()
    attrs[kSecValueData as String] = dek
    attrs[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
    let status = SecItemAdd(attrs as CFDictionary, nil)
    guard status == errSecSuccess else { return nil }
    return dek
  }

  /// Ganti DEK Keychain dengan yang baru untuk pemulihan/reset eksplisit:
  /// hapus item lama (bila ada) lalu buat baru. Hanya dipanggil setelah
  /// pengguna memilih pemulihan; envelope lama memang sudah tak terbaca.
  static func replaceDekForRecovery() -> Data? {
    _ = SecItemDelete(keychainBaseQuery() as CFDictionary)
    return keychainCreateDek()
  }
}
