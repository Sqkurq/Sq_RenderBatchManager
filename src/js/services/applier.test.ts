import { describe, expect, it } from "vitest";
import { parseComment } from "../core/commentTag";
import type { PlanEnv } from "../core/plan";
import { makeConfig } from "../core/testUtils";
import type { Preset, QueueItemSnapshot, RbmConfig } from "../core/types";
import { MockAdapter } from "../host/MockAdapter";
import { applyToItems } from "./applier";
import { FolderCache } from "./folderCache";
import { MemoryFileStore } from "./fileStore";
import { Logger } from "./logger";

const preset = (template: string, extra: Partial<Preset> = {}): Preset => ({
  id: "master",
  name: "Master",
  renderSettingsTemplate: "Best Settings",
  renderSettingsOverrides: {},
  outputModules: [{ label: "master", template, fileName: "" }],
  ...extra,
});

const setup = (cfg: Partial<RbmConfig> = {}) => {
  const host = new MockAdapter();
  const files = new MemoryFileStore();
  const log = new Logger();
  const config = makeConfig({ presets: [preset("RBM_ProRes422HQ")], ...cfg });
  const env: PlanEnv = { config, selectedPresetId: "master", aepPath: host.aepPath, now: new Date(2026, 11, 1), userName: "me", templateInfo: {} };
  const folders = new FolderCache();
  const snapshot = async (): Promise<QueueItemSnapshot[]> => {
    const s = (await host.getQueueSnapshot(folders.knownIds())).data;
    folders.add(s.folders);
    return s.items.map((r) => folders.toSnapshot(r, s.rootId));
  };
  const apply = async (items?: QueueItemSnapshot[]) => {
    const queue = await snapshot();
    return applyToItems(items ?? queue, { host, files, log, env, queue, sleep: async () => {} });
  };
  return { host, files, log, env, snapshot, apply };
};

const DIR = "D:\\Works\\ProjectA\\ae\\Render";

