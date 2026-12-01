import { describe, expect, it } from "vitest";
import { makeCtx, makeNaming } from "./testUtils";
import {
  expandRbmTokens,
  formatDate,
  formatFps,
  formatVersion,
  parseTemplate,
  previewAeProps,
  stripVersionSuffix,
  versionDigits,
} from "./tokens";

const ex = (tpl: string, over = {}, opts = {}) => expandRbmTokens(tpl, makeCtx(over), opts);
const txt = (tpl: string, over = {}, opts = {}) => {
  const r = ex(tpl, over, opts);
  expect(r.errors).toEqual([]);
  return r.text;
};

describe("parseTemplate", () => {
  it("テキスト / RBMトークン / AE標準プロパティに分ける", () => {
    const parts = parseTemplate("{comp}_[frameRate]_x");
    expect(parts.map((p) => p.kind)).toEqual(["token", "text", "ae", "text"]);
  });
  it("書式とフィルタを分解する", () => {
    const [p] = parseTemplate("{tag:client|upper|default:NOCLIENT}");
    expect(p).toMatchObject({ kind: "token", name: "tag", arg: "client", filters: ["upper", "default:NOCLIENT"] });
  });
  it("AE標準でない [...] は文字列扱い", () => {
    const parts = parseTemplate("[draft]_{comp}");
    expect(parts[0]).toEqual({ kind: "text", value: "[draft]_" });
  });
  it("[#####] は連番プロパティ", () => {
    expect(parseTemplate("[#####]")[0]).toMatchObject({ kind: "ae", name: "#####" });
  });
});

describe("全トークン", () => {
  it("{comp}", () => expect(txt("{comp}")).toBe("SC01_C010"));
  it("{project} は末尾のバージョン表記を除く", () => expect(txt("{project}")).toBe("ProjectA"));
  it("{project} 除去オフ", () => expect(txt("{project}", { naming: makeNaming({ projectStripVersion: false }) })).toBe("ProjectA_v003"));
  it("{project} 未保存", () => expect(txt("{project}", { aepPath: null })).toBe("Untitled"));
  it("{folder} は直上", () => expect(txt("{folder}")).toBe("SC01"));
  it("{folder:1} は上から1番目", () => expect(txt("{folder:1}")).toBe("01_Shots"));
  it("{folder:5} 範囲外は空", () => expect(txt("{folder:5}")).toBe(""));
  it("{folder} 階層なしは空", () => expect(txt("{folder}", { folders: [] })).toBe(""));
  it("{folderPath}", () => expect(txt("{folderPath}")).toBe("01_Shots\\SC01"));
  it("{version} は書式どおり", () => expect(txt("{version}")).toBe("v004"));
  it("{version} V{num:2}", () => expect(txt("{version}", { versionFormat: "V{num:2}" })).toBe("V04"));
  it("{version} r{num}", () => expect(txt("{version}", { versionFormat: "r{num}" })).toBe("r4"));
  it("{versionNum}", () => expect(txt("{versionNum}")).toBe("4"));
  it("{versionNum:4}", () => expect(txt("{versionNum:4}")).toBe("0004"));
  it("{fps} 既定 decimal", () => expect(txt("{fps}")).toBe("23.976"));
  it("{fps:int}", () => expect(txt("{fps:int}")).toBe("24"));
  it("{fps:p}", () => expect(txt("{fps:p}")).toBe("24p"));
  it("{fps:nodot}", () => expect(txt("{fps:nodot}")).toBe("23976"));
  it("{fps} 設定の既定書式", () => expect(txt("{fps}", { naming: makeNaming({ fpsFormat: "p" }) })).toBe("24p"));
  it("{res}", () => expect(txt("{res}")).toBe("1920x1080"));
  it("{res} 変換表", () =>
    expect(txt("{res}", { naming: makeNaming({ resolutionAliases: { "1920x1080": "FHD" } }) })).toBe("FHD"));
  it("{res:raw} は変換しない", () =>
    expect(txt("{res:raw}", { naming: makeNaming({ resolutionAliases: { "1920x1080": "FHD" } }) })).toBe("1920x1080"));
  it("{codec} 変換表なしはテンプレート名", () => expect(txt("{codec}")).toBe("RBM_ProRes422HQ"));
  it("{codec} 変換表", () =>
    expect(txt("{codec}", { naming: makeNaming({ codecAliases: { RBM_ProRes422HQ: "PR422HQ" } }) })).toBe("PR422HQ"));
  it("{format}", () => expect(txt("{format}")).toBe("QuickTime"));
  it("{date} 既定", () => expect(txt("{date}")).toBe("20261201"));
  it("{date:YYMMDD}", () => expect(txt("{date:YYMMDD}")).toBe("261201"));
  it("{time}", () => expect(txt("{time}")).toBe("1530"));
  it("{time:HHmmss}", () => expect(txt("{time:HHmmss}")).toBe("153005"));
  it("{user}", () => expect(txt("{user}")).toBe("tanaka"));
  it("{user} 設定した名前を優先", () => expect(txt("{user}", { naming: makeNaming({ userName: "TNK" }) })).toBe("TNK"));
  it("{preset} / {omLabel}", () => expect(txt("{preset}-{omLabel}")).toBe("Master-master"));
  it("{omTemplate}", () => expect(txt("{omTemplate}")).toBe("RBM_ProRes422HQ"));
  it("{tag:キー}", () => expect(txt("{tag:client}", { tags: { client: "ABC" } })).toBe("ABC"));
  it("{tag:キー} なしは空", () => expect(txt("{tag:client}")).toBe(""));
});

