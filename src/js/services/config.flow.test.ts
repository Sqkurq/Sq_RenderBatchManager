// P5: 設定の 3 層保存 (10章) をコントローラ経由で確かめる
import { describe, expect, it } from "vitest";
import { MockAdapter } from "../host/MockAdapter";
import { Controller } from "./controller";
import { MemoryFileStore } from "./fileStore";

const COMMON = "C:\\Users\\mock\\AppData\\Roaming\\AERenderBatchManager\\config.json";

const setup = async (aep: string | null = "D:\\Works\\CM_A\\ae\\CM_A_v003.aep") => {
  const host = new MockAdapter();
  host.aepPath = aep;
  const files = new MemoryFileStore();
  const ctrl = new Controller(host, files);
  await ctrl.start();
  return { host, files, ctrl };
};

describe("設定の保存", () => {
  it("最初は共通設定で動く", async () => {
    const s = await setup();
    expect(s.ctrl.getState().loaded.source).toBe("common");
  });

  it("変更は 0.5 秒後に読み込み元 (共通設定) へ、既定値との差分だけ保存", async () => {
    const s = await setup();
    s.ctrl.updateConfig({ ...s.ctrl.config, conflict: "bump" });
    expect(await s.files.readText(COMMON)).toBeNull();
    await s.ctrl.configStore.flush();
    expect(JSON.parse((await s.files.readText(COMMON))!)).toEqual({ conflict: "bump", schemaVersion: 1 });
  });

  it("「このプロジェクトだけに保存」は CM_A.rbm.json (共通設定との差分)", async () => {
    const s = await setup();
    await s.files.writeText(COMMON, JSON.stringify({ schemaVersion: 1, conflict: "bump" }));
    await s.ctrl.reloadConfig();
    s.ctrl.updateConfig({ ...s.ctrl.config, naming: { ...s.ctrl.config.naming, fileName: "{project}_{comp}_{version}" } });
    await s.ctrl.saveConfigTo("project");
    const proj = JSON.parse((await s.files.readText("D:\\Works\\CM_A\\ae\\CM_A.rbm.json"))!);
    expect(proj).toEqual({ naming: { fileName: "{project}_{comp}_{version}" }, schemaVersion: 1 });
    expect(s.ctrl.getState().loaded.source).toBe("project");
    expect(s.ctrl.config.conflict).toBe("bump");
    // 共通設定は書き換えない
    await s.ctrl.configStore.flush();
    expect(JSON.parse((await s.files.readText(COMMON))!)).toEqual({ schemaVersion: 1, conflict: "bump" });
  });

  it("別名保存 (v004) しても同じ CM_A.rbm.json を使う", async () => {
    const s = await setup();
    await s.files.writeText("D:\\Works\\CM_A\\ae\\CM_A.rbm.json", JSON.stringify({ schemaVersion: 1, naming: { fileName: "{comp}_proj" } }));
    s.host.aepPath = "D:\\Works\\CM_A\\ae\\CM_A_v004.aep";
    await s.ctrl.onProjectChanged(s.host.aepPath, true);
    expect(s.ctrl.getState().loaded.source).toBe("project");
    expect(s.ctrl.config.naming.fileName).toBe("{comp}_proj");
  });

  it("プロジェクトを切り替えると設定が切り替わる", async () => {
    const s = await setup();
    await s.files.writeText("D:\\Works\\CM_A\\ae\\CM_A.rbm.json", JSON.stringify({ schemaVersion: 1, conflict: "overwrite" }));
    await s.ctrl.reloadConfig();
    expect(s.ctrl.config.conflict).toBe("overwrite");
    await s.ctrl.onProjectChanged("E:\\CM_B\\CM_B_v001.aep", true);
    expect(s.ctrl.getState().loaded.source).toBe("common");
    expect(s.ctrl.config.conflict).toBe("warn");
  });

  it("未保存のプロジェクトは設定ファイルを作らない", async () => {
    const s = await setup(null);
    await s.ctrl.saveConfigTo("project");
    expect(s.files.files.size).toBe(0);
    expect(s.ctrl.log.list().some((e) => e.message.includes("未保存"))).toBe(true);
  });

  it("壊れた設定ファイルは既定値で動き、エラーをログに出す", async () => {
    const s = await setup();
    await s.files.writeText("D:\\Works\\CM_A\\ae\\CM_A.rbm.json", "{ broken");
    await s.ctrl.reloadConfig();
    expect(s.ctrl.getState().loaded.source).toBe("common");
    expect(s.ctrl.log.list().some((e) => e.level === "error" && e.message.includes("CM_A.rbm.json"))).toBe(true);
  });

  it("形式が不正な間は保存しない", async () => {
    const s = await setup();
    s.ctrl.updateConfig({ ...s.ctrl.config, pollIntervalMs: 10 });
    await s.ctrl.configStore.flush();
    expect(await s.files.readText(COMMON)).toBeNull();
    expect(s.ctrl.getState().configErrors.length).toBeGreaterThan(0);
  });

  it("JSON の書き出しと読み込み", async () => {
    const s = await setup();
    s.ctrl.updateConfig({ ...s.ctrl.config, naming: { ...s.ctrl.config.naming, customTokens: [{ name: "client", type: "fixed", value: "ABC" }] } });
    await s.ctrl.exportConfig("D:\\share\\rbm.json");
    const t = await setup();
    await t.files.writeText("D:\\share\\rbm.json", (await s.files.readText("D:\\share\\rbm.json"))!);
    await t.ctrl.importConfig("D:\\share\\rbm.json");
    expect(t.ctrl.config.naming.customTokens).toEqual([{ name: "client", type: "fixed", value: "ABC" }]);
  });

  it("この設定を使っている .aep を表示する", async () => {
    const s = await setup();
    await s.files.writeText("D:\\Works\\CM_A\\ae\\CM_A.rbm.json", JSON.stringify({ schemaVersion: 1 }));
    await s.files.writeText("D:\\Works\\CM_A\\ae\\CM_A_v003.aep", "");
    await s.files.writeText("D:\\Works\\CM_A\\ae\\CM_A_v004.aep", "");
    await s.files.writeText("D:\\Works\\CM_A\\ae\\CM_B_v001.aep", "");
    await s.ctrl.reloadConfig();
    expect(s.ctrl.getState().loaded.sharingAeps.map((x) => x.toLowerCase())).toEqual(["cm_a_v003.aep", "cm_a_v004.aep"]);
  });
});
