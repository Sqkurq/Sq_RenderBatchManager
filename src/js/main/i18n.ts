// UI 文言の辞書 (DESIGN.md 9章: 日本語と英語を辞書で切り替えられるようにしておく。初期は日本語のみ)
const ja = {
  appName: "Sq RenderBatchManager",
  tabQueue: "キュー",
  tabPresets: "プリセット",
  tabSettings: "設定",
  tabLog: "ログ",
  autoApply: "自動適用",
  preset: "プリセット",
  sourceProject: "プロジェクト設定",
  sourceCommon: "共通設定",
  unsaved: "未保存のプロジェクト",
  noProject: "プロジェクトなし",
  applySelected: "選択に適用",
  applyAll: "すべてに適用",
  openFolder: "出力フォルダを開く",
  startRender: "レンダリング開始",
  refresh: "再読み込み",
  emptyQueue: "レンダーキューにアイテムがありません。コンポをレンダーキューに入れてください。",
  statePending: "未適用",
  stateApplied: "適用済",
  stateConflict: "衝突",
  stateError: "エラー",
  stateDone: "完了",
  stateHold: "保留",
  rendering: "レンダリング中 — 完了まで変更しません",
  connected: "接続中",
  disconnected: "AE と接続できません",
  mock: "プレビュー (AE なし)",
  unsavedTitle: "プロジェクトが未保存です",
  unsavedBody: "出力先はプロジェクト (.aep) の場所を基準に決めるため、保存してから適用してください。保存するまでアイテムは「保留」になります。",
  close: "閉じる",
  versionUp: "バージョンを上げる",
  versionDown: "バージョンを下げる",
  clear: "クリア",
  saveText: "テキスト保存",
};

export type Dict = typeof ja;
const en: Dict = {
  ...ja,
  tabQueue: "Queue",
  tabPresets: "Presets",
  tabSettings: "Settings",
  tabLog: "Log",
  autoApply: "Auto apply",
  preset: "Preset",
  applySelected: "Apply to selected",
  applyAll: "Apply to all",
  openFolder: "Open output folder",
};

const dicts = { ja, en };
let current: Dict = ja;

export const setLanguage = (lang: "ja" | "en") => {
  current = dicts[lang] ?? ja;
};
export const t = (key: keyof Dict): string => current[key];
