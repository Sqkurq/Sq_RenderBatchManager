// プレビュー用の文脈 (選択中のコンポで展開結果を見せる: DESIGN.md 9章)
import { parseComment } from "../core/commentTag";
import { buildOutput, type OutputPlan } from "../core/pathBuilder";
import { makeTokenContext, type PlanEnv } from "../core/plan";
import { expandRbmTokens, previewAeProps, type TokenContext } from "../core/tokens";
import type { OMPreset, Preset, QueueItemSnapshot, RbmConfig } from "../core/types";
import type { CompInfo } from "../host/HostAdapter";
import type { ControllerState } from "../services/controller";

/** コンポがないときのサンプル */
export const SAMPLE_COMP: CompInfo = {
  compId: 0,
  compName: "SC01_C010",
  folders: ["01_Shots", "SC01"],
  comment: "",
  width: 1920,
  height: 1080,
  frameRate: 23.976,
  duration: 10,
  timeSpanStart: 0,
  timeSpanDuration: 10,
};

export interface PreviewEnv {
  comp: CompInfo;
  isSample: boolean;
  env: PlanEnv;
  version: number;
}

export const previewEnv = (st: ControllerState, config: RbmConfig, templateInfo: PlanEnv["templateInfo"], userName: string): PreviewEnv => {
  const comp = st.previewComp ?? st.rows[0]?.item ?? SAMPLE_COMP;
  const parsed = parseComment(comp.comment);
  const version = parsed.kind === "ok" ? parsed.tag.version : config.version.start;
  return {
    comp: { ...comp },
    isSample: !st.previewComp && !st.rows[0],
    env: { config, selectedPresetId: st.selectedPresetId, aepPath: st.project.aepPath ?? "D:\\Works\\ProjectA\\ae\\ProjectA_v003.aep", now: new Date(), userName, templateInfo },
    version,
  };
};

const asItem = (c: CompInfo): QueueItemSnapshot & { pixelAspect?: number } => ({
  index: 0,
  status: "QUEUED",
  render: true,
  oms: [{ path: "" }],
  ...c,
});

export const ctxFor = (p: PreviewEnv, preset: Preset, om: OMPreset): TokenContext => {
  const parsed = parseComment(p.comp.comment);
  return makeTokenContext(asItem(p.comp), p.env, p.version, preset, om, parsed.kind === "ok" ? parsed.tag : null);
};

/** テンプレート 1 つを展開した結果 (AE標準プロパティは近似) */
export const previewTemplate = (tpl: string, ctx: TokenContext, opts: { allowAepDir?: boolean } = {}) => {
  const r = expandRbmTokens(tpl, ctx, { sanitizeValues: !opts.allowAepDir, allowAepDir: opts.allowAepDir });
  return { text: previewAeProps(r.text, ctx), errors: r.errors, warnings: r.warnings };
};

/** OM 1 つの出力パス全体のプレビュー */
export const previewOutput = (p: PreviewEnv, preset: Preset, om: OMPreset, fileNameTemplate: string): OutputPlan => {
  const ctx = ctxFor(p, preset, om);
  const info = om.template ? p.env.templateInfo[om.template] : undefined;
  return buildOutput({ output: p.env.config.output, naming: p.env.config.naming, ctx, fileNameTemplate, sequence: info?.isSequence ?? false });
};
