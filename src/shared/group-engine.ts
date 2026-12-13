import { AUTO_ROUTE_COOLDOWN_MS, evaluateAccountQuota } from "./quota";
import type {
  CliTriggerOrigin,
  ExternalAgentRecord,
  GroupChatRecord,
  GroupSharedSkill,
  MemberKey,
  MemberKind,
  MuseAccountRecord,
} from "./types";

export function memberKeyId(key: MemberKey): string {
  return `${key.kind}:${key.id}`;
}

export function memberKeysEqual(a: MemberKey, b: MemberKey): boolean {
  return a.kind === b.kind && a.id === b.id;
}

export interface EligibleMember {
  key: MemberKey;
  alias: string;
}

function startsWithIgnoreCase(haystack: string, needle: string): number | null {
  if (!needle) return null;
  if (haystack.slice(0, needle.length).toLowerCase() === needle.toLowerCase()) {
    return needle.length;
  }
  return null;
}

function isAsciiAlnum(ch: string | undefined): boolean {
  return Boolean(ch && /^[a-z0-9]$/i.test(ch));
}

/**
 * Parses @all / @semua / @全体 (legacy) / @member mentions from message text.
 */
export function parseAtMentions(
  content: string,
  eligibleMembers: EligibleMember[]
): { mentionAll: boolean; mentionedKeys: MemberKey[]; mentionedChannels: MemberKind[] } {
  const sorted = [...eligibleMembers].sort((a, b) => b.alias.length - a.alias.length);
  const mentionedKeys: MemberKey[] = [];
  const mentionedChannels: MemberKind[] = [];
  let mentionAll = false;

  const channelAliases: Array<[string, MemberKind]> = [
    ["muse", "muse"],
    ["api", "api"],
    ["cli", "cli"],
  ];

  let idx = 0;
  while (idx < content.length) {
    const ch = content[idx];
    if (ch !== "@" && ch !== "＠") {
      idx += 1;
      continue;
    }
    const prev = idx > 0 ? content[idx - 1] : undefined;
    if (isAsciiAlnum(prev)) {
      idx += 1;
      continue;
    }
    const after = content.slice(idx + 1);
    const afterLower = after.toLowerCase();
    if (
      after.startsWith("全体成员") ||
      after.startsWith("全体") ||
      after.startsWith("所有人") ||
      (afterLower.startsWith("semua anggota") && !isAsciiAlnum(after[13])) ||
      (afterLower.startsWith("semuanya") && !isAsciiAlnum(after[8])) ||
      (afterLower.startsWith("semua") && !isAsciiAlnum(after[5])) ||
      (startsWithIgnoreCase(after, "all") !== null && !isAsciiAlnum(after[3]))
    ) {
      mentionAll = true;
      idx += 1;
      continue;
    }

    let matchedMember = false;
    for (const item of sorted) {
      const mLen = startsWithIgnoreCase(after, item.alias);
      if (mLen !== null) {
        const lastChar = item.alias[item.alias.length - 1];
        const nextChar = after[mLen];
        if (isAsciiAlnum(lastChar) && isAsciiAlnum(nextChar)) continue;
        if (!mentionedKeys.some((k) => memberKeysEqual(k, item.key))) {
          mentionedKeys.push(item.key);
        }
        idx += 1 + mLen;
        matchedMember = true;
        break;
      }
    }
    if (matchedMember) continue;

    let matchedChannel = false;
    for (const [label, kind] of channelAliases) {
      const mLen = startsWithIgnoreCase(after, label);
      if (mLen !== null && !isAsciiAlnum(after[mLen])) {
        if (!mentionedChannels.includes(kind)) {
          mentionedChannels.push(kind);
        }
        idx += 1 + mLen;
        matchedChannel = true;
        break;
      }
    }
    if (!matchedChannel) idx += 1;
  }

  return { mentionAll, mentionedKeys, mentionedChannels };
}

export function stripRoutingMentions(
  content: string,
  eligibleMembers: EligibleMember[]
): string {
  const aliases = [...eligibleMembers.map((m) => m.alias), "semua anggota", "semuanya", "semua", "全体成员", "全体", "所有人", "all", "muse", "api", "cli"].sort(
    (a, b) => b.length - a.length
  );

  let out = "";
  let i = 0;
  while (i < content.length) {
    const ch = content[i];
    if ((ch === "@" || ch === "＠") && !(i > 0 && isAsciiAlnum(content[i - 1]))) {
      const after = content.slice(i + 1);
      let matchLen: number | null = null;
      for (const alias of aliases) {
        const len = startsWithIgnoreCase(after, alias);
        if (len !== null) {
          const lastChar = alias[alias.length - 1];
          const nextChar = after[len];
          if (isAsciiAlnum(lastChar) && isAsciiAlnum(nextChar)) continue;
          matchLen = len;
          break;
        }
      }
      if (matchLen !== null) {
        i += 1 + matchLen;
        while (i < content.length && /[ \t、]/.test(content[i])) i += 1;
        continue;
      }
    }
    out += ch;
    i += 1;
  }

  const cleaned = out.replace(/^[\s，,、：:]+/, "").trim();
  return cleaned || content.trim();
}

