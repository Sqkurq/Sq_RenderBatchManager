// ホスト (AE) とのやり取りの窓口 (DESIGN.md 11章)。
// UXP へ移るときは、このインターフェースの実装だけを差し替える。
import type { ProjectInfo, QueueItemSnapshot } from "../core/types";

/** ポーリング 1 段目の結果 (12-2章 #1) */
export interface Fingerprint {
  fp: string;
  aepPath: string | null;
  rendering: boolean;
  open: boolean;
  numItems: number;
}

export interface FolderInfo {
  id: number;
  name: string;
  parentId: number;
}

/** ホストから届くアイテム。フォルダ階層は parentFolderId だけで、名前の配列はパネル側で組み立てる */
export type RawQueueItem = Omit<QueueItemSnapshot, "folders"> & { parentFolderId: number; pixelAspect?: number };

export interface RawQueueSnapshot {
  project: ProjectInfo;
  items: RawQueueItem[];
  /** 今回はじめて見たフォルダ */
  folders: FolderInfo[];
  rootId: number;
}

export interface VariantPlan {
  dir: string;
  file: string;
  hasExtToken: boolean;
  hasAeProps: boolean;
}

export interface OMApplyPlan {
  template: string;
  movie: VariantPlan;
  sequence: VariantPlan;
}

/** 1 アイテムへの適用内容 (ホストへ渡す形) */
export interface ItemApplyPlan {
  index: number;
  compId: number;
  expectPaths: string[];
  rsTemplate: string;
  rsOverrides: Record<string, string | number | boolean> | null;
  oms: OMApplyPlan[];
  hold: boolean;
  comment: { expected: string; next: string } | null;
}

export interface OMApplyOutput {
  path: string;
  ext: string;
  format: string;
  isSequence: boolean;
  template: string;
}

export type ItemApplyResult =
  | { ok: true; compId: number; outputs: OMApplyOutput[]; commentWritten: boolean; warnings: string[] }
  | { ok: false; compId: number; error: string; warnings: string[] };

export interface CommentChange {
  compId: number;
  expected: string;
  next: string;
}

export interface CommentChangeResult {
  compId: number;
  ok: boolean;
  current: string | null;
}

export interface RenderFlagChange {
  index: number;
  compId: number;
  expectPaths: string[];
  render: boolean;
}

/** プリセットのライブプレビューに使うコンポ情報 */
export interface CompInfo {
  compId: number;
  compName: string;
  folders: string[];
  comment: string;
  width: number;
  height: number;
  frameRate: number;
  pixelAspect?: number;
  duration: number;
  timeSpanStart: number;
  timeSpanDuration: number;
}

/** 呼び出しごとの AE 側処理時間 (性能ログ用) */
export interface Timed<T> {
  data: T;
  /** AE 側 ($.hiresTimer) */
  hostMs: number;
  /** パネルから見た往復時間 */
  roundTripMs: number;
}

/** AE のレンダリング通知 (RenderQueueItem.onStatusChanged から CSXSEvent で届く) */
export interface RenderStatusEvent {
  compId: number;
  status: string;
  /** まだ書き出していない (レンダリング中・待ち) アイテムの数 */
  remaining: number;
}

/** CSXSEvent の種類 (ExtendScript 側と合わせる) */
export const RENDER_STATUS_EVENT = "com.sq.renderbatchmanager.rqstatus";

export interface HostAdapter {
  readonly kind: "extendscript" | "mock";
  getProjectInfo(): Promise<ProjectInfo>;
  getFingerprint(): Promise<Timed<Fingerprint>>;
  getQueueSnapshot(knownFolderIds: number[]): Promise<Timed<RawQueueSnapshot>>;
  /** キューが空なら null (呼び出し側が AE の環境設定ファイルから読む) */
  listTemplates(): Promise<{ om: string[]; rs: string[] } | null>;
  /** テンプレート適用 + パス設定。1 回の呼び出しが 1 つの取り消し単位 */
  applyItems(plans: ItemApplyPlan[]): Promise<Timed<ItemApplyResult[]>>;
  getCompComments(compIds: number[]): Promise<{ compId: number; comment: string | null }[]>;
  setCompComments(changes: CommentChange[], undoName: string): Promise<CommentChangeResult[]>;
  setRenderFlags(changes: RenderFlagChange[]): Promise<boolean[]>;
  getSelectedComp(): Promise<CompInfo | null>;
  /** プロジェクトパネルで選んだコンポ (なければアクティブなコンポ) をレンダーキューに入れる。1 つの取り消し単位 */
  addSelectedComps(): Promise<{ index: number; compId: number; name: string }[]>;
  /** レンダリング通知を購読する。戻り値で解除 */
  subscribeRenderStatus?(cb: (e: RenderStatusEvent) => void): () => void;
  revealInExplorer(path: string): Promise<void>;
}
