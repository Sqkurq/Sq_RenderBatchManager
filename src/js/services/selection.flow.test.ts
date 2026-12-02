// チェックした行への適用・まとめてのバージョン変更・新しいアイテムだけへの自動適用 (MockAdapter を使う)
import { describe, expect, it } from "vitest";
import { mergeConfig, parseConfigLayer } from "../core/config";
import { makeConfig } from "../core/testUtils";
import type { Preset, RbmConfig } from "../core/types";
import { MockAdapter } from "../host/MockAdapter";
import { Controller } from "./controller";
import { MemoryFileStore } from "./fileStore";

const master: Preset = {
  id: "master",
  name: "Master",
  renderSettingsTemplate: "Best Settings",
  renderSettingsOverrides: {},
  outputModules: [{ label: "master", template: "RBM_ProRes422HQ", fileName: "" }],
};
const preview: Preset = { ...master, id: "prev", name: "Preview", outputModules: [{ label: "p", template: "RBM_H264_Preview", fileName: "{comp}_prev" }] };
const DIR = "D:\\Works\\ProjectA\\ae\\Render";

const setup = async (cfg: Partial<RbmConfig> = {}) => {
  const host = new MockAdapter();
  const files = new MemoryFileStore();
  const ctrl = new Controller(host, files);
  await ctrl.start();
  ctrl.updateConfig(makeConfig({ presets: [master, preview], ...cfg }), "common");
  return { host, files, ctrl };
};
const rowOf = (ctrl: Controller, name: string) => ctrl.getState().rows.find((r) => r.item.compName === name)!;
const applyCalls = (host: MockAdapter) => host.calls.filter((c) => c.startsWith("apply"));

describe("新しく入ったアイテムだけに自動で適用", () => {
  it("開いた時点のアイテムはそのまま、後から入ったものにだけプルダウンのプリセットを適用する", async () => {
    const s = await setup();
    s.host.enqueue(s.host.addComp({ name: "Old" }));
    await s.ctrl.refresh(true);
    s.ctrl.setPreset("prev");
    s.host.enqueue(s.host.addComp({ name: "New" }));
    await s.ctrl.onQueueChanged();
    expect(s.host.items[0].oms[0].path).toBe("");
    expect(s.host.items[1].oms[0].path).toBe(`${DIR}\\New_prev.mp4`);
    expect(rowOf(s.ctrl, "Old").state).toBe("pending");
    expect(rowOf(s.ctrl, "New").state).toBe("applied");
  });

  it("ボタン操作の読み直しで見つけた新しいアイテムも、その操作のあとに適用する", async () => {
    const s = await setup();
    s.host.enqueue(s.host.addComp({ name: "A" }));
    await s.ctrl.onQueueChanged();
    // 指紋の確認より先に、別の行のバージョン操作で読み直した
    s.host.enqueue(s.host.addComp({ name: "B" }));
    await s.ctrl.setVersion(rowOf(s.ctrl, "A").key, { delta: 1 });
    expect(rowOf(s.ctrl, "A").version).toBe(1);
    expect(rowOf(s.ctrl, "B").state).toBe("applied");
    expect(s.ctrl.hasPendingNew()).toBe(false);
  });

  it("レンダリング中に入ったものは、終わってから適用する", async () => {
    const s = await setup();
    await s.ctrl.refresh(true);
    s.host.rendering = true;
    s.host.enqueue(s.host.addComp({ name: "R" }));
    await s.ctrl.refresh();
    s.ctrl.onRenderingChanged(true);
    await s.ctrl.onQueueChanged();
    expect(s.host.items[0].oms[0].path).toBe("");
    expect(s.ctrl.hasPendingNew()).toBe(true);
    s.host.rendering = false;
    s.ctrl.onRenderingChanged(false);
    await s.ctrl.onQueueChanged();
    expect(s.host.items[0].oms[0].path).toBe(`${DIR}\\R_v00.mov`);
  });

  it("以前の設定ファイルの autoApply は読み込めて、無視される", () => {
    const r = parseConfigLayer({ schemaVersion: 1, autoApply: false });
    expect(r.ok).toBe(true);
    const m = mergeConfig(r.ok ? r.layer : {});
    expect(m.errors).toEqual([]);
    expect("autoApply" in m.config).toBe(false);
  });
});