describe("applyToItems (すべてに適用)", () => {
  it("3階層のフォルダのコンポが同じ階層に出力され、コーデックとバージョンタグが入る", async () => {
    const s = setup();
    s.host.enqueue(s.host.addComp({ name: "SC01_C010", folders: ["01_Shots", "SC01", "Final"] }));
    const [o] = await s.apply();
    expect(o.state).toBe("applied");
    expect(o.paths).toEqual([`${DIR}\\01_Shots\\SC01\\Final\\SC01_C010_v00.mov`]);
    expect(s.host.items[0].oms[0].template).toBe("RBM_ProRes422HQ");
    expect(s.host.comps[0].comment).toBe("[rbm v00]");
    expect(await s.files.exists(`${DIR}\\01_Shots\\SC01\\Final`)).toBe(true);
  });

  it("コメント欄の既存メモは残し、v010 ならそのまま使う", async () => {
    const s = setup();
    s.host.enqueue(s.host.addComp({ name: "A", comment: "修正済み [rbm v010]" }));
    const [o] = await s.apply();
    expect(o.paths[0]).toMatch(/A_v10\.mov$/);
    // 変える必要がなければ書き換えない
    expect(s.host.comps[0].comment).toBe("修正済み [rbm v010]");
  });

  it("10 個まとめて 1 回の呼び出し (1 つの取り消し単位)", async () => {
    const s = setup();
    for (let i = 0; i < 10; i++) s.host.enqueue(s.host.addComp({ name: `C${i}` }));
    const out = await s.apply();
    expect(out.every((o) => o.state === "applied")).toBe(true);
    expect(s.host.calls.filter((c) => c.startsWith("apply"))).toEqual(["apply:10"]);
    expect(s.host.undoGroups).toBe(1);
  });

  it("20 件ごとに区切る", async () => {
    const s = setup();
    for (let i = 0; i < 45; i++) s.host.enqueue(s.host.addComp({ name: `C${i}` }));
    await s.apply();
    expect(s.host.calls.filter((c) => c.startsWith("apply"))).toEqual(["apply:20", "apply:20", "apply:5"]);
  });

  it("連番はコンポ名フォルダの中に [####] 付きで出す", async () => {
    const s = setup({ presets: [preset("RBM_PNG_Seq")] });
    s.host.enqueue(s.host.addComp({ name: "S", folders: ["F"] }));
    const [o] = await s.apply();
    expect(o.paths[0]).toBe(`${DIR}\\F\\S\\S_v00_[####].png`);
    expect(s.env.templateInfo.RBM_PNG_Seq).toEqual({ ext: "png", format: "PNG Sequence", isSequence: true });
  });

  it("タグがなければ出力先を走査して最大 +1 から始める", async () => {
    const s = setup();
    s.files.addFile(`${DIR}\\X_v03.mov`);
    s.files.addFile(`${DIR}\\X_v07.mov`);
    s.host.enqueue(s.host.addComp({ name: "X" }));
    const [o] = await s.apply();
    expect(o.version).toBe(8);
    expect(s.host.comps[0].comment).toBe("[rbm v08]");
  });

  it("同じコンポが複数あれば同じバージョンで、タグは 1 回だけ書く", async () => {
    const s = setup({ presets: [preset("RBM_ProRes422HQ"), { ...preset("RBM_H264_Preview"), id: "prev", name: "Preview" }] });
    const c = s.host.addComp({ name: "D" });
    s.host.enqueue(c);
    s.host.enqueue(c);
    const items = await s.snapshot();
    s.env.selectedPresetId = "master";
    const out = await applyToItems(items, { host: s.host, files: s.files, log: s.log, env: s.env, queue: items, sleep: async () => {} });
    expect(out.map((o) => o.version)).toEqual([0, 0]);
    // 同じプリセットなので同じパス → 後のものは衝突
    expect(out.map((o) => o.state)).toEqual(["applied", "conflict"]);
    expect(s.host.comps[0].comment).toBe("[rbm v00]");
  });

  it("出力先に同名ファイル: 既定は警告して保留 (チェックを外す)", async () => {
    const s = setup();
    s.host.enqueue(s.host.addComp({ name: "E", comment: "[rbm v02]" }));
    s.files.addFile(`${DIR}\\E_v02.mov`);
    const [o] = await s.apply();
    expect(o.state).toBe("conflict");
    expect(s.host.items[0].render).toBe(false);
  });

  it("同名ファイル + bump: 空いている番号まで上げ、タグも合わせる", async () => {
    const s = setup({ conflict: "bump" });
    s.host.enqueue(s.host.addComp({ name: "E", comment: "[rbm v02]" }));
    s.files.addFile(`${DIR}\\E_v02.mov`);
    s.files.addFile(`${DIR}\\E_v03.mov`);
    // 2 回目以降は拡張子が分かっているので適用前に確認できる
    s.env.templateInfo.RBM_ProRes422HQ = { ext: "mov", format: "QuickTime", isSequence: false };
    const [o] = await s.apply();
    expect(o.state).toBe("applied");
    expect(o.version).toBe(4);
    expect(o.paths[0]).toMatch(/E_v04\.mov$/);
    expect(s.host.comps[0].comment).toBe("[rbm v04]");
  });

  it("同名ファイル + bump (拡張子が未知): 適用後に確認して設定し直す", async () => {
    const s = setup({ conflict: "bump" });
    s.host.enqueue(s.host.addComp({ name: "E", comment: "[rbm v02]" }));
    s.files.addFile(`${DIR}\\E_v02.mov`);
    const [o] = await s.apply();
    expect(o.version).toBe(3);
    expect(o.paths[0]).toMatch(/E_v03\.mov$/);
    const t = parseComment(s.host.comps[0].comment);
    expect(t.kind === "ok" && t.tag.version).toBe(3);
  });

  it("overwrite はそのまま", async () => {
    const s = setup({ conflict: "overwrite" });
    s.host.enqueue(s.host.addComp({ name: "E", comment: "[rbm v02]" }));
    s.files.addFile(`${DIR}\\E_v02.mov`);
    const [o] = await s.apply();
    expect(o.state).toBe("applied");
  });

  it("未保存プロジェクトは保留", async () => {
    const s = setup();
    s.env.aepPath = null;
    s.host.enqueue(s.host.addComp({ name: "U" }));
    const [o] = await s.apply();
    expect(o.state).toBe("hold");
    expect(s.host.calls.some((c) => c.startsWith("apply"))).toBe(false);
  });

  it("テンプレート未登録はエラー", async () => {
    const s = setup({ presets: [preset("NoSuchTemplate")] });
    s.host.enqueue(s.host.addComp({ name: "T" }));
    const [o] = await s.apply();
    expect(o.state).toBe("error");
    expect(o.message).toContain("NoSuchTemplate");
    // F-13: エラーはログにも出す
    expect(s.log.list().some((e) => e.level === "error" && e.message.includes("T:") && e.message.includes("NoSuchTemplate"))).toBe(true);
  });

  it("壊れたタグはエラーで書き換えない", async () => {
    const s = setup();
    s.host.enqueue(s.host.addComp({ name: "B", comment: "[rbm oops]" }));
    const [o] = await s.apply();
    expect(o.state).toBe("error");
    expect(s.host.comps[0].comment).toBe("[rbm oops]");
    expect(s.log.list().some((e) => e.level === "error" && e.message.startsWith("B:"))).toBe(true);
  });

  it("存在しないトークンは適用を止める", async () => {
    const s = setup({ naming: { ...makeConfig().naming, fileName: "{comp}_{nope}" } });
    s.host.enqueue(s.host.addComp({ name: "N" }));
    const [o] = await s.apply();
    expect(o.state).toBe("error");
    expect(s.host.calls.some((c) => c.startsWith("apply"))).toBe(false);
  });

  it("複数 OM (F-09): それぞれのファイル名テンプレート", async () => {
    const p: Preset = {
      id: "mp",
      name: "Master+Preview",
      renderSettingsTemplate: "Best Settings",
      renderSettingsOverrides: {},
      outputModules: [
        { label: "master", template: "RBM_ProRes422HQ", fileName: "{comp}_{version}_{omLabel}" },
        { label: "preview", template: "RBM_H264_Preview", fileName: "{comp}_{version}_{omLabel}" },
      ],
    };
    const s = setup({ presets: [p], defaultPreset: "mp" });
    s.env.selectedPresetId = "mp";
    s.host.enqueue(s.host.addComp({ name: "M" }));
    const [o] = await s.apply();
    expect(o.paths).toEqual([`${DIR}\\M_v00_master.mov`, `${DIR}\\M_v00_preview.mp4`]);
  });

  it("コンポ別上書き (F-10): preset= と name=", async () => {
    const s = setup({ presets: [preset("RBM_ProRes422HQ"), { ...preset("RBM_H264_Preview"), id: "preview", name: "Preview" }] });
    s.host.enqueue(s.host.addComp({ name: "P", comment: '[rbm v1 preset=Preview name="{comp}_check_{version}"]' }));
    const [o] = await s.apply();
    expect(o.presetId).toBe("preview");
    expect(o.paths[0]).toBe(`${DIR}\\P_check_v01.mp4`);
  });

  it("増やすタイミングがキュー投入時なら、適用直後に +1", async () => {
    const s = setup({ version: { ...makeConfig().version, bumpOn: "apply" } });
    s.host.enqueue(s.host.addComp({ name: "Q", comment: "[rbm v05]" }));
    const [o] = await s.apply();
    expect(o.paths[0]).toMatch(/Q_v05\.mov$/);
    expect(s.host.comps[0].comment).toBe("[rbm v06]");
  });

  it("AE標準プロパティは AE が展開する", async () => {
    const s = setup({ naming: { ...makeConfig().naming, fileName: "[compName]_{version}_[width]" } });
    s.host.enqueue(s.host.addComp({ name: "AEP" }));
    const [o] = await s.apply();
    expect(o.paths[0]).toBe(`${DIR}\\AEP_v00_1920.mov`);
  });
});