export interface AutoRouteContext {
  accounts: MuseAccountRecord[];
  externalAgents: ExternalAgentRecord[];
  group: GroupChatRecord;
  busyMemberIds: Set<string>;
  cooldownUntilMs: Map<string, number>;
  lastAssignedMs: Map<string, number>;
  stickyChannelAccount: Map<string, MemberKey>;
  nowMs?: number;
}

/**
 * Selects the best available account for a channel (e.g. "muse") by remaining quota,
 * skipping depleted/needs_auth/cooling-down/busy accounts when healthier options exist.
 */
export function selectAutoChannelAccount(
  ctx: AutoRouteContext,
  channel: MemberKind,
  eligibleMembers: EligibleMember[],
  excluded: MemberKey[]
): EligibleMember {
  const now = ctx.nowMs ?? Date.now();
  const channelLabel = channel === "muse" ? "Muse" : channel === "api" ? "OpenAI API" : "CLI lokal";
  const candidatesRaw = eligibleMembers.filter(
    (m) => m.key.kind === channel && !excluded.some((ex) => memberKeysEqual(ex, m.key))
  );

  if (candidatesRaw.length === 0) {
    throw new Error(`Belum ada anggota yang tersedia di saluran "${channelLabel}"`);
  }

  const usable: Array<{
    member: EligibleMember;
    inCooldown: boolean;
    isBusy: boolean;
    tier: number;
    effectiveUsedPercent: number;
    stickyOk: boolean;
    lastAssigned: number;
  }> = [];

  for (const m of candidatesRaw) {
    const latestMsg = [...ctx.group.messages]
      .reverse()
      .find((msg) => msg.role === "assistant" && msg.sender && memberKeysEqual(msg.sender, m.key));
    if (latestMsg?.status === "needs_auth") continue;

    let evalQuota = { depleted: false, stickyOk: true, tier: 3, effectiveUsedPercent: 50 };
    if (m.key.kind === "muse") {
      const acc = ctx.accounts.find((a) => a.id === m.key.id);
      if (!acc || acc.authState === "logged_out") continue;
      evalQuota = evaluateAccountQuota(acc);
    }
    if (evalQuota.depleted) continue;

    const keyStr = memberKeyId(m.key);
    const isBusy =
      ctx.busyMemberIds.has(keyStr) ||
      ctx.group.messages.some(
        (msg) =>
          msg.sender &&
          memberKeysEqual(msg.sender, m.key) &&
          (msg.status === "queued" || msg.status === "sending" || msg.status === "streaming")
      );
    const inCooldown = (ctx.cooldownUntilMs.get(keyStr) ?? 0) > now;
    const lastAssigned = ctx.lastAssignedMs.get(keyStr) ?? 0;

    usable.push({
      member: m,
      inCooldown,
      isBusy,
      tier: evalQuota.tier,
      effectiveUsedPercent: evalQuota.effectiveUsedPercent,
      stickyOk: evalQuota.stickyOk,
      lastAssigned,
    });
  }

  if (usable.length === 0) {
    throw new Error(`Semua akun di saluran "${channelLabel}" kuotanya habis atau menunggu otorisasi`);
  }

  const stickyKey = ctx.stickyChannelAccount.get(`${ctx.group.id}:${channel}`);
  if (stickyKey) {
    const sticky = usable.find((c) => memberKeysEqual(c.member.key, stickyKey));
    if (sticky && !sticky.isBusy && !sticky.inCooldown && sticky.stickyOk) {
      return sticky.member;
    }
  }

  usable.sort((a, b) => {
    if (a.inCooldown !== b.inCooldown) return a.inCooldown ? 1 : -1;
    if (a.isBusy !== b.isBusy) return a.isBusy ? 1 : -1;
    if (a.tier !== b.tier) return a.tier - b.tier;
    if (a.effectiveUsedPercent !== b.effectiveUsedPercent) {
      return a.effectiveUsedPercent - b.effectiveUsedPercent;
    }
    return a.lastAssigned - b.lastAssigned;
  });

  return usable[0].member;
}

