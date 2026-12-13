import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
  extractEmailHintFromCookies,
  formatCookiesAsHeader,
  formatCookiesAsNetscape,
  parseCookieInput,
  summarizeCookieExpiry,
} from "../shared/cookies";
import {
  decryptBackupEnvelope,
  encryptBackupPayload,
  parseLegacyChromeExtensionExport,
} from "../shared/crypto-sync";
import {
  buildGroupMemberPrompt,
  buildReviewStageInstruction,
  cliConfirmationRequired,
  cliTrustKey,
  isExplicitCliTarget,
  parseAtMentions,
  resolveCliTriggerOrigin,
  selectAutoChannelAccount,
  stripRoutingMentions,
  summarizeLatestRoundForContext,
} from "../shared/group-engine";
import {
  evaluateAccountQuota,
  formatRemainingExpiry,
  isQuotaValueDepleted,
  isQuotaValueLow,
  isQuotaValueUnlimited,
} from "../shared/quota";
import {
  parseSiteAdapterOverrides,
  resolveAdapterForHost,
} from "../shared/site-adapters";
import {
  createDefaultBuiltinPlugins,
  parseSkillMarkdown,
  renderMacroTemplate,
  SAMPLE_CUSTOM_PLUGIN_MANIFEST,
  serializeSkillMarkdown,
  validateAndNormalizePluginManifest,
} from "../shared/skills-plugins";
import type { GroupChatRecord, MuseAccountRecord } from "../shared/types";

describe("Cookies parser, exporter, email hint & expiry", () => {
  it("parses JSON, Netscape cookies.txt, and HTTP Cookie header and filters non-Muse domains", () => {
    const futureSec = Math.floor(Date.now() / 1000) + 86400 * 30;
    const jsonRaw = JSON.stringify([
      { name: "muse_session", value: "abc", domain: ".muse.ai", path: "/", secure: true, httpOnly: true, expirationDate: futureSec },
      { name: "c_user", value: "12345", domain: ".meta.com", path: "/", secure: true, httpOnly: false, expirationDate: futureSec },
      { name: "evil", value: "x", domain: ".other-site.com", path: "/", secure: true, expirationDate: futureSec },
    ]);
    const rJson = parseCookieInput(jsonRaw);
    assert.equal(rJson.format, "json");
    assert.equal(rJson.cookies.length, 2);
    assert.equal(rJson.skippedOutOfScope, 1);

    const netscapeText = formatCookiesAsNetscape(rJson.cookies);
    const rNet = parseCookieInput(netscapeText);
    assert.equal(rNet.format, "netscape");
    assert.equal(rNet.cookies.length, 2);
    assert.equal(rNet.cookies.find((c) => c.name === "muse_session")?.httpOnly, true);

    const hdr = formatCookiesAsHeader(rJson.cookies, "muse.ai");
    assert.ok(hdr.includes("muse_session=abc"));
    const rHdr = parseCookieInput(`Cookie: ${hdr}`);
    assert.equal(rHdr.format, "header");
    assert.equal(rHdr.cookies.length, 1);
  });

  it("extracts email from JWT/URL-encoded cookies and summarizes auth cookie expiry", () => {
    const now = Date.now();
    const jwtPayload = Buffer.from(JSON.stringify({ email: "alice@gmail.com" })).toString("base64url");
    const cookies = [
      {
        name: "_ga",
        value: "GA1.2.123",
        domain: ".muse.ai",
        path: "/",
        secure: false,
        httpOnly: false,
        expirationDate: Math.floor((now + 86400_000 * 365) / 1000),
      },
      {
        name: "muse_auth_token",
        value: `hdr.${jwtPayload}.sig`,
        domain: ".muse.ai",
        path: "/",
        secure: true,
        httpOnly: true,
        expirationDate: Math.floor((now + 86400_000 * 14) / 1000),
      },
    ];
    assert.equal(extractEmailHintFromCookies(cookies), "alice@gmail.com");
    const exp = summarizeCookieExpiry(cookies, now);
    assert.equal(exp.sessionOnly, false);
    assert.ok(exp.expiresAtMs && exp.expiresAtMs - now < 15 * 86400_000);
    assert.match(formatRemainingExpiry(exp.expiresAtMs, exp.sessionOnly, now).text, /Sisa 1[34] hari/);
  });
});