describe("フィルタ", () => {
  it("upper / lower", () => {
    expect(txt("{comp|lower}")).toBe("sc01_c010");
    expect(txt("{tag:c|upper}", { tags: { c: "abc" } })).toBe("ABC");
  });
  it("snake", () => expect(txt("{comp|snake}", { compName: "My Shot-Final" })).toBe("my_shot_final"));
  it("noSpace", () => expect(txt("{comp|noSpace}", { compName: "A B　C" })).toBe("ABC"));
  it("default", () => expect(txt("{tag:client|upper|default:NOCLIENT}")).toBe("NOCLIENT"));
  it("default は値があれば使わない", () => expect(txt("{tag:client|upper|default:NOCLIENT}", { tags: { client: "abc" } })).toBe("ABC"));
  it("不明なフィルタはエラー", () => {
    const r = ex("{comp|bogus}");
    expect(r.errors[0].message).toContain("bogus");
  });
});

describe("存在しないトークン", () => {
  it("エラーにする", () => {
    const r = ex("{comp}_{nope}");
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0].token).toBe("{nope}");
  });
  it("{aepDir} は出力ルート以外でエラー", () => {
    expect(ex("{aepDir}").errors).toHaveLength(1);
    expect(txt("{aepDir}\\Render", {}, { allowAepDir: true })).toBe("D:\\Works\\ProjectA\\ae\\Render");
  });
  it("{fps:xyz} はエラー", () => expect(ex("{fps:xyz}").errors).toHaveLength(1));
  it("AE標準でない [...] は警告のみ", () => {
    const r = ex("[draft]{comp}");
    expect(r.errors).toEqual([]);
    expect(r.warnings).toHaveLength(1);
  });
});

describe("AE標準プロパティは展開しない (2段階展開)", () => {
  it("[...] をそのまま残し、一覧を返す", () => {
    const r = ex("{folderPath}\\{comp}_{version}_[frameRate]fps_[compressor].[fileExtension]");
    expect(r.text).toBe("01_Shots\\SC01\\SC01_C010_v004_[frameRate]fps_[compressor].[fileExtension]");
    expect(r.aeProps).toEqual(["[frameRate]", "[compressor]", "[fileExtension]"]);
  });
  it("プレビューでは近似値に置き換える", () => {
    const c = makeCtx();
    const stage1 = expandRbmTokens("{comp}_{version}_[frameRate]fps_[compressor].[fileExtension]", c).text;
    expect(previewAeProps(stage1, c)).toBe("SC01_C010_v004_23.976fps_Apple ProRes 422 HQ.mov");
  });
  it("[#####] はフレーム番号の桁数", () => {
    const c = makeCtx({ timeSpanStart: 1, frameRate: 24 });
    expect(previewAeProps("x_[#####]", c)).toBe("x_00024");
  });
});

