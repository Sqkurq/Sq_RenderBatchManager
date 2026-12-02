// README・紹介用スクリーンショットのためのデモ場面 (ブラウザ表示のみ。AE では使わない)
// URL に ?showcase を付けると、架空のプロジェクトで「適用済み・完了・衝突・エラー・未適用」が並ぶ状態を作る。
// ?tab=queue|presets|settings|log で最初に開くタブを選ぶ。実在のパスやユーザー名は出さない。
import { DEFAULT_CONFIG } from "../core/config";
import type { RbmConfig } from "../core/types";
import { MockAdapter } from "../host/MockAdapter";
import type { Controller } from "../services/controller";
import { MemoryFileStore } from "../services/fileStore";

/** 画面に出る AppData とユーザー名も架空の名前にする */
export class ShowcaseFileStore extends MemoryFileStore {
  appDataDir() {
    return "C:\\Users\\artist\\AppData\\Roaming";
  }
  userName() {
    return "artist";
  }
}

/** ?preset=review などで、選択中のプリセットを変える (プリセットタブの撮影用) */
const presetParam = (): string | null => (typeof location !== "undefined" ? new URLSearchParams(location.search).get("preset") : null);

const AEP = "D:\\Projects\\SampleCM\\ae\\SampleCM_v012.aep";
const RENDER = "D:\\Projects\\SampleCM\\ae\\Render";

export const isShowcase = (): boolean => typeof location !== "undefined" && new URLSearchParams(location.search).has("showcase");

export const initialTab = (): string | null => (typeof location !== "undefined" ? new URLSearchParams(location.search).get("tab") : null);

/** ?open=<コンポ名> で、キューのその行の詳細を開いた状態にする (撮影用) */
export const initialOpenComp = (): string | null => (typeof location !== "undefined" && isShowcase() ? new URLSearchParams(location.search).get("open") : null);

export const showcaseMock = (): MockAdapter => {
  const m = new MockAdapter();
  m.aepPath = AEP;
  const comps = [
    m.addComp({ name: "SC01_C010", folders: ["01_Shots", "SC01"], comment: "[rbm v03 last=v02@20261128]" }),
    m.addComp({ name: "SC01_C020", folders: ["01_Shots", "SC01"] }),
    m.addComp({ name: "SC02_C010", folders: ["01_Shots", "SC02"], comment: "背景差し替え版 [rbm v01 preset=seq]" }),
    m.addComp({ name: "SC02_C030", folders: ["01_Shots", "SC02"], comment: "[rbm v02]" }),
    m.addComp({ name: "Title_Main", folders: ["02_Titles"], comment: "[rbm v05 preset=review]", width: 3840, height: 2160 }),
    m.addComp({ name: "Logo_End", folders: ["02_Titles"], comment: "[rbm v01 preset=legacy]" }),
    m.addComp({ name: "SC03_C010", folders: ["01_Shots", "SC03"], frameRate: 29.97 }),
  ];
  for (const c of comps) m.enqueue(c);
  return m;
};

const showcaseConfig = (base: RbmConfig): RbmConfig => ({
  ...base,
  conflict: "warn",
  naming: {
    ...base.naming,
    fileName: "{project}_{comp}_{version}",
    codecAliases: { "QuickTime": "prores", "H.264": "h264" },
    resolutionAliases: { "3840x2160": "4K", "1920x1080": "HD" },
    customTokens: [
      { name: "client", type: "fixed", value: "ACME" },
      { name: "scene", type: "regex", source: "{comp}", pattern: "^(SC\\d+)", group: 1 },
    ],
  },
  defaultPreset: "master",
  presets: [
    {
      id: "master",
      name: "Master ProRes",
      renderSettingsTemplate: "Best Settings",
      renderSettingsOverrides: {},
      outputModules: [{ label: "master", template: "RBM_ProRes422HQ", fileName: "" }],
    },
    {
      id: "review",
      name: "Review (ProRes + MP4)",
      renderSettingsTemplate: "Best Settings",
      renderSettingsOverrides: {},
      outputModules: [
        { label: "master", template: "RBM_ProRes422HQ", fileName: "" },
        { label: "preview", template: "RBM_H264_Preview", fileName: "{comp}_{version}_{res}_preview" },
      ],
    },
    {
      id: "seq",
      name: "PNG 連番",
      renderSettingsTemplate: "Best Settings",
      renderSettingsOverrides: {},
      outputModules: [{ label: "png", template: "RBM_PNG_Seq", fileName: "" }],
    },
    {
      id: "legacy",
      name: "Legacy DNxHR",
      renderSettingsTemplate: "Best Settings",
      renderSettingsOverrides: {},
      outputModules: [{ label: "master", template: "Old_DNxHR_HQX", fileName: "" }],
    },
  ],
});

/** 起動後に操作を流して、いろいろな状態が見える画面にする */
export const runShowcase = async (ctrl: Controller, host: MockAdapter, files: MemoryFileStore): Promise<void> => {
  ctrl.updateConfig(showcaseConfig(ctrl.config ?? DEFAULT_CONFIG));
  await ctrl.configStore.flush();
  ctrl.setPreset("master");

  const keysOf = (...names: string[]) => ctrl.getState().rows.filter((r) => names.includes(r.item.compName)).map((r) => r.key);

  // 1) 2 つを適用してレンダリング完了 → バージョンが +1 される
  await ctrl.refresh();
  await ctrl.apply(keysOf("SC01_C010", "SC01_C020"));
  host.renderAll("DONE");
  await ctrl.onQueueChanged();

  // 2) 同名ファイルが既にある (衝突の警告)
  await files.writeText(`${RENDER}\\01_Shots\\SC02\\SampleCM_SC02_C030_v02.mov`, "");

  // 3) 連番・2 出力・未登録テンプレート・衝突をまとめて適用
  await ctrl.apply(keysOf("SC02_C010", "SC02_C030", "Title_Main", "Logo_End"));

  // 4) SC03_C010 は未適用のまま。2 行を選択状態に
  ctrl.setSelection(keysOf("SC02_C010", "Title_Main"));
  await ctrl.loadPreviewComp();
  const p = presetParam();
  if (p) ctrl.setPreset(p);
};
