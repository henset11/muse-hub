import type {
  PluginRecord,
  PluginSlashCommand,
  PluginWebhookAction,
  SkillRecord,
  SkillScope,
} from "./types";

function shortRandHex(len = 6): string {
  return Math.random().toString(16).slice(2, 2 + len).padEnd(len, "0");
}

export function slugifySkillName(name: string): string {
  const cleaned = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned.slice(0, 32) || "skill";
}

export const BUILTIN_SKILL_PRESETS: Array<{
  id: string;
  name: string;
  slug: string;
  description: string;
  category: string;
  scope: SkillScope;
  content: string;
}> = [
  {
    id: "preset-concise-zh",
    name: "Bahasa Indonesia super ringkas",
    slug: "concise",
    description: "Memaksa balasan langsung ke kesimpulan dan poin kunci, tanpa basa-basi atau pembuka.",
    category: "Umum",
    scope: "global",
    content: "Selalu balas dalam Bahasa Indonesia; langsung berikan kesimpulan, dasar utama, dan solusi yang dapat diterapkan, tanpa basa-basi atau pembuka bertele-tele.",
  },
  {
    id: "preset-arch-review",
    name: "Tinjauan arsitektur & risiko",
    slug: "arch-review",
    description: "Memberikan pendapat dari empat sisi: stabilitas, kasus batas, keamanan, dan kinerja.",
    category: "Rekayasa",
    scope: "global",
    content:
      "Saat menganalisis solusi teknis, periksa dulu kasus batas, persaingan konkurensi, keamanan izin, dan pemakaian sumber daya; tunjukkan dengan jelas trade-off, risiko potensial, dan saran perbaikan yang dapat diterapkan.",
  },
  {
    id: "preset-fact-check",
    name: "Pemeriksaan fakta silang",
    slug: "fact-check",
    description: "Meminta menunjukkan dulu celah pada pernyataan atau premis sebelumnya, baru menambah kesimpulan baru.",
    category: "Tinjauan",
    scope: "group_chat",
    content:
      "Jika konteks bersama atau pernyataan anggota sebelumnya mengandung kesalahan fakta, pertentangan logika, celah asumsi, atau kelalaian, tunjukkan dan perbaiki satu per satu dulu, baru berikan penilaian tambahan.",
  },
  {
    id: "preset-deep-research",
    name: "Laporan riset mendalam",
    slug: "research",
    description: "Keluaran terstruktur: latar belakang, tabel perbandingan multidimensi, kesimpulan inti, dan penanda sumber.",
    category: "Riset",
    scope: "global",
    content:
      "Jawablah dalam format laporan riset terstruktur: 1) ringkasan kesimpulan inti (maksimal 3 poin); 2) tabel perbandingan dimensi kunci; 3) risiko dan titik buta; 4) langkah berikutnya yang direkomendasikan.",
  },
  {
    id: "preset-code-refactor",
    name: "Ahli refaktor kode",
    slug: "refactor",
    description: "Fokus pada keterbacaan, modularitas, keamanan tipe, dan prinsip perubahan minimal.",
    category: "Rekayasa",
    scope: "muse_chat",
    content:
      "Saat meninjau atau merefaktor kode, ikuti prinsip perubahan minimal: utamakan menghilangkan bug tersembunyi, celah batas, dan logika berulang, jaga kompatibilitas antarmuka ke belakang, serta sertakan penjelasan perubahan kunci dan saran pengujian.",
  },
];

