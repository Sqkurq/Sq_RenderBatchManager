// コアロジックで使う型。AE API には依存しない (DESIGN.md 11章)

/** AE の RQItemStatus をホスト側で文字列にしたもの */
export type RQStatus =
  | "QUEUED"
  | "NEEDS_OUTPUT"
  | "UNQUEUED"
  | "RENDERING"
  | "USER_STOPPED"
  | "ERR_STOPPED"
  | "DONE"
  | "WILL_CONTINUE"
  | "UNKNOWN";

export interface OMSnapshot {
  /** 出力パス (未設定なら空文字) */
  path: string;
  /** 最後に適用された OM テンプレート名 (ホストで分かる場合のみ) */
  template?: string;
}

/** ポーリングの詳細取得で得るアイテム情報 (4章) */
export interface QueueItemSnapshot {
  /** 1 始まりのキュー番号 (並べ替えで変わるので照合には使わない) */
  index: number;
  status: RQStatus;
  /** レンダリング対象のチェック */
  render: boolean;
  compId: number;
  compName: string;
  /** プロジェクトパネルでのフォルダ階層 (ルート→直上、ルートは含まない) */
  folders: string[];
  comment: string;
  width: number;
  height: number;
  frameRate: number;
  /** 秒 */
  duration: number;
  /** レンダリングする範囲 (秒) */
  timeSpanStart: number;
  timeSpanDuration: number;
  oms: OMSnapshot[];
}

export interface ProjectInfo {
  /** .aep のフルパス。未保存なら null */
  aepPath: string | null;
  rendering: boolean;
  /** プロジェクトが開いているか */
  open: boolean;
}

// ---------- 設定 (10章) ----------

export type CompSubfolderMode = "always" | "never" | "auto";
export type CreateFoldersMode = "onApply" | "beforeRender";
export type VersionMode = "comment" | "folderScan" | "projectFile";
export type BumpOn = "renderDone" | "apply";
export type FpsFormat = "decimal" | "int" | "p" | "nodot";
export type SpacesMode = "keep" | "underscore" | "remove";
/** ask = パネルで確認する (上書き・番号を上げる・保留を選ぶ)。warn = 確認せず保留 */
export type ConflictMode = "ask" | "warn" | "bump" | "overwrite";
/** manual = ボタン・パネル操作・レンダリング通知のときだけ AE を見る。poll = 一定間隔で見る (旧方式) */
export type WatchMode = "manual" | "poll";

export interface CustomTokenFixed {
  name: string;
  type: "fixed";
  value: string;
}
export interface CustomTokenMap {
  name: string;
  type: "map";
  source: string;
  map: Record<string, string>;
  fallback?: string;
}
export interface CustomTokenRegex {
  name: string;
  type: "regex";
  source: string;
  pattern: string;
  /** グループ番号または名前。省略時は 1 (名前付きグループのみのときはマッチ全体ではなく最初のグループ) */
  group?: number | string;
}
export interface CustomTokenTemplate {
  name: string;
  type: "template";
  value: string;
}
export type CustomToken = CustomTokenFixed | CustomTokenMap | CustomTokenRegex | CustomTokenTemplate;

export interface OutputSettings {
  root: string;
  mirrorHierarchy: boolean;
  /** 0 = 全階層 */
  hierarchyDepth: number;
  ignoreFolders: string[];
  stripNumberPrefix: boolean;
  compSubfolder: CompSubfolderMode;
  createFolders: CreateFoldersMode;
}

export interface VersionSettings {
  mode: VersionMode;
  format: string;
  start: number;
  bumpOn: BumpOn;
  resetOnDuplicate: boolean;
}

export interface NamingSettings {
  fileName: string;
  subfolder: string;
  dateFormat: string;
  timeFormat: string;
  fpsFormat: FpsFormat;
  spaces: SpacesMode;
  codecAliases: Record<string, string>;
  resolutionAliases: Record<string, string>;
  customTokens: CustomToken[];
  /** 連番のフレーム番号部分 (16章: 初期値 `_[####]`) */
  sequenceSuffix: string;
  /** {project} から末尾のバージョン表記を除くか */
  projectStripVersion: boolean;
  /** .aep 名から除去するバージョン表記の正規表現 (10章) */
  versionStripPatterns: string[];
  /** {user} に使う名前。空なら Windows のユーザー名 */
  userName: string;
}

export interface OMPreset {
  label: string;
  template: string;
  /** 空なら naming.fileName を使う */
  fileName: string;
}

export interface Preset {
  id: string;
  name: string;
  renderSettingsTemplate: string;
  renderSettingsOverrides: Record<string, string | number | boolean>;
  outputModules: OMPreset[];
}

export interface RbmConfig {
  schemaVersion: 1;
  output: OutputSettings;
  version: VersionSettings;
  naming: NamingSettings;
  conflict: ConflictMode;
  autoApply: boolean;
  watchMode: WatchMode;
  pollIntervalMs: number;
  defaultPreset: string;
  presets: Preset[];
  /** 性能ログ (12-2章) */
  perfLog: boolean;
  /** UI 言語 (9章: 初期は日本語のみ) */
  language: "ja" | "en";
}

// ---------- コメントタグ (7章) ----------

export interface TagEntry {
  key: string;
  value: string;
}

export interface RbmTag {
  /** 次に書き出すバージョン */
  version: number;
  last?: { version: number; date: string };
  /** version / last 以外のキー=値 (preset, name, id, その他) を元の順で */
  entries: TagEntry[];
}

export type ParsedComment =
  | { kind: "none" }
  | { kind: "ok"; tag: RbmTag; start: number; end: number }
  | { kind: "broken"; reason: string; start: number; end: number };
