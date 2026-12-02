// 設定の既定値・形式チェック・スキーマ移行・3層マージ (DESIGN.md 10章)
// 優先順位: コンポのコメントタグ ＞ プロジェクト設定 ＞ 共通設定 (＞ 既定値)
import { z } from "zod";
import { stripVersionSuffix } from "./tokens";
import type { Preset, RbmConfig, RbmTag } from "./types";

export const CURRENT_SCHEMA_VERSION = 1;

export const DEFAULT_VERSION_STRIP_PATTERNS = ["_v\\d+$", "-v\\d+$", "_\\d+$"];

export const DEFAULT_CONFIG: RbmConfig = {
  schemaVersion: 1,
  output: {
    root: "{aepDir}\\Render",
    mirrorHierarchy: true,
    hierarchyDepth: 0,
    ignoreFolders: [],
    stripNumberPrefix: false,
    compSubfolder: "auto",
    createFolders: "onApply",
  },
  version: {
    mode: "comment",
    format: "v{num:2}",
    start: 0,
    bumpOn: "renderDone",
    resetOnDuplicate: false,
  },
  naming: {
    fileName: "{comp}_{version}",
    subfolder: "",
    dateFormat: "YYYYMMDD",
    timeFormat: "HHmm",
    fpsFormat: "decimal",
    spaces: "keep",
    codecAliases: {},
    resolutionAliases: {},
    customTokens: [],
    sequenceSuffix: "_[####]",
    projectStripVersion: true,
    versionStripPatterns: DEFAULT_VERSION_STRIP_PATTERNS,
    userName: "",
  },
  conflict: "ask",
  autoApply: true,
  watchMode: "manual",
  pollIntervalMs: 1500,
  defaultPreset: "master",
  presets: [
    {
      id: "master",
      name: "Master",
      renderSettingsTemplate: "",
      renderSettingsOverrides: {},
      outputModules: [{ label: "master", template: "", fileName: "" }],
    },
  ],
  perfLog: false,
  language: "ja",
};

// ---------- スキーマ ----------

const customTokenSchema = z.discriminatedUnion("type", [
  z.object({ name: z.string().min(1), type: z.literal("fixed"), value: z.string() }),
  z.object({
    name: z.string().min(1),
    type: z.literal("map"),
    source: z.string(),
    map: z.record(z.string()),
    fallback: z.string().optional(),
  }),
  z.object({
    name: z.string().min(1),
    type: z.literal("regex"),
    source: z.string(),
    pattern: z.string(),
    group: z.union([z.number().int().min(0), z.string()]).optional(),
  }),
  z.object({ name: z.string().min(1), type: z.literal("template"), value: z.string() }),
]);

const presetSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  renderSettingsTemplate: z.string().default(""),
  renderSettingsOverrides: z.record(z.union([z.string(), z.number(), z.boolean()])).default({}),
  outputModules: z
    .array(z.object({ label: z.string(), template: z.string(), fileName: z.string().default("") }))
    .min(1),
});

export const configSchema = z.object({
  schemaVersion: z.literal(1),
  output: z.object({
    root: z.string().min(1),
    mirrorHierarchy: z.boolean(),
    hierarchyDepth: z.number().int().min(0),
    ignoreFolders: z.array(z.string()),
    stripNumberPrefix: z.boolean(),
    compSubfolder: z.enum(["always", "never", "auto"]),
    createFolders: z.enum(["onApply", "beforeRender"]),
  }),
  version: z.object({
    mode: z.enum(["comment", "folderScan", "projectFile"]),
    format: z.string().min(1),
    start: z.number().int().min(0),
    bumpOn: z.enum(["renderDone", "apply"]),
    resetOnDuplicate: z.boolean(),
  }),
  naming: z.object({
    fileName: z.string().min(1),
    subfolder: z.string(),
    dateFormat: z.string(),
    timeFormat: z.string(),
    fpsFormat: z.enum(["decimal", "int", "p", "nodot"]),
    spaces: z.enum(["keep", "underscore", "remove"]),
    codecAliases: z.record(z.string()),
    resolutionAliases: z.record(z.string()),
    customTokens: z.array(customTokenSchema),
    sequenceSuffix: z.string(),
    projectStripVersion: z.boolean(),
    versionStripPatterns: z.array(z.string()),
    userName: z.string(),
  }),
  conflict: z.enum(["ask", "warn", "bump", "overwrite"]),
  autoApply: z.boolean(),
  watchMode: z.enum(["manual", "poll"]),
  pollIntervalMs: z.number().int().min(500).max(60000),
  defaultPreset: z.string(),
  presets: z.array(presetSchema).min(1),
  perfLog: z.boolean(),
  language: z.enum(["ja", "en"]),
});

