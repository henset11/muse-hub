import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  normalizeWorkspaceRefs,
  planWorkspaceActivation,
  sortWorkspaces,
  suggestWorkspaceName,
  validateWorkspaceDraft,
  WORKSPACE_NAME_MAX,
  WORKSPACE_NOTE_MAX,
} from "../shared/workspace";
import type { WorkspaceRecord } from "../shared/types";

function ws(partial: Partial<WorkspaceRecord>): WorkspaceRecord {
  return {
    id: "ws-1",
    name: "KelasPaham",
    accountId: "acc-1",
    groupId: "grp-1",
    section: "groups",
    note: "",
    createdAtMs: 1000,
    updatedAtMs: 1000,
    lastUsedAtMs: null,
    ...partial,
  };
}

describe("Workspace draft validation", () => {
  it("trims name/note and normalizes empty refs to null", () => {
    const r = validateWorkspaceDraft({
      name: "  Kota Belajar  ",
      accountId: "  ",
      groupId: null,
      section: "accounts",
      note: "  catatan  ",
    });
    assert.equal(r.ok, true);
    if (r.ok) {
      assert.equal(r.draft.name, "Kota Belajar");
      assert.equal(r.draft.accountId, null);
      assert.equal(r.draft.groupId, null);
      assert.equal(r.draft.note, "catatan");
      assert.equal(r.draft.id, undefined);
    }
  });

  it("rejects empty and over-long names and over-long notes", () => {
    assert.deepEqual(validateWorkspaceDraft({ name: "   " }), { ok: false, error: "name_empty" });
    assert.deepEqual(validateWorkspaceDraft({ name: "x".repeat(WORKSPACE_NAME_MAX + 1) }), {
      ok: false,
      error: "name_too_long",
    });
    assert.deepEqual(
      validateWorkspaceDraft({ name: "Logo", note: "y".repeat(WORKSPACE_NOTE_MAX + 1) }),
      { ok: false, error: "note_too_long" }
    );
    assert.equal(validateWorkspaceDraft({ name: "x".repeat(WORKSPACE_NAME_MAX) }).ok, true);
  });

  it("falls back to accounts section for unknown section values", () => {
    const r = validateWorkspaceDraft({ name: "Logo", section: "bogus" });
    assert.equal(r.ok, true);
    if (r.ok) assert.equal(r.draft.section, "accounts");
    const r2 = validateWorkspaceDraft({ name: "Logo", section: "skills_plugins" });
    assert.equal(r2.ok, true);
    if (r2.ok) assert.equal(r2.draft.section, "skills_plugins");
  });
});

describe("Workspace reference normalization & activation plan", () => {
  it("keeps existing refs and nulls deleted account/group refs", () => {
    const kept = normalizeWorkspaceRefs(ws({}), ["acc-1"], ["grp-1"]);
    assert.equal(kept.accountId, "acc-1");
    assert.equal(kept.groupId, "grp-1");

    const gone = normalizeWorkspaceRefs(ws({}), ["acc-lain"], []);
    assert.equal(gone.accountId, null);
    assert.equal(gone.groupId, null);
    // Workspace itself survives; only the dangling refs are cleared.
    assert.equal(gone.name, "KelasPaham");
  });

  it("activation skips missing refs but still navigates to the section", () => {
    const plan = planWorkspaceActivation(ws({ section: "groups" }), [], ["grp-1"]);
    assert.equal(plan.accountId, null);
    assert.equal(plan.missingAccount, true);
    assert.equal(plan.groupId, "grp-1");
    assert.equal(plan.missingGroup, false);
    assert.equal(plan.section, "groups");
  });

  it("activation with no refs set is not treated as missing", () => {
    const plan = planWorkspaceActivation(ws({ accountId: null, groupId: null }), [], []);
    assert.equal(plan.missingAccount, false);
    assert.equal(plan.missingGroup, false);
    assert.equal(plan.accountId, null);
    assert.equal(plan.groupId, null);
  });
});

describe("Workspace ordering & naming", () => {
  it("sorts by lastUsed desc, then name asc; never-used go last by name", () => {
    const sorted = sortWorkspaces([
      ws({ id: "a", name: "Logo", lastUsedAtMs: null }),
      ws({ id: "b", name: "Kota Belajar", lastUsedAtMs: 5000 }),
      ws({ id: "c", name: "KelasPaham", lastUsedAtMs: 9000 }),
      ws({ id: "d", name: "Arah Tuju", lastUsedAtMs: null }),
    ]);
    assert.deepEqual(
      sorted.map((w) => w.id),
      ["c", "b", "d", "a"]
    );
  });

  it("suggests a name from group, then account, avoiding duplicates", () => {
    assert.equal(
      suggestWorkspaceName({ groupName: "KelasPaham", accountAlias: "Akun 1" }),
      "KelasPaham"
    );
    assert.equal(suggestWorkspaceName({ groupName: null, accountAlias: "Akun 1" }), "Akun 1");
    assert.equal(suggestWorkspaceName({}), "Proyek Baru");
    assert.equal(
      suggestWorkspaceName({ groupName: "Logo", existingNames: ["logo", "Logo 2"] }),
      "Logo 3"
    );
  });
});
