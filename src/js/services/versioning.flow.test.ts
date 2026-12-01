// P4: バージョン運用の流れ (AE の代わりに MockAdapter を使う)
import { describe, expect, it } from "vitest";
import { makeConfig } from "../core/testUtils";
import type { Preset, RbmConfig } from "../core/types";
import { MockAdapter } from "../host/MockAdapter";
import { Controller } from "./controller";
import { MemoryFileStore } from "./fileStore";

const preset: Preset = {
  id: "master",
  name: "Master",
  renderSettingsTemplate: "Best Settings",
  renderSettingsOverrides: {},
  outputModules: [{ label: "master", template: "RBM_ProRes422HQ", fileName: "" }],
};
const DIR = "D:\\Works\\ProjectA\\ae\\Render";

const setup = async (cfg: Partial<RbmConfig> = {}) => {
  const host = new MockAdapter();
  const files = new MemoryFileStore();
  const ctrl = new Controller(host, files);
  await ctrl.start();
  ctrl.updateConfig(makeConfig({ presets: [preset], ...cfg }), "common");
  /** ポーリング 1 回ぶん (指紋が変わったとき) */
  const poll = () => ctrl.onQueueChanged();
  /** 書き出しをまねる: QUEUED を DONE にし、出力ファイルを作る */
  const render = async (result: "DONE" | "USER_STOPPED" = "DONE") => {
    for (const it of host.items) if (it.render && it.status === "QUEUED" && result === "DONE") for (const o of it.oms) files.addFile(o.path);
    host.renderAll(result);
    await poll();
  };
  return { host, files, ctrl, poll, render };
};