/** 一部だけを持つ設定の層 (共通設定・プロジェクト設定のファイル) */
export type ConfigLayer = {
  [K in keyof RbmConfig]?: RbmConfig[K] extends unknown[]
    ? RbmConfig[K]
    : RbmConfig[K] extends object
      ? Partial<RbmConfig[K]>
      : RbmConfig[K];
};

const layerSchema = configSchema
  .extend({ schemaVersion: z.number().int() })
  .deepPartial()
  .passthrough();

// ---------- 移行と読み込み ----------

type Migration = (raw: Record<string, unknown>) => Record<string, unknown>;

/** schemaVersion n → n+1 の移行関数。将来の形式変更時にここへ追加する */
const MIGRATIONS: Record<number, Migration> = {
  // v0 (schemaVersion なし): 初期の試作形式。トップレベルの fileName / root を新しい位置へ移す
  0: (raw) => {
    const out: Record<string, unknown> = { ...raw };
    if (typeof raw.fileName === "string") {
      out.naming = { ...(raw.naming as object), fileName: raw.fileName };
      delete out.fileName;
    }
    if (typeof raw.root === "string") {
      out.output = { ...(raw.output as object), root: raw.root };
      delete out.root;
    }
    out.schemaVersion = 1;
    return out;
  },
};

export type ParseResult = { ok: true; layer: ConfigLayer; migratedFrom: number | null } | { ok: false; error: string };

export const migrateLayer = (raw: Record<string, unknown>): { data: Record<string, unknown>; from: number | null } => {
  let v = typeof raw.schemaVersion === "number" ? raw.schemaVersion : 0;
  const from = v === CURRENT_SCHEMA_VERSION ? null : v;
  let data = raw;
  while (v < CURRENT_SCHEMA_VERSION) {
    const m = MIGRATIONS[v];
    if (!m) throw new Error(`schemaVersion ${v} からの移行方法がありません`);
    data = m(data);
    v = typeof data.schemaVersion === "number" ? data.schemaVersion : v + 1;
  }
  if (v > CURRENT_SCHEMA_VERSION) throw new Error(`新しい形式の設定です (schemaVersion ${v})。RBM を更新してください`);
  return { data, from };
};

/** JSON 文字列 (またはオブジェクト) を設定の層として読む。形式が不正ならエラーを返す */
export const parseConfigLayer = (input: string | unknown): ParseResult => {
  let raw: unknown = input;
  if (typeof input === "string") {
    try {
      raw = JSON.parse(input);
    } catch (e) {
      return { ok: false, error: `JSON として読めません: ${(e as Error).message}` };
    }
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "設定はオブジェクトである必要があります" };
  let migrated: { data: Record<string, unknown>; from: number | null };
  try {
    migrated = migrateLayer(raw as Record<string, unknown>);
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
  const r = layerSchema.safeParse(migrated.data);
  if (!r.success) {
    const issue = r.error.issues[0];
    return { ok: false, error: `設定の形式が不正です: ${issue.path.join(".")} — ${issue.message}` };
  }
  const { schemaVersion: _sv, ...rest } = r.data as Record<string, unknown>;
  return { ok: true, layer: rest as ConfigLayer, migratedFrom: migrated.from };
};

// ---------- マージ ----------

const isPlainObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** プリセットは id ごとに上書き・追加する */
const mergePresets = (base: Preset[], over: Preset[] | undefined): Preset[] => {
  if (!over) return base;
  const out = base.map((p) => over.find((o) => o.id === p.id) ?? p);
  for (const o of over) if (!base.some((p) => p.id === o.id)) out.push(o);
  return out;
};

const mergeLayer = (base: RbmConfig, layer: ConfigLayer | undefined): RbmConfig => {
  if (!layer) return base;
  const out: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(layer)) {
    if (v === undefined || k === "schemaVersion") continue;
    if (k === "presets") out.presets = mergePresets(base.presets, v as Preset[]);
    else if (isPlainObject(v) && isPlainObject(out[k])) out[k] = { ...(out[k] as object), ...v };
    else out[k] = v;
  }
  return out as unknown as RbmConfig;
};

/**
 * 既定値 < 共通設定 < プロジェクト設定 の順で重ねる。
 * 結果が不正なら (例: 層の組み合わせで必須項目が空) 既定値で補って返し、errors に理由を入れる。
 */
