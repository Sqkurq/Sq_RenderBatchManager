// 1 アイテムへの適用内容を組み立てる (DESIGN.md 8章)。AE に依存しない純粋関数。
import { resolveForComp } from "./config";
import { tagValues } from "./commentTag";
import { buildOutput, buildRulePattern, buildScanSpec, isSequenceOutput, matchRulePattern, processHierarchy, type OutputPlan, type ScanSpec } from "./pathBuilder";
import { previewAeProps, type TokenContext } from "./tokens";
import type { OMPreset, Preset, QueueItemSnapshot, RbmConfig, RbmTag } from "./types";

/** OM テンプレートごとに、適用して分かった拡張子・形式 (次回からのプレビューと衝突チェックに使う) */
export type TemplateInfoCache = Record<string, { ext: string; format: string; isSequence: boolean }>;

export interface PlanEnv {
  config: RbmConfig;
  selectedPresetId: string;
  aepPath: string | null;
  now: Date;
  userName: string;
  templateInfo: TemplateInfoCache;
}

export interface OMPlan {
  label: string;
  template: string;
  fileNameTemplate: string;
  movie: OutputPlan;
  sequence: OutputPlan;
  /** テンプレートの拡張子が分かっていれば、実際に使う方 */
  expected: OutputPlan | null;
  expectedExt: string | null;
}

export interface ItemPlan {
  preset: Preset;
  oms: OMPlan[];
  errors: string[];
  warnings: string[];
}

export const makeTokenContext = (
  item: Pick<QueueItemSnapshot, "compName" | "compId" | "folders" | "width" | "height" | "frameRate" | "duration" | "timeSpanStart" | "timeSpanDuration"> & {
    pixelAspect?: number;
  },
  env: PlanEnv,
  version: number,
  preset: Preset,
  om: OMPreset,
  tag: RbmTag | null,
): TokenContext => {
  const info = om.template ? env.templateInfo[om.template] : undefined;
  return {
    compName: item.compName,
    compId: item.compId,
    folders: processHierarchy(item.folders, env.config.output),
    aepPath: env.aepPath,
    version,
    versionFormat: env.config.version.format,
    presetName: preset.name,
    omLabel: om.label,
    omTemplate: om.template,
    rsTemplate: preset.renderSettingsTemplate,
    format: info?.format ?? "",
    ext: info?.ext,
    compressor: undefined,
    width: item.width,
    height: item.height,
    frameRate: item.frameRate,
    pixelAspect: item.pixelAspect,
    duration: item.duration,
    timeSpanStart: item.timeSpanStart,
    timeSpanDuration: item.timeSpanDuration,
    now: env.now,
    userName: env.userName,
    tags: tagValues(tag),
    naming: env.config.naming,
  };
};

/** このコンポに使うプリセットと、OM ごとのファイル名テンプレート (F-10 のコンポ別上書きを含む) */
export const presetForItem = (env: PlanEnv, tag: RbmTag | null) => {
  const r = resolveForComp(env.config, env.selectedPresetId, tag);
  const fileNames = r.preset.outputModules.map((om) => r.fileNameOverride ?? (om.fileName.trim() || env.config.naming.fileName));
  return { preset: r.preset, fileNames, warnings: r.warnings };
};

export const buildItemPlan = (item: QueueItemSnapshot & { pixelAspect?: number }, env: PlanEnv, version: number, tag: RbmTag | null): ItemPlan => {
  const { preset, fileNames, warnings } = presetForItem(env, tag);
  const errors: string[] = [];
  if (!env.aepPath && !/^[A-Za-z]:|^\\\\/.test(env.config.output.root)) {
    errors.push("プロジェクトが未保存です。保存してから適用してください");
  }
  const oms: OMPlan[] = preset.outputModules.map((om, i) => {
    const ctx = makeTokenContext(item, env, version, preset, om, tag);
    const base = { output: env.config.output, naming: env.config.naming, ctx, fileNameTemplate: fileNames[i] };
    const movie = buildOutput({ ...base, sequence: false });
    const sequence = buildOutput({ ...base, sequence: true });
    const info = om.template ? env.templateInfo[om.template] : undefined;
    const expected = info ? (info.isSequence ? sequence : movie) : null;
    return { label: om.label, template: om.template, fileNameTemplate: fileNames[i], movie, sequence, expected, expectedExt: info?.ext ?? null };
  });
  for (const om of oms) {
    const plans = om.expected ? [om.expected] : [om.movie, om.sequence];
    for (const p of plans) {
      for (const e of p.errors) if (!errors.includes(e.message)) errors.push(e.message);
      for (const w of p.warnings) if (!warnings.includes(w)) warnings.push(w);
    }
  }
  if (!preset.outputModules.length) errors.push("プリセットに出力モジュールがありません");
  return { preset, oms, errors, warnings };
};