describe("カスタムトークン", () => {
  const naming = makeNaming({
    customTokens: [
      { name: "client", type: "fixed", value: "ABC" },
      { name: "fpsCode", type: "map", source: "{fps}", map: { "23.976": "2398", "29.97": "2997" }, fallback: "{fps:int}" },
      { name: "seq", type: "regex", source: "{comp}", pattern: "^(SC\\d+)_", group: 1 },
      { name: "parts", type: "regex", source: "{comp}", pattern: "^(?<sq>SC\\d+)_(?<shot>C\\d+)" },
      { name: "shotId", type: "template", value: "{seq}-{re:shot}" },
    ],
  });
  it("固定値", () => expect(txt("{client}", { naming })).toBe("ABC"));
  it("変換表", () => expect(txt("{fpsCode}", { naming })).toBe("2398"));
  it("変換表にないときは fallback", () => expect(txt("{fpsCode}", { naming, frameRate: 25 })).toBe("25"));
  it("正規表現 (グループ番号)", () => expect(txt("{seq}", { naming })).toBe("SC01"));
  it("{re:名前} は名前付きグループ", () => expect(txt("{re:shot}", { naming })).toBe("C010"));
  it("{re:名前} は同名の正規表現トークンでもよい", () => expect(txt("{re:seq}", { naming })).toBe("SC01"));
  it("組み合わせ", () => expect(txt("{shotId}", { naming })).toBe("SC01-C010"));
  it("組み合わせにフィルタ", () => expect(txt("{shotId|lower}", { naming })).toBe("sc01-c010"));
  it("マッチしなければ空", () => expect(txt("{seq|default:NOSEQ}", { naming, compName: "Title" })).toBe("NOSEQ"));
  it("存在しない {re:名前} はエラー", () => expect(ex("{re:nope}", { naming }).errors).toHaveLength(1));
  it("循環はエラー", () => {
    const n = makeNaming({
      customTokens: [
        { name: "a", type: "template", value: "{b}" },
        { name: "b", type: "template", value: "{a}" },
      ],
    });
    const r = ex("{a}", { naming: n });
    expect(r.errors[0].message).toContain("循環");
  });
  it("不正な正規表現はエラー", () => {
    const n = makeNaming({ customTokens: [{ name: "x", type: "regex", source: "{comp}", pattern: "(" }] });
    expect(ex("{x}", { naming: n }).errors).toHaveLength(1);
  });
  it("組み込みと同名のカスタムトークンは警告", () => {
    const n = makeNaming({ customTokens: [{ name: "comp", type: "fixed", value: "X" }] });
    const r = ex("{comp}", { naming: n });
    expect(r.text).toBe("SC01_C010");
    expect(r.warnings.some((w) => w.includes("{comp}"))).toBe(true);
  });
});

describe("値のサニタイズ", () => {
  it("トークンの値の禁止文字を _ にする (区切りにならない)", () => {
    expect(txt("{comp}", { compName: "A/B:C" }, { sanitizeValues: true })).toBe("A_B_C");
  });
  it("{folderPath} は区切りを残す", () => {
    expect(txt("{folderPath}", { folders: ["a:1", "b"] }, { sanitizeValues: true })).toBe("a_1\\b");
  });
});

describe("書式関数", () => {
  it("formatFps", () => {
    expect(formatFps(29.97002997, "decimal")).toBe("29.97");
    expect(formatFps(59.94, "nodot")).toBe("5994");
    expect(formatFps(24, "decimal")).toBe("24");
    expect(formatFps(24, "bad")).toBeNull();
  });
  it("formatDate", () => expect(formatDate(new Date(2026, 0, 2, 3, 4, 5), "YYYY-MM-DD HH:mm:ss")).toBe("2026-01-02 03:04:05"));
  it("formatVersion / versionDigits", () => {
    expect(formatVersion(4, "v{num:3}")).toBe("v004");
    expect(formatVersion(0, "v{num:2}")).toBe("v00");
    expect(formatVersion(123, "v{num:2}")).toBe("v123");
    expect(formatVersion(4, "_r{num}")).toBe("_r4");
    expect(versionDigits("V{num:2}")).toBe(2);
    expect(versionDigits("r{num}")).toBe(0);
  });
  it("stripVersionSuffix", () => {
    const p = ["_v\\d+$", "-v\\d+$", "_\\d+$"];
    expect(stripVersionSuffix("CM_A_v003", p)).toBe("CM_A");
    expect(stripVersionSuffix("CM_A-V12", p)).toBe("CM_A");
    expect(stripVersionSuffix("CM_A_003", p)).toBe("CM_A");
    expect(stripVersionSuffix("CM_A", p)).toBe("CM_A");
  });
});