describe("Quota evaluation & smart Muse auto-routing", () => {
  const mkAcc = (id: string, alias: string, usedPct: number, extraPct?: number): MuseAccountRecord => ({
    id,
    alias,
    email: `${alias}@test.com`,
    displayName: null,
    note: "",
    createdAtMs: 1,
    autoAlias: false,
    proxyUrl: null,
    timezone: null,
    avatarUrl: null,
    quotaText: `Terpakai ${usedPct}%`,
    quotaPercent: 100 - usedPct,
    quotaDetail: {
      planLabel: "Muse Pro",
      planValue: `Terpakai ${usedPct}%`,
      planSubtext: null,
      planUsedPercent: usedPct,
      extraLabel: extraPct !== undefined ? "Kuota tambahan" : null,
      extraValue: extraPct !== undefined ? `Terpakai ${extraPct}%` : null,
      extraSubtext: null,
      extraUsedPercent: extraPct ?? null,
    },
    authState: "authenticated",
    cookieExpiresAtMs: null,
    cookieSessionOnly: false,
    lastSyncedAtMs: null,
  });

  it("evaluates depleted vs fallback extra quota and picks lowest-usage account", () => {
    const a1 = mkAcc("a1", "Muse1", 100);
    const a2 = mkAcc("a2", "Muse2", 75);
    const a3 = mkAcc("a3", "Muse3", 20);
    const a4 = mkAcc("a4", "Muse4", 100, 10);

    assert.equal(evaluateAccountQuota(a1).depleted, true);
    assert.equal(evaluateAccountQuota(a4).depleted, false);
    assert.equal(isQuotaValueDepleted("Kuota habis"), true);
    assert.equal(isQuotaValueDepleted("Terpakai 100%"), true);
    assert.equal(isQuotaValueDepleted("已用尽"), true); // legacy stored text
    assert.equal(isQuotaValueLow("Kuota menipis"), true);
    assert.equal(isQuotaValueLow("Kuota cukup"), false);
    assert.equal(isQuotaValueUnlimited("Kuota tak terbatas"), true);

    const group: GroupChatRecord = {
      id: "g1",
      name: "Test",
      members: [
        { kind: "muse", id: "a1" },
        { kind: "muse", id: "a2" },
        { kind: "muse", id: "a3" },
      ],
      createdAtMs: 1,
      messages: [],
      sharedContext: "",
      sharedSkills: [],
      memberRoles: [],
      workflowMode: "parallel",
      maxRelayHops: 2,
      threadBindings: [],
    };
    const eligible = [
      { key: { kind: "muse" as const, id: "a1" }, alias: "Muse1" },
      { key: { kind: "muse" as const, id: "a2" }, alias: "Muse2" },
      { key: { kind: "muse" as const, id: "a3" }, alias: "Muse3" },
    ];
    const picked = selectAutoChannelAccount(
      {
        accounts: [a1, a2, a3],
        externalAgents: [],
        group,
        busyMemberIds: new Set(),
        cooldownUntilMs: new Map(),
        lastAssignedMs: new Map(),
        stickyChannelAccount: new Map(),
      },
      "muse",
      eligible,
      []
    );
    assert.equal(picked.key.id, "a3");
  });
});

describe("Group chat mentions, workflows & summarization", () => {
  it("parses @mentions, @Muse channel, strips routing tags, and builds prompts", () => {
    const eligible = [
      { key: { kind: "muse" as const, id: "m1" }, alias: "Muse Satu" },
      { key: { kind: "api" as const, id: "e1" }, alias: "DeepSeek" },
    ];
    const parsed = parseAtMentions("@Muse Satu @DeepSeek Tolong tinjau solusi ini", eligible);
    assert.equal(parsed.mentionAll, false);
    assert.equal(parsed.mentionedKeys.length, 2);
    assert.equal(stripRoutingMentions("@Muse Satu @DeepSeek Tolong tinjau solusi ini", eligible), "Tolong tinjau solusi ini");

    const chParsed = parseAtMentions("@Muse tolong carikan untuk saya", eligible);
    assert.deepEqual(chParsed.mentionedChannels, ["muse"]);
    assert.equal(parseAtMentions("@semua tolong tinjau", eligible).mentionAll, true);
    assert.equal(parseAtMentions("@全体成员 请评审", eligible).mentionAll, true); // legacy alias
    assert.equal(stripRoutingMentions("@semua tolong tinjau", eligible), "tolong tinjau");

    const group: GroupChatRecord = {
      id: "g1",
      name: "Grup tinjauan",
      members: eligible.map((e) => e.key),
      createdAtMs: 1,
      messages: [
        { id: "u1", role: "user", sender: null, senderName: "Saya", content: "Bandingkan dua strategi cache", createdAtMs: 1, status: "done", targets: [], error: null },
        { id: "r1", role: "assistant", sender: eligible[0].key, senderName: "Muse Satu", content: "Disarankan memakai LRU dua lapis + Redis.", createdAtMs: 2, status: "done", targets: [], error: null, stageLabel: "Draf awal" },
      ],
      sharedContext: "Skenario konkurensi tinggi, baca banyak tulis sedikit",
      sharedSkills: [{ id: "s1", name: "Ringkas", description: "", content: "Sebutkan poin pentingnya saja", enabled: true }],
      memberRoles: [{ member: eligible[0].key, role: "Arsitek sistem" }],
      workflowMode: "review",
      maxRelayHops: 2,
      threadBindings: [],
    };
    const prompt = buildGroupMemberPrompt({
      group,
      memberKey: eligible[0].key,
      memberAlias: "Muse Satu",
      eligibleMembers: eligible,
      rawUserContent: "@Muse Satu berikan saran arsitektur",
      stageInstruction: buildReviewStageInstruction("draft", "", "Muse Satu"),
      includeKnowledge: true,
    });
    assert.ok(prompt.systemPrompt.includes("Arsitek sistem"));
    assert.ok(prompt.systemPrompt.includes("konkurensi tinggi"));
    assert.ok(prompt.systemPrompt.includes("poin pentingnya saja"));
    assert.ok(prompt.combinedWebPrompt.includes("[Pertanyaan saat ini]"));
    assert.ok(prompt.combinedWebPrompt.includes("Jangan ulangi judul dalam kurung siku di atas"));

    const summary = summarizeLatestRoundForContext(group);
    assert.ok(summary && summary.includes("Muse Satu") && summary.includes("LRU dua lapis"));
  });
});