export function createDefaultBuiltinPlugins(nowMs = Date.now()): PluginRecord[] {
  return [
    {
      id: "builtin-auto-approve",
      name: "Persetujuan otomatis izin alat",
      version: "1.0.0",
      description:
        "Mengenali otomatis popup otorisasi sekali pakai untuk alat/perintah di halaman Muse dan mengklik \"Izinkan\", sambil memblokir ketat tindakan berisiko tinggi seperti menghapus, keluar, membayar, dan mengganti kata sandi.",
      author: "Muse Hub",
      builtin: true,
      enabled: false,
      category: "automation",
      config: {
        preferSingleAllow: true,
        cooldownMs: 4000,
        extraDangerKeywords: "",
      },
      updatedAtMs: nowMs,
    },
    {
      id: "builtin-quick-skill-palette",
      name: "Perintah cepat Skill di halaman (/slash)",
      version: "1.0.0",
      description:
        "Ketik / di kotak dialog Muse untuk memicu pelengkapan otomatis perintah cepat Skill global dan plugin, mengembangkan templat skill sekali klik, dengan injeksi cepat di kanan atas.",
      author: "Muse Hub",
      builtin: true,
      enabled: true,
      category: "prompt",
      config: {
        triggerPrefix: "/",
        showFloatingHint: true,
      },
      slashCommands: [
        {
          command: "summary",
          title: "Ringkasan poin",
          description: "Menyaring isi saat ini menjadi 3-5 kesimpulan inti",
          template: "Saring isi berikut menjadi 3~5 kesimpulan inti dan daftar hal yang perlu dilakukan:\n\n{{input}}",
        },
        {
          command: "translate",
          title: "Terjemahan Indonesia–Inggris",
          description: "Mengenali bahasa otomatis dan memberikan terjemahan yang alami dan lancar",
          template: "Terjemahkan isi berikut secara alami dan lancar (Bahasa Indonesia ke Inggris, bahasa lain ke Bahasa Indonesia), jaga ketepatan istilah:\n\n{{input}}",
        },
      ],
      updatedAtMs: nowMs,
    },
    {
      id: "builtin-conversation-exporter",
      name: "Ekspor percakapan Muse ke Markdown",
      version: "1.0.0",
      description: "Mengambil seluruh riwayat pesan sesi Muse saat ini sekali klik, mengekspornya sebagai file Markdown terstruktur atau menyalinnya ke papan klip.",
      author: "Muse Hub",
      builtin: true,
      enabled: true,
      category: "automation",
      config: {
        includeTimestamp: true,
        includeUrlHeader: true,
      },
      updatedAtMs: nowMs,
    },
    {
      id: "builtin-custom-theme-css",
      name: "Peningkatan tata letak & gaya halaman Muse",
      version: "1.0.0",
      description: "Menyuntikkan CSS kustom dengan aman ke halaman Muse (mis. percakapan layar lebar, tata letak ringkas, menyembunyikan banner berlebih).",
      author: "Muse Hub",
      builtin: true,
      enabled: false,
      category: "ui",
      config: {
        wideChat: true,
        maxWidthPx: 1080,
      },
      customCss:
        "/* Peningkatan baca layar lebar Muse */\nmain [class*='max-w-'] { max-width: 1080px !important; }",
      updatedAtMs: nowMs,
    },
    {
      id: "builtin-quota-keepalive",
      name: "Jaga aktif latar & pemeriksaan kuota otomatis",
      version: "1.0.0",
      description: "Secara berkala memeriksa validitas sesi dan kuota langganan/tambahan akun Muse yang masuk, mendukung isolasi anti-batas untuk proksi yang sama.",
      author: "Muse Hub",
      builtin: true,
      enabled: true,
      category: "automation",
      config: {
        intervalMins: 15,
        isolateSameProxy: true,
      },
      updatedAtMs: nowMs,
    },
  ];
}

export function ensureBuiltinPlugins(existing: PluginRecord[]): PluginRecord[] {
  const defaults = createDefaultBuiltinPlugins();
  const byId = new Map(existing.map((p) => [p.id, p]));
  const result: PluginRecord[] = [];
  for (const def of defaults) {
    const prev = byId.get(def.id);
    if (prev) {
      result.push({
        ...def,
        ...prev,
        builtin: true,
        config: { ...def.config, ...(prev.config || {}) },
      });
      byId.delete(def.id);
    } else {
      result.push(def);
    }
  }
  for (const custom of byId.values()) {
    if (!custom.builtin) {
      result.push(custom);
    }
  }
  return result;
}

/**
 * Parses a standard SKILL.md document with optional YAML frontmatter:
 * ---
 * name: Code Review
 * description: Review PRs carefully
 * slug: code-review
 * category: Rekayasa
 * scope: global
 * ---
 * # Instructions ...
 */
