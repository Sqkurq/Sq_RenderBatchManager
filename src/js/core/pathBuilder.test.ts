import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG } from "./config";
import {
  buildOutput,
  buildRulePattern,
  buildScanSpec,
  isAbsoluteWinPath,
  isSequenceOutput,
  matchRulePattern,
  normalizeWinPath,
  processHierarchy,
  resolveRoot,
  stripNumberPrefix,
  type OutputParams,
} from "./pathBuilder";
import { makeCtx, makeNaming } from "./testUtils";
import type { OutputSettings } from "./types";

const out = (o: Partial<OutputSettings> = {}): OutputSettings => ({ ...DEFAULT_CONFIG.output, ...o });

const params = (o: Partial<OutputParams> = {}): OutputParams => ({
  output: out(),
  naming: makeNaming(),
  ctx: makeCtx(),
  fileNameTemplate: "",
  sequence: false,
  ...o,
});

describe("processHierarchy", () => {
  const folders = ["01_Shots", "_precomp", "SC01", "Sub"];
  it("全階層", () => expect(processHierarchy(folders, out())).toEqual(folders));
  it("無視フォルダ (大文字小文字を区別しない)", () =>
    expect(processHierarchy(folders, out({ ignoreFolders: ["_PRECOMP"] }))).toEqual(["01_Shots", "SC01", "Sub"]));
  it("深さ 1", () => expect(processHierarchy(folders, out({ hierarchyDepth: 1 }))).toEqual(["01_Shots"]));
  it("無視してから深さを数える", () =>
    expect(processHierarchy(folders, out({ hierarchyDepth: 2, ignoreFolders: ["_precomp"] }))).toEqual(["01_Shots", "SC01"]));
  it("頭の番号除去", () =>
    expect(processHierarchy(["01_Shots", "02-Edit", "3 Comp", "2024"], out({ stripNumberPrefix: true }))).toEqual([
      "Shots",
      "Edit",
      "Comp",
      "2024",
    ]));
  it("stripNumberPrefix は全部消えるならそのまま", () => expect(stripNumberPrefix("001")).toBe("001"));
});

describe("ルート", () => {
  it("既定 {aepDir}\\Render", () => {
    expect(resolveRoot("{aepDir}\\Render", makeCtx()).path).toBe("D:\\Works\\ProjectA\\ae\\Render");
  });
  it("相対パスは .aep 基準", () => {
    expect(resolveRoot("..\\Render", makeCtx()).path).toBe("D:\\Works\\ProjectA\\Render");
    expect(resolveRoot("Out/Final", makeCtx()).path).toBe("D:\\Works\\ProjectA\\ae\\Out\\Final");
  });
  it("絶対パス (別ドライブ)", () => expect(resolveRoot("E:\\Render\\", makeCtx()).path).toBe("E:\\Render"));
  it("ネットワークパス", () => expect(resolveRoot("\\\\server\\share\\Render", makeCtx()).path).toBe("\\\\server\\share\\Render"));
  it("ネットワークパスで .. は共有名より上に行かない", () =>
    expect(resolveRoot("\\\\server\\share\\..\\..\\x", makeCtx()).path).toBe("\\\\server\\share\\x"));
  it("トークンも使える", () => expect(resolveRoot("E:\\Render\\{project}", makeCtx()).path).toBe("E:\\Render\\ProjectA"));
  it("未保存で相対ならエラー", () => expect(resolveRoot("{aepDir}\\Render", makeCtx({ aepPath: null })).errors.length).toBeGreaterThan(0));
  it("未保存でも絶対パスなら決まる", () => expect(resolveRoot("E:\\R", makeCtx({ aepPath: null })).errors).toEqual([]));
  it("isAbsoluteWinPath", () => {
    expect(isAbsoluteWinPath("C:\\a")).toBe(true);
    expect(isAbsoluteWinPath("C:/a")).toBe(true);
    expect(isAbsoluteWinPath("\\\\srv\\s")).toBe(true);
    expect(isAbsoluteWinPath("a\\b")).toBe(false);
    expect(isAbsoluteWinPath("\\a")).toBe(false);
  });
  it("normalizeWinPath", () => expect(normalizeWinPath("C:/a//b/./c/../d\\")).toBe("C:\\a\\b\\d"));
});