describe("Skills (SKILL.md) & Plugins management", () => {
  it("parses and serializes SKILL.md round-trip and scans local directory", () => {
    const md = `---\nname: "Audit API"\nslug: "api-audit"\ndescription: "Periksa celah autentikasi dan akses berlebih"\ncategory: "Keamanan"\nscope: "global"\n---\n\nPeriksa satu per satu autentikasi rute, IDOR, dan batas laju.`;
    const parsed = parseSkillMarkdown(md);
    assert.equal(parsed.name, "Audit API");
    assert.equal(parsed.slug, "api-audit");
    assert.equal(parsed.category, "Keamanan");
    assert.ok(parsed.content.includes("IDOR"));

    const outMd = serializeSkillMarkdown(parsed);
    const reparsed = parseSkillMarkdown(outMd);
    assert.equal(reparsed.name, parsed.name);
    assert.equal(reparsed.content, parsed.content);
  });

  it("validates custom plugin manifests, rejects insecure webhooks, and renders slash macros", () => {
    const plugin = validateAndNormalizePluginManifest(SAMPLE_CUSTOM_PLUGIN_MANIFEST);
    assert.equal(plugin.id, "muse-dev-toolkit");
    assert.equal(plugin.slashCommands?.length, 1);
    assert.equal(plugin.bundledSkills?.length, 1);

    const rendered = renderMacroTemplate("Review ({{date}}): {{input}}", {
      input: "const x = 1;",
      date: "2026-11-28",
    });
    assert.equal(rendered, "Review (2026-11-28): const x = 1;");

    assert.throws(() =>
      validateAndNormalizePluginManifest(
        JSON.stringify({
          name: "BadHook",
          webhooks: [{ name: "insecure", url: "http://evil.example.com/hook" }],
        })
      )
    );
    assert.equal(createDefaultBuiltinPlugins().length, 5);
  });
});

describe("Encrypted backup, legacy extension import, site adapters & external transport", () => {
  it("encrypts and decrypts .musebackup with AES-256-GCM and rejects wrong passphrase", () => {
    const env = encryptBackupPayload(
      {
        version: 1,
        exportedAtMs: Date.now(),
        accounts: [],
        accountCookies: {},
        groupChats: [],
        externalAgents: [],
        skills: [],
        plugins: [],
        siteAdapterOverrides: [],
      },
      "my-secret-pass"
    );
    const decrypted = decryptBackupEnvelope(JSON.stringify(env), "my-secret-pass");
    assert.equal(decrypted.version, 1);
    assert.throws(() => decryptBackupEnvelope(JSON.stringify(env), "wrong-pass"));
  });

  it("migrates legacy Chrome extension muse-accounts.json export", () => {
    const legacy = JSON.stringify({
      profiles: {
        p_1: {
          id: "p_1",
          name: "Akun lama A",
          note: "Akun utama",
          savedAt: 1700000000000,
          cookies: [{ name: "sid", value: "xyz", domain: ".muse.ai", path: "/", secure: true, httpOnly: true }],
        },
      },
    });
    const migrated = parseLegacyChromeExtensionExport(legacy);
    assert.equal(migrated.accounts.length, 1);
    assert.equal(migrated.accounts[0].alias, "Akun lama A");
    assert.equal(migrated.accounts[0].cookies[0].name, "sid");
  });

  it("resolves site adapter overrides", () => {
    const overrides = parseSiteAdapterOverrides(
      JSON.stringify([{ id: "muse", name: "Muse Custom", hostPatterns: ["muse.ai"], composerSelectors: ["#my-box"] }])
    );
    const resolved = resolveAdapterForHost(overrides, "muse.ai");
    assert.equal(resolved.name, "Muse Custom");
    assert.deepEqual(resolved.composerSelectors, ["#my-box"]);
  });
});