export function parseSkillMarkdown(
  raw: string,
  fallbackName = "Skill tanpa nama",
  sourcePath: string | null = null
): Omit<SkillRecord, "id" | "updatedAtMs"> {
  const text = raw.replace(/^\uFEFF/, "").trim();
  if (!text) {
    throw new Error("Isi SKILL.md kosong");
  }

  let frontmatter: Record<string, string> = {};
  let body = text;

  const fmMatch = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (fmMatch) {
    const yamlBlock = fmMatch[1];
    body = fmMatch[2].trim();
    for (const line of yamlBlock.split(/\r?\n/)) {
      const m = line.match(/^\s*([a-zA-Z0-9_-]+)\s*:\s*(.*)$/);
      if (!m) continue;
      const key = m[1].toLowerCase();
      let val = m[2].trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      frontmatter[key] = val;
    }
  }

  let name = (frontmatter.name || "").trim();
  if (!name) {
    const h1 = body.match(/^#\s+(.+)$/m);
    name = h1 ? h1[1].trim() : fallbackName;
  }
  name = name.slice(0, 48);

  const description = (frontmatter.description || "").trim().slice(0, 160);
  const category = (frontmatter.category || "Kustom").trim().slice(0, 24);
  const rawScope = (frontmatter.scope || "global").trim().toLowerCase();
  const scope: SkillScope =
    rawScope === "muse_chat" || rawScope === "group_chat" ? rawScope : "global";
  const slug = slugifySkillName(frontmatter.slug || name);
  const content = body.slice(0, 6000);
  if (!content) {
    throw new Error(`Skill "${name}" tidak memiliki isi instruksi`);
  }

  return {
    name,
    slug,
    description,
    category,
    content,
    enabled: frontmatter.enabled !== "false",
    scope,
    sourcePath,
    pluginId: null,
  };
}

export function serializeSkillMarkdown(skill: Pick<SkillRecord, "name" | "slug" | "description" | "category" | "scope" | "enabled" | "content">): string {
  const esc = (s: string) => s.replace(/\r?\n/g, " ").replace(/"/g, '\\"');
  return [
    "---",
    `name: "${esc(skill.name)}"`,
    `slug: "${esc(skill.slug)}"`,
    `description: "${esc(skill.description)}"`,
    `category: "${esc(skill.category)}"`,
    `scope: "${skill.scope}"`,
    `enabled: ${skill.enabled ? "true" : "false"}`,
    "---",
    "",
    skill.content.trim(),
    "",
  ].join("\n");
}

export function renderMacroTemplate(
  template: string,
  vars: {
    input?: string;
    selection?: string;
    url?: string;
    account?: string;
    date?: string;
  }
): string {
  const nowDate = vars.date || new Date().toISOString().slice(0, 10);
  return template
    .replace(/\{\{\s*input\s*\}\}/gi, vars.input ?? "")
    .replace(/\{\{\s*selection\s*\}\}/gi, vars.selection ?? "")
    .replace(/\{\{\s*url\s*\}\}/gi, vars.url ?? "")
    .replace(/\{\{\s*account\s*\}\}/gi, vars.account ?? "")
    .replace(/\{\{\s*date\s*\}\}/gi, nowDate);
}

export function validateAndNormalizePluginManifest(rawJson: string): PluginRecord {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson.trim());
  } catch (err) {
    throw new Error(`Sintaks JSON plugin tidak valid: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Manifes plugin harus berupa objek JSON");
  }
  const obj = parsed as Record<string, unknown>;
  const name = typeof obj.name === "string" ? obj.name.trim().slice(0, 48) : "";
  if (!name) throw new Error("Plugin tidak memiliki kolom name yang valid");

  const rawId = typeof obj.id === "string" ? obj.id.trim() : "";
  const id =
    rawId && !rawId.startsWith("builtin-")
      ? rawId.replace(/[^a-zA-Z0-9._-]/g, "-").slice(0, 48)
      : `plugin-${slugifySkillName(name)}-${shortRandHex(6)}`;

  const version = typeof obj.version === "string" && obj.version.trim() ? obj.version.trim().slice(0, 24) : "1.0.0";
  const description = typeof obj.description === "string" ? obj.description.trim().slice(0, 240) : "";
  const author = typeof obj.author === "string" && obj.author.trim() ? obj.author.trim().slice(0, 48) : "Kustom";

  const rawCat = typeof obj.category === "string" ? obj.category.trim().toLowerCase() : "bundle";
  const category: PluginRecord["category"] =
    rawCat === "automation" || rawCat === "ui" || rawCat === "prompt" || rawCat === "connector"
      ? rawCat
      : "bundle";

  const customCss =
    typeof obj.customCss === "string" && obj.customCss.trim()
      ? obj.customCss.slice(0, 20_000)
      : undefined;

  const slashCommands: PluginSlashCommand[] = [];
  if (Array.isArray(obj.slashCommands)) {
    for (const item of obj.slashCommands) {
      if (!item || typeof item !== "object") continue;
      const sc = item as Record<string, unknown>;
      const command = String(sc.command ?? "")
        .trim()
        .replace(/^\/+/, "")
        .replace(/\s+/g, "-")
        .slice(0, 32);
      const template = String(sc.template ?? "").trim().slice(0, 4000);
      if (!command || !template) continue;
      slashCommands.push({
        command,
        title: String(sc.title ?? command).trim().slice(0, 48),
        description: String(sc.description ?? "").trim().slice(0, 120),
        template,
      });
    }
  }

  const webhooks: PluginWebhookAction[] = [];
  if (Array.isArray(obj.webhooks)) {
    for (const item of obj.webhooks) {
      if (!item || typeof item !== "object") continue;
      const wh = item as Record<string, unknown>;
      const wName = String(wh.name ?? "").trim().slice(0, 48);
      const wUrl = String(wh.url ?? "").trim();
      if (!wName || !wUrl) continue;
      let parsedUrl: URL;
      try {
        parsedUrl = new URL(wUrl);
      } catch {
        throw new Error(`Format URL webhook "${wName}" tidak valid`);
      }
      const isLocalHttp =
        parsedUrl.protocol === "http:" &&
        ["localhost", "127.0.0.1", "::1", "[::1]"].includes(parsedUrl.hostname.toLowerCase());
      if (parsedUrl.protocol !== "https:" && !isLocalHttp) {
        throw new Error(`Webhook "${wName}" hanya mengizinkan https:// atau http://localhost lokal`);
      }
      const method = String(wh.method ?? "POST").toUpperCase() === "GET" ? "GET" : "POST";
      const insertRaw = String(wh.insertMode ?? "append_composer");
      const insertMode: PluginWebhookAction["insertMode"] =
        insertRaw === "copy" || insertRaw === "notify" ? insertRaw : "append_composer";
      const headers: Record<string, string> = {};
      if (wh.headers && typeof wh.headers === "object" && !Array.isArray(wh.headers)) {
        for (const [k, v] of Object.entries(wh.headers as Record<string, unknown>)) {
          if (k.trim() && typeof v === "string") headers[k.trim()] = v;
        }
      }
      webhooks.push({
        id:
          typeof wh.id === "string" && wh.id.trim()
            ? wh.id.trim().slice(0, 48)
            : `wh-${shortRandHex(8)}`,
        name: wName,
        description: String(wh.description ?? "").trim().slice(0, 120),
        url: parsedUrl.toString(),
        method,
        headers,
        bodyTemplate:
          typeof wh.bodyTemplate === "string"
            ? wh.bodyTemplate.slice(0, 4000)
            : '{"input": "{{input}}", "account": "{{account}}"}',
        insertMode,
      });
    }
  }

  const bundledSkills: PluginRecord["bundledSkills"] = [];
  if (Array.isArray(obj.bundledSkills)) {
    for (const item of obj.bundledSkills) {
      if (!item || typeof item !== "object") continue;
      const sk = item as Record<string, unknown>;
      const sName = String(sk.name ?? "").trim().slice(0, 48);
      const sContent = String(sk.content ?? "").trim().slice(0, 6000);
      if (!sName || !sContent) continue;
      bundledSkills.push({
        name: sName,
        slug: typeof sk.slug === "string" && sk.slug.trim() ? slugifySkillName(sk.slug) : slugifySkillName(sName),
        description: String(sk.description ?? "").trim().slice(0, 160),
        category: typeof sk.category === "string" && sk.category.trim() ? sk.category.trim().slice(0, 24) : name,
        content: sContent,
      });
    }
  }

  if (!customCss && slashCommands.length === 0 && webhooks.length === 0 && bundledSkills.length === 0) {
    throw new Error("Plugin kustom harus berisi setidaknya salah satu dari customCss, slashCommands, webhooks, atau bundledSkills");
  }

  return {
    id,
    name,
    version,
    description,
    author,
    builtin: false,
    enabled: obj.enabled !== false,
    category,
    config:
      obj.config && typeof obj.config === "object" && !Array.isArray(obj.config)
        ? (obj.config as Record<string, unknown>)
        : {},
    customCss,
    slashCommands: slashCommands.length > 0 ? slashCommands : undefined,
    webhooks: webhooks.length > 0 ? webhooks : undefined,
    bundledSkills: bundledSkills.length > 0 ? bundledSkills : undefined,
    updatedAtMs: Date.now(),
  };
}