export const mergeConfig = (common?: ConfigLayer, project?: ConfigLayer): { config: RbmConfig; errors: string[] } => {
  const merged = mergeLayer(mergeLayer(DEFAULT_CONFIG, common), project);
  const r = configSchema.safeParse(merged);
  if (r.success) return { config: r.data as RbmConfig, errors: [] };
  return {
    config: mergeLayer(DEFAULT_CONFIG, {}),
    errors: r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`),
  };
};

/** コンポのタグ (preset= / name=) を反映した、このコンポ用のプリセットとファイル名テンプレート (F-10) */
export const resolveForComp = (
  config: RbmConfig,
  selectedPresetId: string,
  tag: RbmTag | null,
): { preset: Preset; fileNameOverride: string | null; warnings: string[] } => {
  const warnings: string[] = [];
  const get = (k: string) => tag?.entries.find((e) => e.key.toLowerCase() === k)?.value;
  const presetKey = get("preset");
  const findPreset = (key: string) =>
    config.presets.find((p) => p.id === key) ?? config.presets.find((p) => p.name.toLowerCase() === key.toLowerCase());
  let preset = findPreset(selectedPresetId) ?? config.presets[0];
  if (presetKey) {
    const p = findPreset(presetKey);
    if (p) preset = p;
    else warnings.push(`コメントタグのプリセット "${presetKey}" が見つからないため、"${preset.name}" を使います`);
  }
  const name = get("name");
  return { preset, fileNameOverride: name ? name : null, warnings };
};

/** レイヤー差分: 既定値と違う部分だけを取り出す (保存ファイルを小さく保つ) */
export const diffFromDefaults = (config: RbmConfig): ConfigLayer => {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(config)) {
    const d = (DEFAULT_CONFIG as unknown as Record<string, unknown>)[k];
    if (JSON.stringify(v) !== JSON.stringify(d)) out[k] = v;
  }
  return out as ConfigLayer;
};

/**
 * 下の層 (base) と違う部分だけを取り出す。オブジェクトは項目ごと、配列は丸ごと、プリセットは id ごとに比べる。
 * (プリセットは重ねる方式なので、下の層のプリセットを上の層で消すことはできない)
 * プロジェクト設定は「共通設定との差分」だけを保存し、触っていない項目は共通設定の変更に追従させる。
 */
export const diffLayer = (config: RbmConfig, base: RbmConfig): ConfigLayer => {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(config)) {
    if (k === "schemaVersion") continue;
    const b = (base as unknown as Record<string, unknown>)[k];
    if (k === "presets") {
      // プリセットは id ごとに重ねるので、変わったもの・増えたものだけ
      const changed = (v as Preset[]).filter((p) => JSON.stringify(p) !== JSON.stringify(base.presets.find((x) => x.id === p.id)));
      if (changed.length) out.presets = changed;
    } else if (isPlainObject(v) && isPlainObject(b)) {
      const sub: Record<string, unknown> = {};
      for (const [sk, sv] of Object.entries(v)) if (JSON.stringify(sv) !== JSON.stringify(b[sk])) sub[sk] = sv;
      if (Object.keys(sub).length) out[k] = sub;
    } else if (JSON.stringify(v) !== JSON.stringify(b)) out[k] = v;
  }
  return out as ConfigLayer;
};

/** 保存用の JSON (schemaVersion 付き) */
export const serializeConfig = (layer: ConfigLayer | RbmConfig): string =>
  JSON.stringify({ ...layer, schemaVersion: CURRENT_SCHEMA_VERSION }, null, 2);

// ---------- 保存場所 ----------

const dirOf = (p: string) => {
  const i = Math.max(p.lastIndexOf("\\"), p.lastIndexOf("/"));
  return i >= 0 ? p.slice(0, i) : "";
};

/** .aep 名からバージョン表記を除いた「プロジェクト基本名」 (CM_A_v003.aep → CM_A) */
export const projectBaseName = (aepPath: string, patterns: string[] = DEFAULT_VERSION_STRIP_PATTERNS): string => {
  const file = aepPath.split(/[\\/]/).pop() || "";
  const stem = file.replace(/\.aepx?$/i, "");
  return stripVersionSuffix(stem, patterns);
};

/** プロジェクト設定ファイルのパス: .aep と同じフォルダの <基本名>.rbm.json */
export const projectConfigPath = (aepPath: string, patterns?: string[]): string =>
  `${dirOf(aepPath)}\\${projectBaseName(aepPath, patterns)}.rbm.json`;

/** 共通設定ファイルのパス: %APPDATA%\SqRenderBatchManager\config.json */
export const commonConfigPath = (appData: string): string => `${appData}\\SqRenderBatchManager\\config.json`;

/** 同じフォルダにある .aep のうち、同じ設定ファイルを使うもの (10章: 設定画面に表示) */
export const aepsSharingConfig = (aepPath: string, filesInDir: string[], patterns?: string[]): string[] => {
  const base = projectBaseName(aepPath, patterns).toLowerCase();
  return filesInDir.filter((f) => /\.aepx?$/i.test(f) && projectBaseName(f, patterns).toLowerCase() === base);
};