describe("バージョン運用", () => {
  it("v00 から始め、レンダリング成功で +1 し last を残す", async () => {
    const s = await setup();
    const comp = s.host.addComp({ name: "SC01", comment: "メモ" });
    s.host.enqueue(comp);
    await s.poll();
    expect(comp.comment).toBe("メモ [rbm v00]");
    await s.render();
    expect(comp.comment).toMatch(/^メモ \[rbm v01 last=v00@\d{8}\]$/);
    expect(s.ctrl.getState().rows[0].state).toBe("done");
  });

  it("中止・失敗では変えない (次も同じバージョンで上書き)", async () => {
    const s = await setup();
    const comp = s.host.addComp({ name: "SC01" });
    s.host.enqueue(comp);
    await s.poll();
    await s.render("USER_STOPPED");
    expect(comp.comment).toBe("[rbm v00]");
  });

  it("同じコンポを 3 回書き出すと v00〜v02 が残る", async () => {
    const s = await setup();
    const comp = s.host.addComp({ name: "SC01_C010", folders: ["01_Shots"] });
    for (let i = 0; i < 3; i++) {
      s.host.enqueue(comp);
      await s.poll();
      await s.render();
    }
    const files = s.files.added.filter((f) => f.includes("SC01_C010"));
    expect(files).toEqual([`${DIR}\\01_Shots\\SC01_C010_v00.mov`, `${DIR}\\01_Shots\\SC01_C010_v01.mov`, `${DIR}\\01_Shots\\SC01_C010_v02.mov`]);
    expect(comp.comment).toMatch(/^\[rbm v03 last=v02@/);
  });

  it("v001 から始める設定 (開始番号 1、3 桁) なら v001〜v003", async () => {
    const s = await setup({ version: { ...makeConfig().version, start: 1, format: "v{num:3}" } });
    const comp = s.host.addComp({ name: "X" });
    for (let i = 0; i < 3; i++) {
      s.host.enqueue(comp);
      await s.poll();
      await s.render();
    }
    expect(s.files.added).toEqual([`${DIR}\\X_v001.mov`, `${DIR}\\X_v002.mov`, `${DIR}\\X_v003.mov`]);
  });

  it("同じコンポが複数アイテムでも、完了時の +1 は 1 回", async () => {
    const s = await setup({
      presets: [
        { ...preset, outputModules: [{ label: "a", template: "RBM_ProRes422HQ", fileName: "" }] },
        { ...preset, id: "prev", name: "Preview", outputModules: [{ label: "p", template: "RBM_H264_Preview", fileName: "" }] },
      ],
    });
    const comp = s.host.addComp({ name: "D" });
    s.host.enqueue(comp);
    await s.poll();
    s.ctrl.setPreset("prev");
    s.host.enqueue(comp);
    await s.poll();
    expect(s.host.items.map((i) => i.oms[0].path)).toEqual([`${DIR}\\D_v00.mov`, `${DIR}\\D_v00.mp4`]);
    await s.render();
    expect(comp.comment).toMatch(/^\[rbm v01 last=v00@/);
  });

  it("コメント欄を手で v010 にしたら次は v010 で書き出される", async () => {
    const s = await setup();
    const comp = s.host.addComp({ name: "M", comment: "[rbm v03]" });
    comp.comment = "[rbm v010]";
    s.host.enqueue(comp);
    await s.poll();
    expect(s.host.items[0].oms[0].path).toBe(`${DIR}\\M_v10.mov`);
  });

  it("レンダリング待ちの間に手で書き換えたら、その値を残す", async () => {
    const s = await setup();
    const comp = s.host.addComp({ name: "M" });
    s.host.enqueue(comp);
    await s.poll();
    comp.comment = "[rbm v20]";
    await s.render();
    expect(comp.comment).toMatch(/^\[rbm v20 last=v00@/);
  });

  it("タグがなければ出力先を走査して最大 +1", async () => {
    const s = await setup();
    s.files.addFile(`${DIR}\\S_v05.mov`);
    const comp = s.host.addComp({ name: "S" });
    s.host.enqueue(comp);
    await s.poll();
    expect(s.host.items[0].oms[0].path).toBe(`${DIR}\\S_v06.mov`);
    expect(comp.comment).toBe("[rbm v06]");
  });

  it("パネルから +1 / −1 / 直接入力し、適用済みならパスも変わる", async () => {
    const s = await setup();
    const comp = s.host.addComp({ name: "P" });
    s.host.enqueue(comp);
    await s.poll();
    const key = () => s.ctrl.getState().rows[0].key;
    await s.ctrl.setVersion(key(), { delta: 1 });
    expect(comp.comment).toBe("[rbm v01]");
    expect(s.host.items[0].oms[0].path).toBe(`${DIR}\\P_v01.mov`);
    await s.ctrl.setVersion(key(), { delta: -1 });
    expect(comp.comment).toBe("[rbm v00]");
    await s.ctrl.setVersion(key(), { set: 12 });
    expect(comp.comment).toBe("[rbm v12]");
    expect(s.host.items[0].oms[0].path).toBe(`${DIR}\\P_v12.mov`);
    expect(s.ctrl.getState().rows[0].version).toBe(12);
  });

  it("壊れたタグは書き換えずに警告", async () => {
    const s = await setup();
    const comp = s.host.addComp({ name: "B", comment: "[rbm v1 ???]" });
    s.host.enqueue(comp);
    await s.poll();
    expect(comp.comment).toBe("[rbm v1 ???]");
    expect(s.ctrl.getState().rows[0].state).toBe("error");
  });

  it("再起動後: ルールに一致するアイテムを管理対象として復元し、完了で +1", async () => {
    const s = await setup();
    const comp = s.host.addComp({ name: "R" });
    s.host.enqueue(comp);
    await s.poll();
    // パネルを開き直す
    const ctrl2 = new Controller(s.host, s.files);
    await ctrl2.start();
    ctrl2.updateConfig(s.ctrl.config, "common");
    await ctrl2.refresh(true);
    expect(ctrl2.getState().rows[0].managed).toBe(true);
    expect(ctrl2.getState().rows[0].version).toBe(0);
    s.files.addFile(s.host.items[0].oms[0].path);
    s.host.renderAll();
    await ctrl2.onQueueChanged();
    expect(comp.comment).toMatch(/^\[rbm v01 last=v00@/);
  });

  it("増やすタイミングがキュー投入時なら、完了時には増やさない", async () => {
    const s = await setup({ version: { ...makeConfig().version, bumpOn: "apply" } });
    const comp = s.host.addComp({ name: "Q" });
    s.host.enqueue(comp);
    await s.poll();
    expect(comp.comment).toBe("[rbm v01]");
    await s.render();
    expect(comp.comment).toBe("[rbm v01]");
  });

  it("出力先に同名ファイル (手で番号を戻した場合): 既定は警告して保留", async () => {
    const s = await setup();
    s.files.addFile(`${DIR}\\W_v02.mov`);
    const comp = s.host.addComp({ name: "W", comment: "[rbm v02]" });
    s.host.enqueue(comp);
    await s.poll();
    expect(s.ctrl.getState().rows[0].state).toBe("conflict");
    expect(s.host.items[0].render).toBe(false);
  });
});
