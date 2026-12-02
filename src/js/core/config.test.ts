import { describe, expect, it } from "vitest";
import { parseComment } from "./commentTag";
import {
  DEFAULT_CONFIG,
  aepsSharingConfig,
  commonConfigPath,
  diffFromDefaults,
  diffLayer,
  mergeConfig,
  parseConfigLayer,
  projectBaseName,
  projectConfigPath,
  resolveForComp,
  serializeConfig,
} from "./config";
import type { Preset } from "./types";

const preset = (id: string, name = id): Preset => ({
  id,
  name,
  renderSettingsTemplate: "",
  renderSettingsOverrides: {},
  outputModules: [{ label: id, template: `T_${id}`, fileName: "" }],
});

describe("既定値", () => {
  it("設計書の初期値", () => {
    expect(DEFAULT_CONFIG.output.root).toBe("{aepDir}\\Render");
    expect(DEFAULT_CONFIG.version.format).toBe("v{num:2}");
    expect(DEFAULT_CONFIG.version.start).toBe(0);
    expect(DEFAULT_CONFIG.version.bumpOn).toBe("renderDone");
    expect(DEFAULT_CONFIG.naming.fileName).toBe("{comp}_{version}");
    expect(DEFAULT_CONFIG.naming.sequenceSuffix).toBe("_[####]");
    expect(DEFAULT_CONFIG.conflict).toBe("ask");
    expect(DEFAULT_CONFIG.watchMode).toBe("manual");
    expect(DEFAULT_CONFIG.pollIntervalMs).toBe(1500);
  });
  it("既定値はそのままスキーマを通る", () => expect(mergeConfig().errors).toEqual([]));
});

describe("3層マージの優先順位", () => {
  it("既定 < 共通 < プロジェクト", () => {
    const { config } = mergeConfig(
      { naming: { fileName: "{comp}_common" } as never, conflict: "bump" },
      { naming: { fileName: "{comp}_project" } as never },
    );
    expect(config.naming.fileName).toBe("{comp}_project");
    expect(config.conflict).toBe("bump");
    expect(config.naming.dateFormat).toBe("YYYYMMDD");
  });
  it("配列は置き換え", () => {
    const { config } = mergeConfig({ output: { ignoreFolders: ["a", "b"] } }, { output: { ignoreFolders: ["c"] } });
    expect(config.output.ignoreFolders).toEqual(["c"]);
  });
  it("プリセットは id ごとに上書き・追加", () => {
    const { config } = mergeConfig({ presets: [preset("master", "Common"), preset("preview")] }, { presets: [preset("master", "Proj"), preset("seq")] });
    expect(config.presets.map((p) => `${p.id}:${p.name}`)).toEqual(["master:Proj", "preview:preview", "seq:seq"]);
  });
  it("コンポのタグ (preset= / name=) が最優先", () => {
    const { config } = mergeConfig({ presets: [preset("master"), preset("preview", "Preview")] });
    const t = parseComment('[rbm v1 preset=Preview name="{comp}_x"]');
    if (t.kind !== "ok") throw new Error();
    const r = resolveForComp(config, "master", t.tag);
    expect(r.preset.id).toBe("preview");
    expect(r.fileNameOverride).toBe("{comp}_x");
  });
  it("タグのプリセットが見つからなければ警告して選択中のもの", () => {
    const { config } = mergeConfig();
    const t = parseComment("[rbm v1 preset=Nope]");
    if (t.kind !== "ok") throw new Error();
    const r = resolveForComp(config, "master", t.tag);
    expect(r.preset.id).toBe("master");
    expect(r.warnings).toHaveLength(1);
  });
  it("不正な組み合わせは既定値に戻してエラー", () => {
    const r = mergeConfig({ pollIntervalMs: 10 });
    expect(r.errors.length).toBeGreaterThan(0);
    expect(r.config.pollIntervalMs).toBe(1500);
  });
});

describe("読み込み", () => {
  it("設計書の JSON 例を読める", () => {
    const json = `{
      "schemaVersion": 1,
      "output": { "root": "{aepDir}\\\\Render", "mirrorHierarchy": true, "hierarchyDepth": 0, "ignoreFolders": ["_precomp", "00_Assets"],
                  "stripNumberPrefix": false, "compSubfolder": "auto", "createFolders": "onApply" },
      "version": { "mode": "comment", "format": "v{num:2}", "start": 0, "bumpOn": "renderDone", "resetOnDuplicate": false },
      "naming": { "fileName": "{comp}_{version}", "subfolder": "", "dateFormat": "YYYYMMDD", "timeFormat": "HHmm", "fpsFormat": "decimal",
                  "spaces": "keep", "codecAliases": { "RBM_ProRes422HQ": "PR422HQ" }, "resolutionAliases": { "1920x1080": "FHD" },
                  "customTokens": [
                    { "name": "client", "type": "fixed", "value": "ABC" },
                    { "name": "fpsCode", "type": "map", "source": "{fps}", "map": { "23.976": "2398" }, "fallback": "{fps:int}" },
                    { "name": "seq", "type": "regex", "source": "{comp}", "pattern": "^(SC\\\\d+)_", "group": 1 },
                    { "name": "shotId", "type": "template", "value": "{seq}-{re:shot}" } ] },
      "conflict": "warn", "autoApply": true, "pollIntervalMs": 1500, "defaultPreset": "master",
      "presets": [ { "id": "master", "name": "Master", "renderSettingsTemplate": "最良設定", "renderSettingsOverrides": {},
                     "outputModules": [ { "label": "master", "template": "RBM_ProRes422HQ", "fileName": "" } ] } ]
    }`;
    const r = parseConfigLayer(json);
    if (!r.ok) throw new Error(r.error);
    const { config, errors } = mergeConfig(r.layer);
    expect(errors).toEqual([]);
    expect(config.output.ignoreFolders).toEqual(["_precomp", "00_Assets"]);
    expect(config.naming.customTokens).toHaveLength(4);
    expect(config.presets[0].renderSettingsTemplate).toBe("最良設定");
  });
  it("不正な JSON", () => {
    const r = parseConfigLayer("{ bad json");
    expect(r.ok).toBe(false);
  });
  it("配列はエラー", () => expect(parseConfigLayer("[]").ok).toBe(false));
  it("型が違えばエラー (どの項目か分かる)", () => {
    const r = parseConfigLayer({ schemaVersion: 1, output: { mirrorHierarchy: "yes" } });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain("output.mirrorHierarchy");
  });
  it("列挙値の誤り", () => expect(parseConfigLayer({ schemaVersion: 1, conflict: "nope" }).ok).toBe(false));
  it("カスタムトークンの種類の誤り", () =>
    expect(parseConfigLayer({ schemaVersion: 1, naming: { customTokens: [{ name: "a", type: "magic" }] } }).ok).toBe(false));
  it("新しすぎる schemaVersion はエラー", () => {
    const r = parseConfigLayer({ schemaVersion: 99 });
    expect(r.ok).toBe(false);
  });
});