describe("チェックした行に適用", () => {
  it("チェックした行だけに適用し、適用後もチェックが残る", async () => {
    const s = await setup();
    for (const n of ["A", "B", "C", "D"]) s.host.enqueue(s.host.addComp({ name: n }));
    await s.ctrl.refresh(true);
    s.ctrl.toggleSelection(rowOf(s.ctrl, "A").key);
    s.ctrl.toggleSelection(rowOf(s.ctrl, "C").key);
    await s.ctrl.applySelected();
    expect(s.host.items.map((i) => i.oms[0].path !== "")).toEqual([true, false, true, false]);
    expect(applyCalls(s.host)).toEqual(["apply:2"]);
    // 出力パスが変わってキーが変わっても、同じ行のチェックが残る
    const sel = s.ctrl.getState().selection;
    expect(sel).toEqual([rowOf(s.ctrl, "A").key, rowOf(s.ctrl, "C").key]);
  });

  it("チェックがなければ何もしない", async () => {
    const s = await setup();
    s.host.enqueue(s.host.addComp({ name: "A" }));
    await s.ctrl.refresh(true);
    expect(await s.ctrl.applySelected()).toEqual([]);
    expect(applyCalls(s.host)).toEqual([]);
  });

  it("すべて選ぶ / 範囲で選ぶ", async () => {
    const s = await setup();
    for (const n of ["A", "B", "C", "D"]) s.host.enqueue(s.host.addComp({ name: n }));
    await s.ctrl.refresh(true);
    s.ctrl.selectRange(rowOf(s.ctrl, "B").key, rowOf(s.ctrl, "D").key);
    expect(s.ctrl.getState().selection).toHaveLength(3);
    s.ctrl.selectAll(true);
    expect(s.ctrl.getState().selection).toHaveLength(4);
    s.ctrl.selectAll(false);
    expect(s.ctrl.getState().selection).toEqual([]);
  });

  it("詳細は複数同時に開け、適用で出力先が変わっても開いたまま", async () => {
    const s = await setup();
    for (const n of ["A", "B"]) s.host.enqueue(s.host.addComp({ name: n }));
    await s.ctrl.refresh(true);
    s.ctrl.toggleExpanded(rowOf(s.ctrl, "A").key);
    s.ctrl.toggleExpanded(rowOf(s.ctrl, "B").key);
    await s.ctrl.apply();
    expect(s.ctrl.getState().expanded).toEqual([rowOf(s.ctrl, "A").key, rowOf(s.ctrl, "B").key]);
    s.ctrl.toggleExpanded(rowOf(s.ctrl, "A").key);
    expect(s.ctrl.getState().expanded).toEqual([rowOf(s.ctrl, "B").key]);
  });
});

describe("バージョンをまとめて変える", () => {
  it("4 つを V02 に揃える: 取り消しは 1 回、適用済みは v02 で設定し直す", async () => {
    const s = await setup();
    for (const n of ["A", "B", "C", "D"]) s.host.enqueue(s.host.addComp({ name: n }));
    await s.ctrl.onQueueChanged();
    await s.ctrl.refresh(true);
    s.host.enqueue(s.host.addComp({ name: "E" }));
    await s.ctrl.apply();
    const undo0 = s.host.undoGroups;
    s.ctrl.selectAll(true);
    await s.ctrl.setVersions(s.ctrl.getState().selection, { set: 2 });
    expect(s.host.undoGroups - undo0).toBe(1 + 1); // コメント 1 回 + 設定し直し 1 回
    expect(s.ctrl.getState().rows.map((r) => r.version)).toEqual([2, 2, 2, 2, 2]);
    expect(s.host.items.map((i) => i.oms[0].path)).toEqual(["A", "B", "C", "D", "E"].map((n) => `${DIR}\\${n}_v02.mov`));
    expect(s.host.comps.map((c) => c.comment)).toEqual(Array(5).fill("[rbm v02]"));
  });

  it("まとめて +1: 同じコンポが 2 行あっても 1 回だけ上げ、両方の行を設定し直す", async () => {
    const s = await setup();
    const a = s.host.addComp({ name: "A" });
    s.host.enqueue(a);
    await s.ctrl.onQueueChanged();
    s.ctrl.setPreset("prev");
    s.host.enqueue(a);
    await s.ctrl.onQueueChanged();
    s.ctrl.selectAll(true);
    await s.ctrl.setVersions(s.ctrl.getState().selection, { delta: 1 });
    expect(a.comment).toBe("[rbm v01]");
    expect(s.host.items.map((i) => i.oms[0].path)).toEqual([`${DIR}\\A_v01.mov`, `${DIR}\\A_prev.mp4`]);
  });

  it("書き出し済みの行は変えない", async () => {
    const s = await setup();
    const a = s.host.addComp({ name: "A" });
    const b = s.host.addComp({ name: "B" });
    s.host.enqueue(a);
    s.host.enqueue(b);
    await s.ctrl.onQueueChanged();
    await s.ctrl.refresh(true);
    s.host.items[0].status = "DONE";
    await s.ctrl.refresh();
    s.ctrl.selectAll(true);
    await s.ctrl.setVersions(s.ctrl.getState().selection, { set: 5 });
    expect(a.comment).toBe("[rbm v00]");
    expect(b.comment).toBe("[rbm v05]");
  });
});
