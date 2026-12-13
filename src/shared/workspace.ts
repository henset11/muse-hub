import type { AppSection, WorkspaceRecord } from "./types";

/**
 * Logika murni Mode Proyek / Workspace, dipakai renderer dan diuji unit.
 * Native (Swift/Rust) menerapkan aturan yang sama saat menyimpan/mengaktifkan:
 * nama tidak kosong (maks 60 karakter), catatan maks 500 karakter,
 * referensi akun/grup yang tidak ada dinormalisasi menjadi null.
 */

export const WORKSPACE_NAME_MAX = 60;
export const WORKSPACE_NOTE_MAX = 500;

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
}

export type WorkspaceValidation =
  | { ok: true; draft: WorkspaceDraft }
  | { ok: false; error: "name_empty" | "name_too_long" | "note_too_long" };

/** Validasi + normalisasi draf workspace dari formulir. */
export function validateWorkspaceDraft(input: {
  id?: string;
  name: string;
  accountId?: string | null;
  groupId?: string | null;
  section?: string | null;
  note?: string | null;
}): WorkspaceValidation {
  const name = (input.name ?? "").trim();
  if (!name) return { ok: false, error: "name_empty" };
  if (name.length > WORKSPACE_NAME_MAX) return { ok: false, error: "name_too_long" };
  const note = (input.note ?? "").trim();
  if (note.length > WORKSPACE_NOTE_MAX) return { ok: false, error: "note_too_long" };
  return {
    ok: true,
    draft: {
      id: input.id?.trim() ? input.id.trim() : undefined,
      name,
      accountId: input.accountId?.trim() ? input.accountId.trim() : null,
      groupId: input.groupId?.trim() ? input.groupId.trim() : null,
      section: isAppSection(input.section) ? input.section : "accounts",
      note,
    },
  };
}

/**
 * Normalisasi referensi terhadap koleksi yang ada: akun/grup yang sudah
 * dihapus menjadi null (workspace tidak ikut terhapus).
 */
export function normalizeWorkspaceRefs(
  workspace: WorkspaceRecord,
  accountIds: ReadonlySet<string> | readonly string[],
  groupIds: ReadonlySet<string> | readonly string[]
): WorkspaceRecord {
  const accounts = accountIds instanceof Set ? accountIds : new Set(accountIds);
  const groups = groupIds instanceof Set ? groupIds : new Set(groupIds);
  return {
    ...workspace,
    accountId: workspace.accountId && accounts.has(workspace.accountId) ? workspace.accountId : null,
    groupId: workspace.groupId && groups.has(workspace.groupId) ? workspace.groupId : null,
    section: isAppSection(workspace.section) ? workspace.section : "accounts",
  };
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
}

/**
 * Rencana aktivasi workspace: lewati referensi yang sudah terhapus,
 * tetap navigasi ke halaman tujuan. Tidak pernah menjalankan CLI/prompt.
 */
export function planWorkspaceActivation(
  workspace: WorkspaceRecord,
  accountIds: ReadonlySet<string> | readonly string[],
  groupIds: ReadonlySet<string> | readonly string[]
): WorkspaceActivationPlan {
  const accounts = accountIds instanceof Set ? accountIds : new Set(accountIds);
  const groups = groupIds instanceof Set ? groupIds : new Set(groupIds);
  const missingAccount = Boolean(workspace.accountId) && !accounts.has(workspace.accountId!);
  const missingGroup = Boolean(workspace.groupId) && !groups.has(workspace.groupId!);
  return {
    accountId: workspace.accountId && !missingAccount ? workspace.accountId : null,
    groupId: workspace.groupId && !missingGroup ? workspace.groupId : null,
    section: isAppSection(workspace.section) ? workspace.section : "accounts",
    missingAccount,
    missingGroup,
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
