import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  filterQuickPromptsForWorkspace,
  normalizeWorkspaceFolder,
  normalizeWorkspaceIcon,
  normalizeWorkspaceRefs,
  normalizeWorkspaceUrl,
  planWorkspaceActivation,
  planWorkspaceSkills,
  sortWorkspaces,
  suggestWorkspaceName,
  validateWorkspaceDraft,
  workspaceShortcutIndex,
  WORKSPACE_FOLDER_MAX,
  WORKSPACE_ICON_DEFAULT,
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
    icon: "🎓",
    skillIds: [],
    applySkills: false,
    quickPromptIds: [],
    projectUrl: "",
    folderPath: "",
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

describe("Workspace skill/quick-prompt presets", () => {
  it("normalizes deleted skill/prompt refs away, dedupes, keeps workspace", () => {
    const out = normalizeWorkspaceRefs(
      ws({ skillIds: ["sk-1", "sk-gone", "sk-1"], quickPromptIds: ["qp-1", "qp-gone"] }),
      ["acc-1"],
      ["grp-1"],
      ["sk-1", "sk-2"],
      ["qp-1"]
    );
    assert.deepEqual(out.skillIds, ["sk-1"]);
    assert.deepEqual(out.quickPromptIds, ["qp-1"]);
    assert.equal(out.name, "KelasPaham");
  });

  it("without skill/prompt collections, refs are kept (only deduped)", () => {
    const out = normalizeWorkspaceRefs(ws({ skillIds: ["a", "a", " b "] }), ["acc-1"], ["grp-1"]);
    assert.deepEqual(out.skillIds, ["a", "b"]);
  });

  it("skill plan enables exactly the surviving preset and disables other globals", () => {
    const plan = planWorkspaceSkills(["sk-1", "sk-gone", "sk-3"], ["sk-1", "sk-2", "sk-3"]);
    assert.deepEqual(plan.enableIds, ["sk-1", "sk-3"]);
    assert.deepEqual(plan.disableIds, ["sk-2"]);
    assert.deepEqual(plan.missingIds, ["sk-gone"]);
    // Empty preset with applySkills on = all global skills off.
    assert.deepEqual(planWorkspaceSkills([], ["sk-1"]).disableIds, ["sk-1"]);
  });

  it("activation plan reports missing preset skills only when applying", () => {
    const applying = planWorkspaceActivation(
      ws({ applySkills: true, skillIds: ["sk-1", "sk-gone"] }),
      ["acc-1"],
      ["grp-1"],
      ["sk-1"]
    );
    assert.equal(applying.applySkills, true);
    assert.deepEqual(applying.missingSkillIds, ["sk-gone"]);
    const notApplying = planWorkspaceActivation(
      ws({ applySkills: false, skillIds: ["sk-gone"] }),
      ["acc-1"],
      ["grp-1"],
      ["sk-1"]
    );
    assert.equal(notApplying.applySkills, false);
    assert.deepEqual(notApplying.missingSkillIds, []);
  });

  it("quick prompts: chosen subset in chosen order, deleted skipped, empty = all", () => {
    const prompts = [{ id: "qp-1" }, { id: "qp-2" }, { id: "qp-3" }];
    assert.deepEqual(
      filterQuickPromptsForWorkspace(prompts, ws({ quickPromptIds: ["qp-3", "qp-gone", "qp-1"] })).map((p) => p.id),
      ["qp-3", "qp-1"]
    );
    assert.deepEqual(
      filterQuickPromptsForWorkspace(prompts, ws({ quickPromptIds: [] })).map((p) => p.id),
      ["qp-1", "qp-2", "qp-3"]
    );
    assert.deepEqual(filterQuickPromptsForWorkspace(prompts, null).map((p) => p.id), [
      "qp-1",
      "qp-2",
      "qp-3",
    ]);
  });
});