export function buildGroupMemberPrompt(params: {
  group: GroupChatRecord;
  memberKey: MemberKey;
  memberAlias: string;
  eligibleMembers: EligibleMember[];
  rawUserContent: string;
  stageInstruction?: string | null;
  includeKnowledge: boolean;
  hopDepth?: number;
  extraSkills?: GroupSharedSkill[];
}): { systemPrompt: string; userPrompt: string; combinedWebPrompt: string } {
  const {
    group,
    memberKey,
    memberAlias,
    eligibleMembers,
    rawUserContent,
    stageInstruction,
    includeKnowledge,
    hopDepth = 0,
    extraSkills = [],
  } = params;

  const cleanQuestion = stripRoutingMentions(rawUserContent, eligibleMembers);
  const myRole = group.memberRoles.find((r) => memberKeysEqual(r.member, memberKey))?.role.trim() || "";
  const allSkills = [...group.sharedSkills, ...extraSkills].filter((s) => s.enabled && s.content.trim());

  const sysSections: string[] = [];
  if (includeKnowledge) {
    if (myRole) {
      sysSections.push(`Peran Anda dalam grup: ${myRole} (jawablah terutama dari sudut pandang tersebut).`);
    }
    if (group.sharedContext.trim()) {
      sysSections.push(`[Konteks bersama]\n${group.sharedContext.trim().slice(0, 3200)}`);
    }
    if (allSkills.length > 0) {
      const lines = allSkills.map((sk) => `- "${sk.name.trim()}": ${sk.content.trim()}`);
      sysSections.push(`[Skill aktif]\n${lines.join("\n").slice(0, 4200)}`);
    }
  }

  if (group.workflowMode === "a2a_relay") {
    const peers = eligibleMembers
      .filter((m) => !memberKeysEqual(m.key, memberKey))
      .map((m) => `@${m.alias}`);
    if (peers.length > 0 && hopDepth < group.maxRelayHops) {
      sysSections.push(
        `[Aturan estafet A2A] Anda adalah "${memberAlias}". Jika anggota lain perlu melanjutkan, melengkapi, atau memverifikasi, sebut mereka di akhir balasan dengan ${peers.join(" / ")} untuk meneruskan estafet (sisa ${group.maxRelayHops - hopDepth} lompatan estafet); jika kesimpulan sudah lengkap, tidak perlu menyebut siapa pun.`
      );
    }
  }

  const stageClean = (stageInstruction || "").trim();
  if (stageClean) {
    sysSections.push(`[Persyaratan tahap]\n${stageClean}`);
  }

  const systemPrompt = sysSections.join("\n\n");
  const userPrompt = cleanQuestion;

  if (!systemPrompt) {
    return { systemPrompt: "", userPrompt, combinedWebPrompt: userPrompt };
  }

  const combinedWebPrompt = [
    systemPrompt,
    `[Pertanyaan saat ini]\n${userPrompt}`,
    "(Silakan jawab langsung \"Pertanyaan saat ini\". Jangan ulangi judul dalam kurung siku di atas)",
  ].join("\n\n");

  return { systemPrompt, userPrompt, combinedWebPrompt };
}

export function buildReviewStageInstruction(
  stage: "draft" | "critique" | "synthesis",
  draftText: string,
  draftAuthor: string,
  critiques: Array<{ author: string; content: string }> = []
): string {
  if (stage === "draft") {
    return "Anda bertugas pada tahap \"Draf awal\": berikan dulu draf solusi atau jawaban inti versi pertama yang strukturnya jelas dan dapat diterapkan, agar anggota berikutnya dapat meninjaunya secara silang.";
  }
  if (stage === "critique") {
    return [
      `Anda bertugas pada tahap "Tinjauan silang". Berikut draf awal yang diajukan "${draftAuthor}":`,
      "---",
      draftText.slice(0, 3500),
      "---",
      "Fokuslah menunjukkan kekurangan, risiko batas, celah asumsi, atau hal yang dapat dioptimalkan dari draf tersebut, lalu berikan saran perbaikan yang konkret.",
    ].join("\n");
  }
  const critiqueSummary = critiques
    .map((c) => `[Pendapat tinjauan ${c.author}]\n${c.content.slice(0, 1800)}`)
    .join("\n\n");
  return [
    `Anda bertugas pada tahap "Kesimpulan akhir". Berikut draf awal dari "${draftAuthor}" beserta pendapat tinjauannya:`,
    "--- Draf awal ---",
    draftText.slice(0, 2500),
    "--- Pendapat tinjauan ---",
    critiqueSummary.slice(0, 4000),
    "---",
    "Serap saran yang masuk akal, perbaiki masalah yang ditemukan, lalu keluarkan kesimpulan akhir.",
  ].join("\n");
}

