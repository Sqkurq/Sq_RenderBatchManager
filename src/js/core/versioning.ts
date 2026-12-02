// バージョン計算: 初期値・衝突・レンダリング成功時の +1 (DESIGN.md 7章)
import { getEntry, setEntry } from "./commentTag";
import type { ConflictMode, ParsedComment, RbmTag, VersionMode } from "./types";

/** 走査したパスのうちパターンに一致するものから、最大のバージョンを返す */
export const maxVersionFromPaths = (paths: string[], pattern: RegExp): number | null => {
  let max: number | null = null;
  for (const p of paths) {
    const m = pattern.exec(p);
    if (!m) continue;
    const g = m.slice(1).find((x) => x !== undefined);
    if (g === undefined) continue;
    const v = parseInt(g, 10);
    if (!isNaN(v) && (max === null || v > max)) max = v;
  }
  return max;
};

/** タグがないコンポの初期値: 走査で見つかれば最大 +1、なければ開始番号 */
export const initialVersion = (scanMax: number | null, start: number): number => (scanMax !== null ? scanMax + 1 : start);

/** .aep 名のバージョン (ProjectA_v012.aep → 12) */
export const versionFromProjectFile = (aepPath: string | null): number | null => {
  if (!aepPath) return null;
  const stem = (aepPath.split(/[\\/]/).pop() || "").replace(/\.aepx?$/i, "");
  const m = /[_\-. ]?v(\d+)$/i.exec(stem);
  return m ? parseInt(m[1], 10) : null;
};

export interface DecideInput {
  mode: VersionMode;
  parsed: ParsedComment;
  /** 出力先の走査で見つかった最大バージョン (走査していなければ null) */
  scanMax: number | null;
  start: number;
  aepPath: string | null;
  compId: number;
  /** 複製コンポは開始番号に戻す (7章) */
  resetOnDuplicate: boolean;
}

export interface DecideResult {
  version: number;
  /** コメント欄に書くタグ (書く必要がなければ null) */
  tagToWrite: RbmTag | null;
  /** 現在のタグ (なければ null) */
  tag: RbmTag | null;
  error?: string;
  warnings: string[];
}

/** 適用時に使うバージョンを決める (この時点では増やさない) */
export const decideVersion = (inp: DecideInput): DecideResult => {
  const warnings: string[] = [];
  if (inp.mode === "folderScan") {
    return { version: initialVersion(inp.scanMax, inp.start), tagToWrite: null, tag: inp.parsed.kind === "ok" ? inp.parsed.tag : null, warnings };
  }
  if (inp.mode === "projectFile") {
    const v = versionFromProjectFile(inp.aepPath);
    if (v === null) warnings.push(".aep のファイル名にバージョン表記 (_v012 など) がないため、開始番号を使います");
    return { version: v ?? inp.start, tagToWrite: null, tag: inp.parsed.kind === "ok" ? inp.parsed.tag : null, warnings };
  }
  // comment モード
  const p = inp.parsed;
  if (p.kind === "broken") {
    return { version: inp.start, tagToWrite: null, tag: null, error: `コメント欄のタグが壊れているため書き換えません: ${p.reason}`, warnings };
  }
  const idStr = String(inp.compId);
  if (p.kind === "ok") {
    const tag = p.tag;
    if (inp.resetOnDuplicate) {
      const id = getEntry(tag, "id");
      if (id !== undefined && id !== idStr) {
        warnings.push(`複製されたコンポのため v${inp.start} に戻します`);
        const reset: RbmTag = setEntry({ version: inp.start, entries: tag.entries }, "id", idStr);
        return { version: inp.start, tagToWrite: reset, tag, warnings };
      }
      if (id === undefined) return { version: tag.version, tagToWrite: setEntry(tag, "id", idStr), tag, warnings };
    }
    return { version: tag.version, tagToWrite: null, tag, warnings };
  }
  const version = initialVersion(inp.scanMax, inp.start);
  let tag: RbmTag = { version, entries: [] };
  if (inp.resetOnDuplicate) tag = setEntry(tag, "id", idStr);
  return { version, tagToWrite: tag, tag: null, warnings };
};

