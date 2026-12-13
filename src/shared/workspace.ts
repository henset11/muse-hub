import type { AppSection, WorkspaceRecord } from "./types";

/**
 * Logika murni Mode Proyek / Workspace, dipakai renderer dan diuji unit.
 * Native (Swift/Rust) menerapkan aturan yang sama saat menyimpan/mengaktifkan:
 * nama tidak kosong (maks 60), catatan maks 500, tautan maks 2048 dan hanya
 * http/https, folder maks 1024, ikon harus dari daftar yang diizinkan, dan
 * referensi akun/grup/skill/prompt cepat yang tidak ada dinormalisasi hilang.
 */

export const WORKSPACE_NAME_MAX = 60;
export const WORKSPACE_NOTE_MAX = 500;
export const WORKSPACE_URL_MAX = 2048;
export const WORKSPACE_FOLDER_MAX = 1024;

/** Ikon emoji yang boleh dipakai workspace (validasi native sama persis). */
export const WORKSPACE_ICONS = [
  "📁", "🎓", "🎮", "🎨", "💻", "📚", "🚀", "🧪", "💡", "🏫", "🎵", "🛠",
] as const;
export const WORKSPACE_ICON_DEFAULT = "📁";

export function normalizeWorkspaceIcon(raw: unknown): string {
  return typeof raw === "string" && (WORKSPACE_ICONS as readonly string[]).includes(raw)
    ? raw
    : WORKSPACE_ICON_DEFAULT;
}

/**
 * Tautan proyek yang aman dibuka: hanya http/https dengan host, tanpa
 * spasi/kontrol. Mengembalikan URL ternormalisasi atau null bila tidak
 * valid/kosong. Dipakai saat simpan DAN saat membuka (backup impor bisa
 * berisi skema berbahaya seperti file:/javascript:).
 */
export function normalizeWorkspaceUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > WORKSPACE_URL_MAX) return null;
  if (/[\s\u0000-\u001f\u007f]/.test(trimmed)) return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (!url.hostname) return null;
  return url.toString();
}

/** Folder proyek: teks bebas terbatas panjang; keberadaan dicek native saat membuka. */
export function normalizeWorkspaceFolder(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) return "";
  return trimmed.slice(0, WORKSPACE_FOLDER_MAX);
}