describe("buildOutput", () => {
  it("設計書の例: 階層ミラー", () => {
    const r = buildOutput(params());
    expect(r.errors).toEqual([]);
    expect(r.dir).toBe("D:\\Works\\ProjectA\\ae\\Render\\01_Shots\\SC01");
    expect(r.fileName).toBe("SC01_C010_v004");
    expect(r.preview).toBe("D:\\Works\\ProjectA\\ae\\Render\\01_Shots\\SC01\\SC01_C010_v004.mov");
  });
  it("階層を使わない (フラット)", () => {
    expect(buildOutput(params({ output: out({ mirrorHierarchy: false }) })).dir).toBe("D:\\Works\\ProjectA\\ae\\Render");
  });
  it("深さ・無視・番号除去を反映した階層 (ctx.folders) を使う", () => {
    const o = out({ hierarchyDepth: 1, stripNumberPrefix: true });
    const ctx = makeCtx({ folders: processHierarchy(["01_Shots", "SC01"], o) });
    expect(buildOutput(params({ output: o, ctx })).dir).toBe("D:\\Works\\ProjectA\\ae\\Render\\Shots");
  });
  it("コンポ名フォルダ always", () => {
    expect(buildOutput(params({ output: out({ compSubfolder: "always" }) })).dir).toMatch(/\\SC01\\SC01_C010$/);
  });
  it("連番は never でもコンポ名フォルダを作り、フレーム番号を付ける", () => {
    const r = buildOutput(params({ output: out({ compSubfolder: "never" }), sequence: true, ctx: makeCtx({ ext: "png" }) }));
    expect(r.dir).toMatch(/\\SC01\\SC01_C010$/);
    expect(r.fileName).toBe("SC01_C010_v004_[####]");
    expect(r.hasAeProps).toBe(true);
  });
  it("連番でテンプレートに [#] があれば足さない", () => {
    const r = buildOutput(params({ sequence: true, fileNameTemplate: "{comp}.[#####]" }));
    expect(r.fileName).toBe("SC01_C010.[#####]");
  });
  it("連番の区切りは設定で変えられる", () => {
    const r = buildOutput(params({ sequence: true, naming: makeNaming({ sequenceSuffix: ".[######]" }) }));
    expect(r.fileName).toBe("SC01_C010_v004.[######]");
  });
  it("auto は動画ならコンポ名フォルダなし", () => {
    expect(buildOutput(params()).dir).toMatch(/\\SC01$/);
  });
  it("サブフォルダテンプレート", () => {
    const r = buildOutput(params({ naming: makeNaming({ subfolder: "{comp}/{version}/" }) }));
    expect(r.dir).toBe("D:\\Works\\ProjectA\\ae\\Render\\01_Shots\\SC01\\SC01_C010\\v004");
  });
  it("ファイル名テンプレートの \\ より前はフォルダ", () => {
    const r = buildOutput(params({ output: out({ mirrorHierarchy: false }), fileNameTemplate: "{folderPath}\\{comp}_{version}" }));
    expect(r.dir).toBe("D:\\Works\\ProjectA\\ae\\Render\\01_Shots\\SC01");
    expect(r.fileName).toBe("SC01_C010_v004");
  });
  it("AE標準プロパティを残し、[fileExtension] があれば拡張子を付けない", () => {
    const r = buildOutput(params({ fileNameTemplate: "{comp}_{version}_[frameRate]fps_[compressor].[fileExtension]" }));
    expect(r.fileName).toBe("SC01_C010_v004_[frameRate]fps_[compressor].[fileExtension]");
    expect(r.hasExtToken).toBe(true);
    expect(r.hasAeProps).toBe(true);
    expect(r.preview).toMatch(/SC01_C010_v004_23\.976fps_Apple ProRes 422 HQ\.mov$/);
  });
  it("AE標準プロパティがなければ hasAeProps=false", () => {
    expect(buildOutput(params({ fileNameTemplate: "[draft]_{comp}" })).hasAeProps).toBe(false);
  });
  it("コンポ名の禁止文字は _ (フォルダ区切りにならない)", () => {
    const r = buildOutput(params({ ctx: makeCtx({ compName: "A/B:C", folders: ["x?y"] }) }));
    expect(r.dir).toMatch(/\\x_y$/);
    expect(r.fileName).toBe("A_B_C_v004");
  });
  it("空白を _ に置換", () => {
    const r = buildOutput(params({ naming: makeNaming({ spaces: "underscore" }), ctx: makeCtx({ compName: "My Comp", folders: ["Shot A"] }) }));
    expect(r.dir).toMatch(/\\Shot_A$/);
    expect(r.fileName).toBe("My_Comp_v004");
  });
  it("空白の削除はルートに適用しない", () => {
    const r = buildOutput(params({ output: out({ root: "E:\\My Render" }), naming: makeNaming({ spaces: "remove" }), ctx: makeCtx({ compName: "A B" }) }));
    expect(r.dir.startsWith("E:\\My Render")).toBe(true);
    expect(r.fileName).toBe("AB_v004");
  });
  it("予約名のコンポ", () => expect(buildOutput(params({ ctx: makeCtx({ compName: "CON" }), fileNameTemplate: "{comp}" })).fileName).toBe("CON_"));
  it("存在しないトークンはエラー", () => expect(buildOutput(params({ fileNameTemplate: "{nope}" })).errors).toHaveLength(1));
  it("260 文字を超えそうなら警告", () => {
    const r = buildOutput(params({ ctx: makeCtx({ compName: "x".repeat(240) }) }));
    expect(r.tooLong).toBe(true);
    expect(r.warnings.some((w) => w.includes("260"))).toBe(true);
  });
  it("未保存プロジェクトはエラー", () => {
    const r = buildOutput(params({ ctx: makeCtx({ aepPath: null }) }));
    expect(r.errors.length).toBeGreaterThan(0);
    expect(r.dir).toBe("");
  });
});