describe("スキーマ移行", () => {
  it("schemaVersion なし (v0) を移行する", () => {
    const r = parseConfigLayer({ fileName: "{comp}_old", root: "E:\\R" });
    if (!r.ok) throw new Error(r.error);
    expect(r.migratedFrom).toBe(0);
    const { config } = mergeConfig(r.layer);
    expect(config.naming.fileName).toBe("{comp}_old");
    expect(config.output.root).toBe("E:\\R");
  });
  it("現行版は移行しない", () => {
    const r = parseConfigLayer({ schemaVersion: 1 });
    expect(r.ok && r.migratedFrom).toBeNull();
  });
  it("保存した JSON を読み直すと同じ", () => {
    const { config } = mergeConfig({ conflict: "bump", naming: { fileName: "{comp}" } as never });
    const r = parseConfigLayer(serializeConfig(diffFromDefaults(config)));
    if (!r.ok) throw new Error(r.error);
    expect(mergeConfig(r.layer).config).toEqual(config);
  });
});

describe("diffLayer (層ごとの差分保存)", () => {
  it("下の層と違う項目だけ", () => {
    const common = mergeConfig({ conflict: "bump" }).config;
    const edited = { ...common, naming: { ...common.naming, fileName: "{comp}_P" }, autoApply: false };
    expect(diffLayer(edited, common)).toEqual({ naming: { fileName: "{comp}_P" }, autoApply: false });
  });
  it("差分を重ねると元に戻る", () => {
    const commonLayer = { conflict: "bump" as const, output: { ignoreFolders: ["x"] } };
    const common = mergeConfig(commonLayer).config;
    const edited = { ...common, output: { ...common.output, root: "E:\\R" }, presets: [...common.presets, preset("a"), preset("b")] };
    const projectLayer = diffLayer(edited, common);
    expect(mergeConfig(commonLayer, projectLayer).config).toEqual(edited);
  });
  it("プリセットは変わったもの・増えたものだけ", () => {
    const common = mergeConfig({ presets: [preset("master"), preset("x")] }).config;
    const edited = { ...common, presets: [preset("master"), { ...preset("x"), name: "X2" }, preset("y")] };
    expect(diffLayer(edited, common).presets?.map((p) => p.id)).toEqual(["x", "y"]);
  });
  it("同じなら空", () => expect(diffLayer(DEFAULT_CONFIG, DEFAULT_CONFIG)).toEqual({}));
});

describe("保存場所", () => {
  it("プロジェクト基本名", () => {
    expect(projectBaseName("D:\\Works\\CM_A\\ae\\CM_A_v003.aep")).toBe("CM_A");
    expect(projectBaseName("D:\\Works\\CM_A\\ae\\CM_A_v004.aep")).toBe("CM_A");
    expect(projectBaseName("CM_A-v2.aep")).toBe("CM_A");
    expect(projectBaseName("CM_A_12.aep")).toBe("CM_A");
    expect(projectBaseName("CM_A.aep")).toBe("CM_A");
  });
  it("除去パターンは変更できる", () => expect(projectBaseName("CM_A_r3.aep", ["_r\\d+$"])).toBe("CM_A"));
  it("CM_A.rbm.json を両方のバージョンが使う", () => {
    expect(projectConfigPath("D:\\Works\\CM_A\\ae\\CM_A_v003.aep")).toBe("D:\\Works\\CM_A\\ae\\CM_A.rbm.json");
    expect(projectConfigPath("D:\\Works\\CM_A\\ae\\CM_A_v004.aep")).toBe("D:\\Works\\CM_A\\ae\\CM_A.rbm.json");
  });
  it("共通設定", () => expect(commonConfigPath("C:\\Users\\me\\AppData\\Roaming")).toBe("C:\\Users\\me\\AppData\\Roaming\\SqRenderBatchManager\\config.json"));
  it("この設定を使っている .aep", () => {
    expect(aepsSharingConfig("D:\\x\\CM_A_v004.aep", ["CM_A_v003.aep", "CM_A_v004.aep", "CM_B_v001.aep", "CM_A.rbm.json"])).toEqual([
      "CM_A_v003.aep",
      "CM_A_v004.aep",
    ]);
  });
});