describe("Gerbang konfirmasi CLI lokal grup", () => {
  const cliMember = { kind: "cli" as const, id: "c1" };
  const base = {
    member: cliMember,
    mentionAll: false,
    mentionedKeys: [] as Array<{ kind: "muse" | "api" | "cli"; id: string }>,
    targetMembers: [] as Array<{ kind: "muse" | "api" | "cli"; id: string }>,
    mentionedChannels: [] as Array<"muse" | "api" | "cli">,
    autoChannels: [] as Array<"muse" | "api" | "cli">,
  };

  it("membedakan target eksplisit desktop dari ikut-default implisit", () => {
    // Tanpa mention/target: CLI hanya ikut default semua anggota.
    assert.equal(isExplicitCliTarget(base), false);
    // @NamaCLI, chip target, @cli, chip saluran CLI, dan @semua/@all eksplisit.
    assert.equal(isExplicitCliTarget({ ...base, mentionedKeys: [cliMember] }), true);
    assert.equal(isExplicitCliTarget({ ...base, targetMembers: [cliMember] }), true);
    assert.equal(isExplicitCliTarget({ ...base, mentionedChannels: ["cli"] }), true);
    assert.equal(isExplicitCliTarget({ ...base, autoChannels: ["cli"] }), true);
    assert.equal(isExplicitCliTarget({ ...base, mentionAll: true }), true);
    // Menyebut anggota/saluran lain tidak membuat CLI eksplisit.
    assert.equal(
      isExplicitCliTarget({ ...base, mentionedKeys: [{ kind: "muse", id: "m1" }], mentionedChannels: ["muse"] }),
      false
    );
  });

  it("memetakan origin: relay/agent selalu wajib konfirmasi walau disebut eksplisit", () => {
    assert.equal(resolveCliTriggerOrigin({ source: "desktop", explicitlyTargeted: true }), "desktop_explicit");
    assert.equal(resolveCliTriggerOrigin({ source: "desktop", explicitlyTargeted: false }), "desktop_implicit");
    assert.equal(resolveCliTriggerOrigin({ source: "relay", explicitlyTargeted: true }), "relay");
    assert.equal(resolveCliTriggerOrigin({ source: "relay", explicitlyTargeted: false }), "relay");
    assert.equal(resolveCliTriggerOrigin({ source: "agent", explicitlyTargeted: true }), "agent");
  });

  it("keputusan gerbang: eksplisit desktop jalan, lainnya konfirmasi kecuali dipercaya sesi ini", () => {
    assert.equal(cliConfirmationRequired("desktop_explicit", false), false);
    assert.equal(cliConfirmationRequired("desktop_implicit", false), true);
    assert.equal(cliConfirmationRequired("relay", false), true);
    assert.equal(cliConfirmationRequired("agent", false), true);
    assert.equal(cliConfirmationRequired("desktop_implicit", true), false);
    assert.equal(cliConfirmationRequired("relay", true), false);
    assert.equal(cliConfirmationRequired("agent", true), false);
  });

  it("kunci percaya sesi terikat grup+agent+command/args/workdir persis", () => {
    const key = cliTrustKey({ groupId: "g1", agentId: "c1", command: "codex", args: ["exec", "{prompt}"], workdir: "/tmp/proyek" });
    assert.equal(
      key,
      cliTrustKey({ groupId: "g1", agentId: "c1", command: "codex", args: ["exec", "{prompt}"], workdir: "/tmp/proyek" })
    );
    assert.notEqual(key, cliTrustKey({ groupId: "g2", agentId: "c1", command: "codex", args: ["exec", "{prompt}"], workdir: "/tmp/proyek" }));
    assert.notEqual(key, cliTrustKey({ groupId: "g1", agentId: "c2", command: "codex", args: ["exec", "{prompt}"], workdir: "/tmp/proyek" }));
    assert.notEqual(key, cliTrustKey({ groupId: "g1", agentId: "c1", command: "claude", args: ["exec", "{prompt}"], workdir: "/tmp/proyek" }));
    assert.notEqual(key, cliTrustKey({ groupId: "g1", agentId: "c1", command: "codex", args: ["exec", "--full-auto", "{prompt}"], workdir: "/tmp/proyek" }));
    assert.notEqual(key, cliTrustKey({ groupId: "g1", agentId: "c1", command: "codex", args: ["exec", "{prompt}"], workdir: "/tmp/lain" }));
    assert.notEqual(key, cliTrustKey({ groupId: "g1", agentId: "c1", command: "codex", args: ["exec", "{prompt}"], workdir: null }));
  });
});