describe("ルールとの照合", () => {
  const base = { output: out(), naming: makeNaming(), ctx: makeCtx(), fileNameTemplate: "" };
  it("RBM で作ったパスは一致し、バージョンを取り出す", () => {
    const re = buildRulePattern(base)!;
    expect(matchRulePattern(re, "D:\\Works\\ProjectA\\ae\\Render\\01_Shots\\SC01\\SC01_C010_v007.mov")).toEqual({ matched: true, version: 7 });
  });
  it("大文字小文字・区切りの違いは無視", () => {
    const re = buildRulePattern(base)!;
    expect(matchRulePattern(re, "d:/works/projecta/ae/render/01_shots/sc01/sc01_c010_v007.MOV").matched).toBe(true);
  });
  it("連番の形も一致", () => {
    const re = buildRulePattern(base)!;
    expect(matchRulePattern(re, "D:\\Works\\ProjectA\\ae\\Render\\01_Shots\\SC01\\SC01_C010\\SC01_C010_v002_[####].png")).toEqual({
      matched: true,
      version: 2,
    });
  });
  it("AE の既定の出力先は一致しない", () => {
    const re = buildRulePattern(base)!;
    expect(matchRulePattern(re, "C:\\Users\\me\\Desktop\\SC01_C010.avi").matched).toBe(false);
    expect(matchRulePattern(re, "").matched).toBe(false);
  });
  it("AE標準プロパティと日付は何にでも一致", () => {
    const re = buildRulePattern({ ...base, fileNameTemplate: "{comp}_{date}_{version}_[frameRate]" })!;
    expect(matchRulePattern(re, "D:\\Works\\ProjectA\\ae\\Render\\01_Shots\\SC01\\SC01_C010_20250101_v003_23.976.mov")).toEqual({
      matched: true,
      version: 3,
    });
  });
});

describe("フォルダ走査の範囲", () => {
  it("バージョンがファイル名だけなら出力フォルダ直下", () => {
    const s = buildScanSpec(params())!;
    expect(s.baseDir).toBe("D:\\Works\\ProjectA\\ae\\Render\\01_Shots\\SC01");
    expect(s.depth).toBe(0);
    expect(s.pattern.exec("D:\\Works\\ProjectA\\ae\\Render\\01_Shots\\SC01\\SC01_C010_v012.mov")?.[1]).toBe("012");
  });
  it("バージョンのフォルダがあれば、その親から走査", () => {
    const s = buildScanSpec(params({ naming: makeNaming({ subfolder: "{version}" }) }))!;
    expect(s.baseDir).toBe("D:\\Works\\ProjectA\\ae\\Render\\01_Shots\\SC01");
    expect(s.depth).toBe(1);
    expect(s.pattern.test("D:\\Works\\ProjectA\\ae\\Render\\01_Shots\\SC01\\v003\\SC01_C010_v003.mov")).toBe(true);
  });
  it("isSequenceOutput", () => {
    expect(isSequenceOutput("png")).toBe(true);
    expect(isSequenceOutput("EXR")).toBe(true);
    expect(isSequenceOutput("mov")).toBe(false);
    expect(isSequenceOutput("", "PNG Sequence")).toBe(true);
  });
});