function cleanIdList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v of raw) {
    if (typeof v !== "string") continue;
    const id = v.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

export const WORKSPACE_SECTIONS: AppSection[] = [
  "accounts",
  "groups",
  "skills_plugins",
  "sync",
  "settings",
];

export function isAppSection(value: unknown): value is AppSection {
  return typeof value === "string" && (WORKSPACE_SECTIONS as string[]).includes(value);
}

export interface WorkspaceDraft {
  id?: string;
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

export type WorkspaceValidation =
  | { ok: true; draft: WorkspaceDraft }
  | {
      ok: false;
      error: "name_empty" | "name_too_long" | "note_too_long" | "url_invalid" | "folder_too_long";
    };

/** Validasi + normalisasi draf workspace dari formulir. */
export function validateWorkspaceDraft(input: {
  id?: string;
  name: string;
  accountId?: string | null;
  groupId?: string | null;
  section?: string | null;
  note?: string | null;
  icon?: string | null;
  skillIds?: readonly string[] | null;
  applySkills?: boolean | null;
  quickPromptIds?: readonly string[] | null;
  projectUrl?: string | null;
  folderPath?: string | null;
}): WorkspaceValidation {
  const name = (input.name ?? "").trim();
  if (!name) return { ok: false, error: "name_empty" };
  if (name.length > WORKSPACE_NAME_MAX) return { ok: false, error: "name_too_long" };
  const note = (input.note ?? "").trim();
  if (note.length > WORKSPACE_NOTE_MAX) return { ok: false, error: "note_too_long" };
  const rawUrl = (input.projectUrl ?? "").trim();
  const projectUrl = rawUrl ? normalizeWorkspaceUrl(rawUrl) : "";
  if (rawUrl && !projectUrl) return { ok: false, error: "url_invalid" };
  const rawFolder = (input.folderPath ?? "").trim();
  if (rawFolder.length > WORKSPACE_FOLDER_MAX) return { ok: false, error: "folder_too_long" };
  return {
    ok: true,
    draft: {
      id: input.id?.trim() ? input.id.trim() : undefined,
      name,
      accountId: input.accountId?.trim() ? input.accountId.trim() : null,
      groupId: input.groupId?.trim() ? input.groupId.trim() : null,
      section: isAppSection(input.section) ? input.section : "accounts",
      note,
      icon: normalizeWorkspaceIcon(input.icon),
      skillIds: cleanIdList(input.skillIds ?? []),
      applySkills: input.applySkills === true,
      quickPromptIds: cleanIdList(input.quickPromptIds ?? []),
      projectUrl: projectUrl ?? "",
      folderPath: normalizeWorkspaceFolder(rawFolder),
    },
  };
}

function toSet(ids: ReadonlySet<string> | readonly string[] | undefined): Set<string> | null {
  if (!ids) return null;
  return ids instanceof Set ? new Set(ids) : new Set(ids);
}

/**
 * Normalisasi referensi terhadap koleksi yang ada: akun/grup yang sudah
 * dihapus menjadi null, skill/prompt cepat yang hilang dibuang dari preset
 * (workspace tidak ikut terhapus). Koleksi skill/prompt yang tidak diberikan
 * berarti tidak disaring. Ikon/tautan/folder juga dinormalisasi di sini agar
 * data dari backup impor tidak bisa menyuntikkan nilai berbahaya.
 */
export function normalizeWorkspaceRefs(
  workspace: WorkspaceRecord,
  accountIds: ReadonlySet<string> | readonly string[],
  groupIds: ReadonlySet<string> | readonly string[],
  skillIds?: ReadonlySet<string> | readonly string[],
  quickPromptIds?: ReadonlySet<string> | readonly string[]
): WorkspaceRecord {
  const accounts = toSet(accountIds)!;
  const groups = toSet(groupIds)!;
  const skills = toSet(skillIds);
  const prompts = toSet(quickPromptIds);
  return {
    ...workspace,
    accountId: workspace.accountId && accounts.has(workspace.accountId) ? workspace.accountId : null,
    groupId: workspace.groupId && groups.has(workspace.groupId) ? workspace.groupId : null,
    section: isAppSection(workspace.section) ? workspace.section : "accounts",
    icon: normalizeWorkspaceIcon(workspace.icon),
    skillIds: cleanIdList(workspace.skillIds ?? []).filter((id) => !skills || skills.has(id)),
    applySkills: workspace.applySkills === true,
    quickPromptIds: cleanIdList(workspace.quickPromptIds ?? []).filter(
      (id) => !prompts || prompts.has(id)
    ),
    projectUrl: normalizeWorkspaceUrl(workspace.projectUrl) ?? "",
    folderPath: normalizeWorkspaceFolder(workspace.folderPath),
  };
}

export interface WorkspaceSkillPlan {
  /** Skill global yang harus enabled setelah aktivasi. */
  enableIds: string[];
  /** Skill global yang harus dinonaktifkan setelah aktivasi. */
  disableIds: string[];
  /** Id preset yang sudah tidak ada (untuk pemberitahuan). */
  missingIds: string[];
}

/**
 * Rencana penerapan preset skill: enabled persis preset yang masih ada,
 * skill global lain mati. Hanya skill global yang dikelola (pemanggil
 * menyaring scope group_chat keluar dari globalSkillIds).
 */
export function planWorkspaceSkills(
  presetSkillIds: readonly string[],
  globalSkillIds: readonly string[]
): WorkspaceSkillPlan {
  const existing = new Set(globalSkillIds);
  const preset = cleanIdList(presetSkillIds);
  const enableIds = preset.filter((id) => existing.has(id));
  const enableSet = new Set(enableIds);
  return {
    enableIds,
    disableIds: globalSkillIds.filter((id) => !enableSet.has(id)),
    missingIds: preset.filter((id) => !existing.has(id)),
  };
}

/**
 * Prompt cepat yang ditampilkan untuk workspace aktif: pilihan workspace
 * bila non-kosong (yang terhapus dilewati, urutan pilihan dipertahankan),
 * selain itu semua prompt seperti biasa.
 */
export function filterQuickPromptsForWorkspace<T extends { id: string }>(
  prompts: readonly T[],
  workspace: Pick<WorkspaceRecord, "quickPromptIds"> | null | undefined
): T[] {
  const chosen = cleanIdList(workspace?.quickPromptIds ?? []);
  if (chosen.length === 0) return [...prompts];
  const byId = new Map(prompts.map((p) => [p.id, p]));
  return chosen.map((id) => byId.get(id)).filter((p): p is T => Boolean(p));
}

/**
 * Pemetaan shortcut aktivasi workspace: Ctrl+Alt+1..9 (Windows) /
 * Cmd+Option+1..9 (macOS). Mengembalikan indeks 0..8 atau null.
 * Mod lain (Shift, Ctrl tanpa Alt, dsb.) dan tombol selain 1-9 ditolak
 * agar tidak bentrok dengan shortcut ganti akun Ctrl/Cmd+1..9 yang ada.
 */
export function workspaceShortcutIndex(e: {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
}): number | null {
  if (!e.altKey || e.shiftKey) return null;
  if (!e.ctrlKey && !e.metaKey) return null;
  if (e.key.length !== 1 || e.key < "1" || e.key > "9") return null;
  return Number(e.key) - 1;
}

export interface WorkspaceActivationPlan {
  /** Akun yang perlu diaktifkan, atau null bila tidak ada/sudah terhapus. */
  accountId: string | null;
  /** Grup yang perlu dijadikan aktif, atau null bila tidak ada/sudah terhapus. */
  groupId: string | null;
  section: AppSection;
  /** Referensi yang hilang saat aktivasi (untuk pemberitahuan ke pengguna). */
  missingAccount: boolean;
  missingGroup: boolean;
  /** Preset skill diterapkan? (hanya bila applySkills menyala) */
  applySkills: boolean;
  /** Id skill preset yang sudah terhapus (bila applySkills). */
  missingSkillIds: string[];
}

/**
 * Rencana aktivasi workspace: lewati referensi yang sudah terhapus,
 * tetap navigasi ke halaman tujuan. Tidak pernah menjalankan CLI/prompt.
 */
export function planWorkspaceActivation(
  workspace: WorkspaceRecord,
  accountIds: ReadonlySet<string> | readonly string[],
  groupIds: ReadonlySet<string> | readonly string[],
  globalSkillIds?: ReadonlySet<string> | readonly string[]
): WorkspaceActivationPlan {
  const accounts = toSet(accountIds)!;
  const groups = toSet(groupIds)!;
  const missingAccount = Boolean(workspace.accountId) && !accounts.has(workspace.accountId!);
  const missingGroup = Boolean(workspace.groupId) && !groups.has(workspace.groupId!);
  const applySkills = workspace.applySkills === true;
  const skills = toSet(globalSkillIds);
  const missingSkillIds =
    applySkills && skills
      ? cleanIdList(workspace.skillIds ?? []).filter((id) => !skills.has(id))
      : [];
  return {
    accountId: workspace.accountId && !missingAccount ? workspace.accountId : null,
    groupId: workspace.groupId && !missingGroup ? workspace.groupId : null,
    section: isAppSection(workspace.section) ? workspace.section : "accounts",
    missingAccount,
    missingGroup,
    applySkills,
    missingSkillIds,
  };
}

/** Urutan tampilan: terakhir dipakai lebih dulu, lalu nama (A–Z). */
export function sortWorkspaces(workspaces: readonly WorkspaceRecord[]): WorkspaceRecord[] {
  return [...workspaces].sort((a, b) => {
    const aUsed = a.lastUsedAtMs ?? 0;
    const bUsed = b.lastUsedAtMs ?? 0;
    if (bUsed !== aUsed) return bUsed - aUsed;
    return a.name.localeCompare(b.name, "id-ID", { sensitivity: "base" });
  });
}

/** Nama bawaan saat menyimpan tampilan saat ini, mis. dari nama grup/akun aktif. */
export function suggestWorkspaceName(input: {
  groupName?: string | null;
  accountAlias?: string | null;
  existingNames?: readonly string[];
}): string {
  const base = (input.groupName?.trim() || input.accountAlias?.trim() || "Proyek Baru").slice(
    0,
    WORKSPACE_NAME_MAX
  );
  const taken = new Set((input.existingNames ?? []).map((n) => n.trim().toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  for (let i = 2; i < 100; i += 1) {
    const candidate = `${base} ${i}`.slice(0, WORKSPACE_NAME_MAX);
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
  return base;
}