export const SAMPLE_CUSTOM_PLUGIN_MANIFEST = JSON.stringify(
  {
    id: "muse-dev-toolkit",
    name: "Paket produktivitas pengembang Muse",
    version: "1.0.0",
    author: "Community",
    category: "bundle",
    description: "Berisi perintah cepat tinjauan kode, CSS baca ringkas, dan paket skill tinjauan PR.",
    customCss: "/* Tinggi baris percakapan lebih ringkas */\nmain p { line-height: 1.62; }",
    slashCommands: [
      {
        command: "pr-review",
        title: "Tinjauan perubahan PR",
        description: "Keluarkan pendapat code review berdasarkan tingkat keparahan",
        template:
          "Tinjau perubahan kode berikut, keluarkan berdasarkan kategori [Masalah pemblokir / Risiko potensial / Saran gaya], dan berikan kode perbaikannya:\n\n{{input}}",
      },
    ],
    bundledSkills: [
      {
        name: "Pola pikir pemeriksaan tipe ketat",
        slug: "strict-types",
        description: "Saat menjawab pertanyaan pemrograman, periksa secara eksplisit nilai kosong, jalur kesalahan, dan tipe batas.",
        category: "Rekayasa",
        content: "Saat menulis atau menganalisis kode, periksa secara eksplisit null/undefined, pengecualian asinkron, dan persaingan konkurensi; jangan lewatkan penanganan kesalahan.",
      },
    ],
  },
  null,
  2
);