export function summarizeLatestRoundForContext(group: GroupChatRecord): string | null {
  let lastUserIdx = -1;
  for (let i = group.messages.length - 1; i >= 0; i -= 1) {
    if (group.messages[i].role === "user") {
      lastUserIdx = i;
      break;
    }
  }
  if (lastUserIdx < 0) return null;
  const userMsg = group.messages[lastUserIdx];
  const replies = group.messages
    .slice(lastUserIdx + 1)
    .filter((m) => m.role === "assistant" && m.status === "done" && m.content.trim());
  if (replies.length === 0) return null;

  const topic = userMsg.content.replace(/\s+/g, " ").trim().slice(0, 42);
  const lines = [`[Ringkasan kesimpulan putaran ini · ${topic}]`];
  for (const rep of replies) {
    const snippet = rep.content.replace(/\s+/g, " ").trim().slice(0, 320);
    const stageTag = rep.stageLabel ? `(${rep.stageLabel})` : "";
    lines.push(`- ${rep.senderName}${stageTag}: ${snippet}`);
  }
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Gerbang konfirmasi CLI lokal (cerminan logika native Windows/macOS).
//
// CLI lokal (Claude Code/Codex/dll) menjalankan perintah di komputer pengguna,
// jadi pemicunya dibedakan:
// - desktop_explicit: pengguna desktop menyebut @NamaCLI / @cli / @semua
//   (@all), memilih chip target CLI / chip saluran CLI, atau menekan retry
//   di desktop. Jalan langsung tanpa konfirmasi ganda.
//   Keputusan: @semua/@all dari desktop dianggap eksplisit karena diketik
//   sengaja untuk memanggil semua anggota termasuk CLI.
// - desktop_implicit: pesan desktop tanpa mention/target, CLI ikut hanya
//   karena default "semua anggota". Wajib konfirmasi.
// - relay: pesan dari HP lewat relay (termasuk bila menyebut @cli/@semua).
//   Wajib konfirmasi di desktop.
// - agent: dipicu agent/tahap lanjutan (review tahap kritik/sintesis,
//   estafet A2A, pengganti failover). Wajib konfirmasi di desktop.
// "Percaya grup ini untuk sesi berjalan" melewati gerbang berikutnya hanya
// untuk kunci grup+agent+command/args/workdir yang sama, in-memory native
// saja (hilang saat aplikasi ditutup). Timeout konfirmasi = tolak.

export type { CliTriggerOrigin };

export function resolveCliTriggerOrigin(params: {
  source: "desktop" | "relay" | "agent";
  explicitlyTargeted: boolean;
}): CliTriggerOrigin {
  if (params.source === "relay") return "relay";
  if (params.source === "agent") return "agent";
  return params.explicitlyTargeted ? "desktop_explicit" : "desktop_implicit";
}

/** Apakah anggota ini dituju secara eksplisit oleh pengguna desktop? */
export function isExplicitCliTarget(params: {
  member: MemberKey;
  mentionAll: boolean;
  mentionedKeys: MemberKey[];
  targetMembers: MemberKey[];
  mentionedChannels: MemberKind[];
  autoChannels: MemberKind[];
}): boolean {
  if (params.mentionAll) return true;
  if (params.mentionedKeys.some((k) => memberKeysEqual(k, params.member))) return true;
  if (params.targetMembers.some((k) => memberKeysEqual(k, params.member))) return true;
  if (params.member.kind === "cli") {
    if (params.mentionedChannels.includes("cli")) return true;
    if (params.autoChannels.includes("cli")) return true;
  }
  return false;
}

export function cliConfirmationRequired(
  origin: CliTriggerOrigin,
  trustedForSession: boolean
): boolean {
  if (origin === "desktop_explicit") return false;
  if (trustedForSession) return false;
  return true;
}

/**
 * Kunci kepercayaan sesi: grup + agent + command/args/workdir persis.
 * Mengubah perintah, args, atau folder kerja agent membatalkan kepercayaan.
 */
export function cliTrustKey(params: {
  groupId: string;
  agentId: string;
  command: string;
  args: string[];
  workdir: string | null | undefined;
}): string {
  return JSON.stringify([
    params.groupId,
    params.agentId,
    params.command,
    params.args,
    params.workdir ?? "",
  ]);
}

export { AUTO_ROUTE_COOLDOWN_MS };