// ---------- 衝突 (F-08) ----------

export type ConflictAction = "ok" | "hold" | "bump" | "overwrite";

export interface ConflictResult {
  action: ConflictAction;
  version: number;
}

/**
 * 出力先に同名ファイルがあるときの動き。
 * warn: 警告して保留 / bump: 空いている番号まで上げる / overwrite: 上書き
 */
export const resolveConflict = (
  mode: ConflictMode,
  version: number,
  exists: (v: number) => boolean,
  maxTries = 1000,
): ConflictResult => {
  if (!exists(version)) return { action: "ok", version };
  if (mode === "overwrite") return { action: "overwrite", version };
  if (mode === "warn" || mode === "ask") return { action: "hold", version };
  for (let v = version + 1; v <= version + maxTries; v++) if (!exists(v)) return { action: "bump", version: v };
  return { action: "hold", version };
};

/** resolveConflict の非同期版 (存在確認がファイルアクセスのとき) */
export const resolveConflictAsync = async (
  mode: ConflictMode,
  version: number,
  exists: (v: number) => Promise<boolean>,
  maxTries = 1000,
): Promise<ConflictResult> => {
  if (!(await exists(version))) return { action: "ok", version };
  if (mode === "overwrite") return { action: "overwrite", version };
  if (mode === "warn" || mode === "ask") return { action: "hold", version };
  for (let v = version + 1; v <= version + maxTries; v++) if (!(await exists(v))) return { action: "bump", version: v };
  return { action: "hold", version };
};

/** キュー内で同じパスに書き出すアイテム (後から来た方) のキー */
export const findQueueCollisions = (outputs: { key: string; paths: string[] }[]): Map<string, string> => {
  const seen = new Map<string, string>();
  const hit = new Map<string, string>();
  for (const o of outputs) {
    for (const p of o.paths) {
      if (!p) continue;
      const k = p.toLowerCase();
      const owner = seen.get(k);
      if (owner !== undefined && owner !== o.key) hit.set(o.key, p);
      else seen.set(k, o.key);
    }
  }
  return hit;
};

// ---------- +1 ----------

/**
 * レンダリング成功時の更新 (7章)。使ったバージョンが今のタグと同じなら +1、
 * ユーザーが途中で書き換えていたらその値を尊重して last= だけ更新する。
 */
export const bumpAfterRender = (tag: RbmTag, usedVersion: number, date: string): RbmTag => ({
  ...tag,
  version: tag.version === usedVersion ? usedVersion + 1 : tag.version,
  last: { version: usedVersion, date },
});

/** キュー投入時に増やす設定 (bumpOn = "apply") のとき、適用後に書くタグ */
export const bumpOnApply = (tag: RbmTag, usedVersion: number): RbmTag => ({
  ...tag,
  version: Math.max(tag.version, usedVersion + 1),
});

/**
 * 完了したアイテムから、コンポごとに +1 する対象を作る。
 * 同じコンポが複数アイテムあっても +1 は 1 回だけ (7章「特殊ケース」)
 */
export const planRenderBumps = (done: { compId: number; version: number }[]): { compId: number; version: number }[] => {
  const byComp = new Map<number, number>();
  for (const d of done) {
    const cur = byComp.get(d.compId);
    if (cur === undefined || d.version > cur) byComp.set(d.compId, d.version);
  }
  return [...byComp.entries()].map(([compId, version]) => ({ compId, version }));
};

/** パネルからの +1 / −1 / 直接入力。0 未満にはしない */
export const adjustVersion = (current: number, op: { delta: number } | { set: number }): number =>
  Math.max(0, "set" in op ? Math.floor(op.set) : current + op.delta);
