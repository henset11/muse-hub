import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  sortAccountsForList,
  nextUnreadCount,
  isReplyFinishedTransition,
  isNeedsAuthTransition,
  quotaWarningDecision,
  quotaCycleKey,
  boundMemberKeys,
} from "../shared/account-activity";

describe("sortAccountsForList", () => {
  const accounts = [
    { id: "a", lastActivityAtMs: 100 },
    { id: "b", pinned: true, lastActivityAtMs: 50 },
    { id: "c", lastActivityAtMs: 300 },
    { id: "d" },
    { id: "e", pinned: true, lastActivityAtMs: 400 },
  ];

  it("manual: pin di atas, sisanya urutan asli", () => {
    assert.deepEqual(
      sortAccountsForList(accounts, "manual").map((a) => a.id),
      ["b", "e", "a", "c", "d"],
    );
  });

  it("activity: pin tetap di atas, lalu aktivitas terbaru, tanpa catatan di belakang", () => {
    assert.deepEqual(
      sortAccountsForList(accounts, "activity").map((a) => a.id),
      ["e", "b", "c", "a", "d"],
    );
  });

  it("activity seri memakai urutan asli", () => {
    const tied = [
      { id: "x", lastActivityAtMs: 10 },
      { id: "y", lastActivityAtMs: 10 },
    ];
    assert.deepEqual(sortAccountsForList(tied, "activity").map((a) => a.id), ["x", "y"]);
  });
});

describe("unread", () => {
  it("bertambah saat balasan selesai di akun yang tidak dilihat", () => {
    assert.equal(nextUnreadCount(0, "working", "idle", false), 1);
    assert.equal(nextUnreadCount(2, "working", "idle", false), 3);
  });
  it("tidak bertambah saat sedang dilihat, dan reset", () => {
    assert.equal(nextUnreadCount(5, "working", "idle", true), 0);
    assert.equal(nextUnreadCount(5, "idle", "working", true), 0);
  });
  it("transisi lain tidak mengubah hitungan", () => {
    assert.equal(nextUnreadCount(2, "idle", "working", false), 2);
    assert.equal(nextUnreadCount(2, "working", "needs_auth", false), 2);
    assert.equal(nextUnreadCount(2, null, "idle", false), 2);
  });
  it("dibatasi 99 dan nilai rusak dianggap 0", () => {
    assert.equal(nextUnreadCount(99, "working", "idle", false), 99);
    assert.equal(nextUnreadCount(Number.NaN, "working", "idle", false), 1);
  });
  it("predikat transisi", () => {
    assert.equal(isReplyFinishedTransition("working", "idle"), true);
    assert.equal(isReplyFinishedTransition("idle", "idle"), false);
    assert.equal(isNeedsAuthTransition("working", "needs_auth"), true);
    assert.equal(isNeedsAuthTransition("needs_auth", "needs_auth"), false);
  });
});

describe("quotaWarningDecision", () => {
  const fresh = { cycleKey: null, warnedLevel: 0 };
  it("di bawah 80 tidak memperingatkan", () => {
    const d = quotaWarningDecision(79, "reset:1", fresh);
    assert.equal(d.warnLevel, null);
    assert.deepEqual(d.nextState, { cycleKey: "reset:1", warnedLevel: 0 });
  });
  it("80 sekali, lalu 90 sekali, dalam siklus yang sama", () => {
    const d1 = quotaWarningDecision(82, "reset:1", fresh);
    assert.equal(d1.warnLevel, 80);
    const d2 = quotaWarningDecision(85, "reset:1", d1.nextState);
    assert.equal(d2.warnLevel, null);
    const d3 = quotaWarningDecision(93, "reset:1", d2.nextState);
    assert.equal(d3.warnLevel, 90);
    const d4 = quotaWarningDecision(99, "reset:1", d3.nextState);
    assert.equal(d4.warnLevel, null);
  });
  it("lompat langsung ke >=90 hanya satu peringatan 90", () => {
    const d = quotaWarningDecision(95, "reset:1", fresh);
    assert.equal(d.warnLevel, 90);
    assert.equal(d.nextState.warnedLevel, 90);
  });
  it("siklus baru mengosongkan penanda", () => {
    const d = quotaWarningDecision(85, "reset:2", { cycleKey: "reset:1", warnedLevel: 90 });
    assert.equal(d.warnLevel, 80);
  });
  it("pemakaian turun jauh (reset) mengosongkan penanda", () => {
    const d = quotaWarningDecision(10, "reset:1", { cycleKey: "reset:1", warnedLevel: 90 });
    assert.equal(d.warnLevel, null);
    assert.equal(d.nextState.warnedLevel, 0);
    const d2 = quotaWarningDecision(81, "reset:1", d.nextState);
    assert.equal(d2.warnLevel, 80);
  });
  it("persen tidak diketahui tidak memperingatkan dan tidak menghapus penanda siklus sama", () => {
    const d = quotaWarningDecision(null, "reset:1", { cycleKey: "reset:1", warnedLevel: 80 });
    assert.equal(d.warnLevel, null);
    assert.equal(d.nextState.warnedLevel, 80);
  });
});

describe("quotaCycleKey + boundMemberKeys", () => {
  it("resetAtMs didahulukan atas subteks", () => {
    assert.equal(quotaCycleKey({ resetAtMs: 1234.7, planSubtext: "x" }), "reset:1234");
    assert.equal(quotaCycleKey({ planSubtext: " Direset pada 20/12 " }), "sub:Direset pada 20/12");
    assert.equal(quotaCycleKey(null), null);
    assert.equal(quotaCycleKey({}), null);
  });
  it("normalisasi binding peta (Windows) dan daftar (macOS)", () => {
    assert.deepEqual(
      [...boundMemberKeys({ "muse:a": "https://muse.ai/thread/1", "muse:b": "" })],
      ["muse:a"],
    );
    assert.deepEqual(
      [...boundMemberKeys([{ member: { kind: "muse", id: "c" }, threadUrl: "https://muse.ai/thread/2" }])],
      ["muse:c"],
    );
    assert.equal(boundMemberKeys(undefined).size, 0);
  });
});
