// レンダーキューの前回との差分 (DESIGN.md 4章・10章「管理状態」)
// キュー番号は並べ替え・削除で変わるので、「コンポのID + 出力パス」で照合する (12章 #7)
import type { QueueItemSnapshot, RQStatus } from "./types";

/** 画面に出すアイテムの状態 (9章) */
export type ItemState = "pending" | "applied" | "conflict" | "error" | "done" | "hold";

/** RBM が管理しているアイテム (パネル側のメモリで持つ) */
export interface ManagedEntry {
  key: string;
  compId: number;
  outputPaths: string[];
  /** 書き出しに使うバージョン */
  version: number;
  state: ItemState;
  presetId: string;
  /** レンダリング完了で +1 済み */
  bumped?: boolean;
  message?: string;
}

const norm = (p: string) => p.replace(/\//g, "\\").toLowerCase();

export const itemKey = (compId: number, paths: string[]): string => `${compId}|${paths.map(norm).join(";")}`;
export const snapshotKey = (item: QueueItemSnapshot): string => itemKey(item.compId, item.oms.map((o) => o.path));

/** 同じキーのアイテムが複数あるとき用に、出現順の番号を付けたキーにする */
export const keyedItems = (items: QueueItemSnapshot[]): { key: string; item: QueueItemSnapshot }[] => {
  const count = new Map<string, number>();
  return items.map((item) => {
    const k = snapshotKey(item);
    const n = count.get(k) ?? 0;
    count.set(k, n + 1);
    return { key: n === 0 ? k : `${k}#${n}`, item };
  });
};

export interface QueueDiff {
  /** 新しく入った、RBM のルールに合っていないアイテム (自動適用の対象) */
  added: QueueItemSnapshot[];
  /** ルールに合っていて管理対象として復元するアイテム (再起動後など) */
  restored: { key: string; item: QueueItemSnapshot }[];
  /** 管理対象で、今回 DONE になったアイテム */
  completed: { key: string; item: QueueItemSnapshot }[];
  /** 管理対象だったが、キューから消えたキー */
  removedKeys: string[];
}

export interface DiffInput {
  /** 前回の一覧。パネルを開いた直後・プロジェクト切り替え直後は null */
  prev: QueueItemSnapshot[] | null;
  next: QueueItemSnapshot[];
  managed: Map<string, ManagedEntry>;
  /** アイテムの出力パスが RBM のルールに一致するか */
  matchesRule: (item: QueueItemSnapshot) => boolean;
}

/**
 * 差分を取る。
 * - 前回の一覧になく、管理対象でもなく、ルールにも一致しないもの → added
 * - 初回 (prev = null) は基準を作るだけで added にしない (開いた時点のアイテムを勝手に書き換えない)
 * - DONE への変化は前回の状態と比べて検出する
 */
export const diffQueue = ({ prev, next, managed, matchesRule }: DiffInput): QueueDiff => {
  const prevStatus = new Map<string, RQStatus>();
  if (prev) for (const { key, item } of keyedItems(prev)) prevStatus.set(key, item.status);
  const diff: QueueDiff = { added: [], restored: [], completed: [], removedKeys: [] };
  const present = new Set<string>();
  for (const { key, item } of keyedItems(next)) {
    present.add(key);
    const m = managed.get(key);
    if (m) {
      const before = prevStatus.get(key);
      if (item.status === "DONE" && before !== undefined && before !== "DONE" && !m.bumped) diff.completed.push({ key, item });
      continue;
    }
    if (matchesRule(item)) {
      diff.restored.push({ key, item });
      continue;
    }
    if (prev !== null && !prevStatus.has(key)) diff.added.push(item);
  }
  for (const k of managed.keys()) if (!present.has(k)) diff.removedKeys.push(k);
  return diff;
};

// ---------- ポーリング間隔 (12-2章) ----------

export interface PollPolicyInput {
  baseMs: number;
  /** 前回の間隔 */
  prevDelayMs: number;
  /** パネルが非表示 */
  hidden: boolean;
  autoApply: boolean;
  /** キューに変化がない時間 */
  idleMs: number;
  /** 前回の呼び出しにかかった時間 (AE 側 + 往復) */
  lastCallMs: number;
  projectOpen: boolean;
}

export const POLL_HIDDEN_MS = 5000;
export const POLL_IDLE_MS = 3000;
export const POLL_IDLE_AFTER_MS = 60000;
export const POLL_SLOW_CALL_MS = 200;
export const POLL_MAX_MS = 5000;

/**
 * 次のポーリングまでの間隔。null なら止める (表示・設定の変化で再開する)。
 * プロジェクトが開いていないときは、開いたことに気付けるよう最長間隔で指紋だけ確認する。
 */
export const nextPollDelay = (s: PollPolicyInput): number | null => {
  if (s.hidden && !s.autoApply) return null;
  let d = s.baseMs;
  if (!s.projectOpen) d = POLL_MAX_MS;
  if (s.hidden) d = Math.max(d, POLL_HIDDEN_MS);
  if (s.idleMs >= POLL_IDLE_AFTER_MS) d = Math.max(d, POLL_IDLE_MS);
  if (s.lastCallMs > POLL_SLOW_CALL_MS) d = Math.max(d, Math.min(s.prevDelayMs * 2, POLL_MAX_MS));
  return Math.max(d, Math.min(s.baseMs, POLL_MAX_MS));
};
