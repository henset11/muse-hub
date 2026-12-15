/**
 * Logika murni paket prioritas 1: urutan akun mengikuti aktivitas,
 * hitungan belum-dibaca, dan keputusan peringatan kuota sekali per siklus.
 * Dipakai renderer; padanan native (Rust/Swift) mengikuti aturan yang sama.
 */

export type AccountSortMode = "manual" | "activity";

export interface SortableAccount {
  id: string;
  pinned?: boolean;
  lastActivityAtMs?: number | null;
  unreadCount?: number;
}

/**
 * Urutkan akun untuk daftar sidebar.
 * - Pin selalu di atas, apa pun modenya.
 * - Mode "manual": urutan asli (indeks snapshot) dipertahankan.
 * - Mode "activity": aktivitas terbaru dulu; akun tanpa catatan aktivitas
 *   jatuh ke urutan asli di belakang yang punya catatan.
 * Urutan asli selalu jadi penentu seri agar hasil stabil.
 */
export function sortAccountsForList<T extends SortableAccount>(
  accounts: readonly T[],
  mode: AccountSortMode,
): T[] {
  return accounts
    .map((acc, idx) => ({ acc, idx }))
    .sort((a, b) => {
      const pinDiff = Number(Boolean(b.acc.pinned)) - Number(Boolean(a.acc.pinned));
      if (pinDiff !== 0) return pinDiff;
      if (mode === "activity") {
        const ta = a.acc.lastActivityAtMs ?? null;
        const tb = b.acc.lastActivityAtMs ?? null;
        if (ta !== null && tb !== null && ta !== tb) return tb - ta;
        if (ta !== null && tb === null) return -1;
        if (ta === null && tb !== null) return 1;
      }
      return a.idx - b.idx;
    })
    .map((entry) => entry.acc);
}

export type BotStatus = "idle" | "working" | "needs_auth";

/** Transisi yang berarti "balasan selesai" (sama dengan pemicu notifikasi macOS). */
export function isReplyFinishedTransition(prev: string | null | undefined, next: string): boolean {
  return prev === "working" && next === "idle";
}

/** Transisi yang berarti "menunggu persetujuan/pengguna". */
export function isNeedsAuthTransition(prev: string | null | undefined, next: string): boolean {
  return prev !== "needs_auth" && next === "needs_auth";
}

/**
 * Hitungan belum-dibaca berikutnya setelah transisi status bot.
 * Bertambah hanya bila balasan selesai di akun yang tidak sedang dilihat;
 * membuka akun meresetnya (ditangani pemanggil lewat `viewing`).
 */
export function nextUnreadCount(
  current: number,
  prev: string | null | undefined,
  next: string,
  viewing: boolean,
): number {
  const base = Number.isFinite(current) && current > 0 ? Math.floor(current) : 0;
  if (viewing) return 0;
  if (isReplyFinishedTransition(prev, next)) return Math.min(base + 1, 99);
  return base;
}

export interface QuotaWarningState {
  /** Kunci siklus saat peringatan terakhir dicatat (mis. resetAtMs sebagai string). */
  cycleKey: string | null;
  /** Ambang tertinggi yang sudah diperingatkan pada siklus itu: 0, 80, atau 90. */
  warnedLevel: number;
}

export interface QuotaWarningDecision {
  /** Ambang yang harus diperingatkan sekarang, atau null bila tidak ada. */
  warnLevel: 80 | 90 | null;
  /** Keadaan penanda baru yang harus disimpan. */
  nextState: QuotaWarningState;
}

/**
 * Keputusan peringatan kuota mingguan: peringatkan saat pemakaian mencapai
 * >=80% dan >=90%, masing-masing sekali per siklus. Siklus berganti (kunci
 * berbeda) atau pemakaian turun jauh (<50%, tanda reset) mengosongkan penanda.
 * Melompat langsung melewati 90% hanya memicu peringatan 90% (bukan dua-duanya).
 */
export function quotaWarningDecision(
  usedPercent: number | null | undefined,
  cycleKey: string | null,
  state: QuotaWarningState,
): QuotaWarningDecision {
  const key = cycleKey && cycleKey.trim() ? cycleKey : null;
  let warned = state.warnedLevel === 80 || state.warnedLevel === 90 ? state.warnedLevel : 0;
  if (state.cycleKey !== key) warned = 0;

  if (usedPercent === null || usedPercent === undefined || !Number.isFinite(usedPercent)) {
    return { warnLevel: null, nextState: { cycleKey: key, warnedLevel: warned } };
  }
  const pct = Math.max(0, Math.min(100, usedPercent));
  if (pct < 50) {
    return { warnLevel: null, nextState: { cycleKey: key, warnedLevel: 0 } };
  }
  if (pct >= 90 && warned < 90) {
    return { warnLevel: 90, nextState: { cycleKey: key, warnedLevel: 90 } };
  }
  if (pct >= 80 && warned < 80) {
    return { warnLevel: 80, nextState: { cycleKey: key, warnedLevel: 80 } };
  }
  return { warnLevel: null, nextState: { cycleKey: key, warnedLevel: warned } };
}

/** Kunci siklus kuota dari detail kuota: waktu reset terstruktur didahulukan. */
export function quotaCycleKey(detail: {
  resetAtMs?: number | null;
  planSubtext?: string | null;
} | null | undefined): string | null {
  if (!detail) return null;
  if (typeof detail.resetAtMs === "number" && Number.isFinite(detail.resetAtMs) && detail.resetAtMs > 0) {
    return `reset:${Math.floor(detail.resetAtMs)}`;
  }
  const sub = (detail.planSubtext || "").trim();
  return sub ? `sub:${sub}` : null;
}

/** Normalisasi threadBindings dari snapshot (Windows: peta, macOS: daftar). */
export function boundMemberKeys(
  bindings:
    | Record<string, string>
    | Array<{ member: { kind: string; id: string }; threadUrl: string }>
    | null
    | undefined,
): Set<string> {
  const out = new Set<string>();
  if (!bindings) return out;
  if (Array.isArray(bindings)) {
    for (const b of bindings) {
      if (b && b.member && typeof b.threadUrl === "string" && b.threadUrl) {
        out.add(`${b.member.kind}:${b.member.id}`);
      }
    }
  } else {
    for (const [key, url] of Object.entries(bindings)) {
      if (typeof url === "string" && url) out.add(key);
    }
  }
  return out;
}