/** 初期バージョンのフォルダ走査の範囲 (最初の OM で判定。拡張子が未知なら動画と連番の両方) */
export const scanSpecsForItem = (item: QueueItemSnapshot, env: PlanEnv, tag: RbmTag | null): ScanSpec[] => {
  const { preset, fileNames } = presetForItem(env, tag);
  const om = preset.outputModules[0];
  if (!om) return [];
  const ctx = makeTokenContext(item, env, 0, preset, om, tag);
  const base = { output: env.config.output, naming: env.config.naming, ctx, fileNameTemplate: fileNames[0] };
  const info = om.template ? env.templateInfo[om.template] : undefined;
  const seqs = info ? [info.isSequence] : [false, true];
  const out: ScanSpec[] = [];
  for (const s of seqs) {
    const spec = buildScanSpec({ ...base, sequence: s });
    if (spec) out.push(spec);
  }
  return out;
};

/** アイテムの出力パスが RBM のルールで作ったものか (再起動後の復元) と、そのバージョン */
export const matchItemToRule = (item: QueueItemSnapshot, env: PlanEnv, tag: RbmTag | null): { matched: boolean; version: number | null } => {
  const { preset, fileNames } = presetForItem(env, tag);
  if (!item.oms.length || item.oms.some((o) => !o.path)) return { matched: false, version: null };
  let version: number | null = null;
  for (let i = 0; i < item.oms.length; i++) {
    const om = preset.outputModules[Math.min(i, preset.outputModules.length - 1)];
    if (!om) return { matched: false, version: null };
    const ctx = makeTokenContext(item, env, 0, preset, om, tag);
    const re = buildRulePattern({ output: env.config.output, naming: env.config.naming, ctx, fileNameTemplate: fileNames[Math.min(i, fileNames.length - 1)] });
    if (!re) return { matched: false, version: null };
    const m = matchRulePattern(re, item.oms[i].path);
    if (!m.matched) return { matched: false, version: null };
    if (version === null) version = m.version;
  }
  return { matched: true, version };
};

/**
 * 衝突確認に使う、適用後のフルパスの見込み。テンプレートの拡張子が分かっていなければ null。
 * approx=false なら AE標準プロパティ (連番の [#] を除く) を含むときも null、true なら RBM の近似値で埋める。
 */
export const expectedPaths = (item: QueueItemSnapshot, env: PlanEnv, version: number, tag: RbmTag | null, approx: boolean): string[] | null => {
  const plan = buildItemPlan(item, env, version, tag);
  if (plan.errors.length) return null;
  const out: string[] = [];
  for (let i = 0; i < plan.oms.length; i++) {
    const om = plan.oms[i];
    const e = om.expected;
    if (!e || !om.expectedExt) return null;
    const hasProps = /\[[A-Za-z]+\]/.test(e.fileName);
    if (hasProps && !approx) return null;
    const ctx = makeTokenContext(item, env, version, plan.preset, plan.preset.outputModules[i], tag);
    const name = e.fileName.replace(/\[[A-Za-z]+\]/g, (m) => previewAeProps(m, ctx));
    out.push(`${e.dir}\\${name}${e.hasExtToken ? "" : "." + om.expectedExt}`);
  }
  return out;
};

/** 実際の出力パスに同名ファイルがあるかを調べる対象 (連番はフォルダ + 先頭部分) */
export const existenceProbe = (path: string): { kind: "file"; path: string } | { kind: "sequence"; dir: string; prefix: string; suffix: string } => {
  const m = /^(.*)\\([^\\]*?)\[#+\]([^\\]*)$/.exec(path);
  if (m) return { kind: "sequence", dir: m[1], prefix: m[2], suffix: m[3] };
  return { kind: "file", path };
};

export { isSequenceOutput };
