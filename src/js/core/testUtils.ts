// テスト用のデータ生成 (本体からは使わない)
import { DEFAULT_CONFIG } from "./config";
import type { TokenContext } from "./tokens";
import type { NamingSettings, QueueItemSnapshot, RbmConfig } from "./types";

export const makeNaming = (over: Partial<NamingSettings> = {}): NamingSettings => ({
  ...DEFAULT_CONFIG.naming,
  ...over,
});

export const makeConfig = (over: Partial<RbmConfig> = {}): RbmConfig => ({
  ...DEFAULT_CONFIG,
  ...over,
  output: { ...DEFAULT_CONFIG.output, ...(over.output ?? {}) },
  version: { ...DEFAULT_CONFIG.version, ...(over.version ?? {}) },
  naming: { ...DEFAULT_CONFIG.naming, ...(over.naming ?? {}) },
});

export const makeCtx = (over: Partial<TokenContext> = {}): TokenContext => ({
  compName: "SC01_C010",
  compId: 42,
  folders: ["01_Shots", "SC01"],
  aepPath: "D:\\Works\\ProjectA\\ae\\ProjectA_v003.aep",
  version: 4,
  versionFormat: "v{num:3}",
  presetName: "Master",
  omLabel: "master",
  omTemplate: "RBM_ProRes422HQ",
  rsTemplate: "Best Settings",
  format: "QuickTime",
  ext: "mov",
  compressor: "Apple ProRes 422 HQ",
  width: 1920,
  height: 1080,
  frameRate: 23.976023976,
  duration: 10,
  timeSpanStart: 0,
  timeSpanDuration: 10,
  now: new Date(2026, 11, 1, 15, 30, 5),
  userName: "tanaka",
  tags: {},
  naming: makeNaming(),
  ...over,
});

export const makeItem = (over: Partial<QueueItemSnapshot> = {}): QueueItemSnapshot => ({
  index: 1,
  status: "QUEUED",
  render: true,
  compId: 42,
  compName: "SC01_C010",
  folders: ["01_Shots", "SC01"],
  comment: "",
  width: 1920,
  height: 1080,
  frameRate: 23.976,
  duration: 10,
  timeSpanStart: 0,
  timeSpanDuration: 10,
  oms: [{ path: "" }],
  ...over,
});