describe("Workspace link/folder/icon safety", () => {
  it("accepts only http/https URLs with a host", () => {
    assert.equal(normalizeWorkspaceUrl("https://github.com/henset11/kelas-paham"), "https://github.com/henset11/kelas-paham");
    assert.equal(normalizeWorkspaceUrl(" http://localhost:3000/x "), "http://localhost:3000/x");
    for (const bad of [
      "file:///C:/Windows/System32/calc.exe",
      "javascript:alert(1)",
      "data:text/html,hi",
      "ms-msdt:/id",
      "github.com/no-scheme",
      "https://",
      "https://exa mple.com",
      "",
      "   ",
    ]) {
      assert.equal(normalizeWorkspaceUrl(bad), null, bad);
    }
    assert.equal(normalizeWorkspaceUrl("https://example.com/" + "a".repeat(3000)), null);
  });

  it("draft validation rejects dangerous URLs and over-long folders", () => {
    assert.deepEqual(validateWorkspaceDraft({ name: "X", projectUrl: "file:///etc/passwd" }), {
      ok: false,
      error: "url_invalid",
    });
    assert.deepEqual(
      validateWorkspaceDraft({ name: "X", folderPath: "a".repeat(WORKSPACE_FOLDER_MAX + 1) }),
      { ok: false, error: "folder_too_long" }
    );
    const ok = validateWorkspaceDraft({
      name: "KelasPaham",
      icon: "🎓",
      skillIds: ["sk-1", "sk-1"],
      applySkills: true,
      quickPromptIds: ["qp-1"],
      projectUrl: "https://github.com/henset11/kelas-paham",
      folderPath: "  C:\\Proyek\\KelasPaham  ",
    });
    assert.equal(ok.ok, true);
    if (ok.ok) {
      assert.equal(ok.draft.icon, "🎓");
      assert.deepEqual(ok.draft.skillIds, ["sk-1"]);
      assert.equal(ok.draft.applySkills, true);
      assert.equal(ok.draft.folderPath, "C:\\Proyek\\KelasPaham");
    }
  });

  it("icon must come from the allowlist; folder control chars are stripped", () => {
    assert.equal(normalizeWorkspaceIcon("🎮"), "🎮");
    assert.equal(normalizeWorkspaceIcon("teks panjang suntikan"), WORKSPACE_ICON_DEFAULT);
    assert.equal(normalizeWorkspaceIcon(undefined), WORKSPACE_ICON_DEFAULT);
    assert.equal(normalizeWorkspaceFolder("C:\\Proyek"), "C:\\Proyek");
    assert.equal(normalizeWorkspaceFolder("a\u0000b"), "");
    // Imported backup values are sanitized by ref normalization too.
    const out = normalizeWorkspaceRefs(
      ws({ icon: "jahat", projectUrl: "file:///x", folderPath: "a\u001fb" }),
      ["acc-1"],
      ["grp-1"]
    );
    assert.equal(out.icon, WORKSPACE_ICON_DEFAULT);
    assert.equal(out.projectUrl, "");
    assert.equal(out.folderPath, "");
  });
});

describe("Workspace shortcut mapping", () => {
  it("Ctrl+Alt / Cmd+Option + 1..9 maps to display index", () => {
    assert.equal(workspaceShortcutIndex({ key: "1", ctrlKey: true, altKey: true }), 0);
    assert.equal(workspaceShortcutIndex({ key: "9", metaKey: true, altKey: true }), 8);
    assert.equal(workspaceShortcutIndex({ key: "3", ctrlKey: true, metaKey: true, altKey: true }), 2);
  });

  it("rejects account-switch and other combos", () => {
    assert.equal(workspaceShortcutIndex({ key: "1", ctrlKey: true }), null); // ganti akun
    assert.equal(workspaceShortcutIndex({ key: "1", metaKey: true }), null);
    assert.equal(workspaceShortcutIndex({ key: "1", altKey: true }), null);
    assert.equal(workspaceShortcutIndex({ key: "1", ctrlKey: true, altKey: true, shiftKey: true }), null);
    assert.equal(workspaceShortcutIndex({ key: "0", ctrlKey: true, altKey: true }), null);
    assert.equal(workspaceShortcutIndex({ key: "a", ctrlKey: true, altKey: true }), null);
  });
});
