// コンポのコメント欄の [rbm ...] タグの解析と書き戻し (DESIGN.md 7章)
// タグ以外の部分は 1 文字も変えない。タグが壊れていたら書き換えない。
import type { ParsedComment, RbmTag, TagEntry } from "./types";

const TAG_START = /\[rbm(?=[\s\]])/gi;

interface RawToken {
  key: string | null;
  value: string;
}

/** タグ本体 ([rbm と ] の間) をトークンに分ける。値は "..." で囲めば空白や ] を含められる */
const tokenizeBody = (body: string): RawToken[] | string => {
  const out: RawToken[] = [];
  let i = 0;
  while (i < body.length) {
    while (i < body.length && /\s/.test(body[i])) i++;
    if (i >= body.length) break;
    let key: string | null = null;
    let j = i;
    while (j < body.length && !/[\s="]/.test(body[j])) j++;
    if (body[j] === "=") {
      key = body.slice(i, j);
      if (!key) return "キーのない = があります";
      i = j + 1;
    }
    let value = "";
    if (body[i] === '"') {
      i++;
      let closed = false;
      while (i < body.length) {
        if (body[i] === "\\" && i + 1 < body.length) {
          value += body[i + 1];
          i += 2;
          continue;
        }
        if (body[i] === '"') {
          closed = true;
          i++;
          break;
        }
        value += body[i++];
      }
      if (!closed) return '" が閉じられていません';
    } else {
      const s = i;
      while (i < body.length && !/\s/.test(body[i])) i++;
      value = body.slice(s, i);
      if (value.includes('"')) return `値に " があります: ${value}`;
    }
    out.push({ key, value });
  }
  return out;
};

/** タグの終わり (引用符の外の ]) を探す */
const findTagEnd = (comment: string, from: number): number => {
  let inQuote = false;
  for (let i = from; i < comment.length; i++) {
    const c = comment[i];
    if (inQuote && c === "\\") {
      i++;
      continue;
    }
    if (c === '"') inQuote = !inQuote;
    else if (c === "]" && !inQuote) return i;
    else if (c === "\n" && !inQuote) return -1;
  }
  return -1;
};

const VERSION_RE = /^v(\d+)$/i;
const LAST_RE = /^v(\d+)(?:@(\S*))?$/i;

export const parseComment = (comment: string): ParsedComment => {
  TAG_START.lastIndex = 0;
  const starts: number[] = [];
  let m: RegExpExecArray | null;
  while ((m = TAG_START.exec(comment))) starts.push(m.index);
  if (starts.length === 0) return { kind: "none" };
  const start = starts[0];
  const endIdx = findTagEnd(comment, start + 4);
  if (endIdx < 0) return { kind: "broken", reason: "タグが ] で閉じられていません", start, end: comment.length };
  const end = endIdx + 1;
  if (starts.length > 1) return { kind: "broken", reason: "[rbm ...] タグが複数あります", start, end };
  const tokens = tokenizeBody(comment.slice(start + 4, endIdx));
  if (typeof tokens === "string") return { kind: "broken", reason: tokens, start, end };

  let version: number | null = null;
  let last: RbmTag["last"];
  const entries: TagEntry[] = [];
  for (const t of tokens) {
    if (t.key === null) {
      const vm = VERSION_RE.exec(t.value);
      if (!vm) return { kind: "broken", reason: `解釈できない要素: ${t.value}`, start, end };
      if (version !== null) return { kind: "broken", reason: "バージョンが複数あります", start, end };
      version = parseInt(vm[1], 10);
    } else if (t.key.toLowerCase() === "last") {
      const lm = LAST_RE.exec(t.value);
      if (!lm) return { kind: "broken", reason: `last= の形式が不正です: ${t.value}`, start, end };
      last = { version: parseInt(lm[1], 10), date: lm[2] ?? "" };
    } else {
      entries.push({ key: t.key, value: t.value });
    }
  }
  if (version === null) return { kind: "broken", reason: "バージョン (v004 など) がありません", start, end };
  return { kind: "ok", tag: { version, last, entries }, start, end };
};

const pad = (n: number, w: number) => {
  const s = String(n);
  return s.length >= w ? s : "0".repeat(w - s.length) + s;
};

const quoteIfNeeded = (v: string) => (v === "" || /[\s"\]\\]/.test(v) ? `"${v.replace(/(["\\])/g, "\\$1")}"` : v);

/** タグを文字列にする。バージョンは表記の書式に関係なく常に v + 数字 (digits 桁) */
export const formatTag = (tag: RbmTag, digits: number): string => {
  const parts = [`v${pad(tag.version, digits)}`];
  if (tag.last) parts.push(`last=v${pad(tag.last.version, digits)}${tag.last.date ? "@" + tag.last.date : ""}`);
  for (const e of tag.entries) parts.push(`${e.key}=${quoteIfNeeded(e.value)}`);
  return `[rbm ${parts.join(" ")}]`;
};

/** コメントタグの桁数: バージョン表記の {num:N} の N。指定がなければ 3 */
export const tagDigits = (versionFormat: string): number => {
  const m = /\{num:(\d+)\}/.exec(versionFormat);
  return m ? Math.max(1, parseInt(m[1], 10)) : 3;
};

export type WriteResult = { ok: true; comment: string; changed: boolean } | { ok: false; reason: string };

/**
 * コメント欄のタグ部分だけを差し替える。タグがなければ末尾に追加する。
 * タグが壊れているときは書き換えない。
 */
export const writeTag = (comment: string, tag: RbmTag, digits: number): WriteResult => {
  const parsed = parseComment(comment);
  const text = formatTag(tag, digits);
  if (parsed.kind === "broken") return { ok: false, reason: parsed.reason };
  if (parsed.kind === "ok") {
    const next = comment.slice(0, parsed.start) + text + comment.slice(parsed.end);
    return { ok: true, comment: next, changed: next !== comment };
  }
  const sep = comment === "" || /\s$/.test(comment) ? "" : " ";
  return { ok: true, comment: comment + sep + text, changed: true };
};

/** タグを読んで変更関数を当て、書き戻す。タグがなければ base から作る */
export const updateTag = (
  comment: string,
  digits: number,
  fn: (tag: RbmTag) => RbmTag,
  base: () => RbmTag,
): WriteResult => {
  const parsed = parseComment(comment);
  if (parsed.kind === "broken") return { ok: false, reason: parsed.reason };
  const cur = parsed.kind === "ok" ? parsed.tag : base();
  return writeTag(comment, fn(cur), digits);
};

export const getEntry = (tag: RbmTag | null | undefined, key: string): string | undefined =>
  tag?.entries.find((e) => e.key.toLowerCase() === key.toLowerCase())?.value;

export const setEntry = (tag: RbmTag, key: string, value: string | null): RbmTag => {
  const idx = tag.entries.findIndex((e) => e.key.toLowerCase() === key.toLowerCase());
  const entries = tag.entries.slice();
  if (value === null) {
    if (idx >= 0) entries.splice(idx, 1);
  } else if (idx >= 0) entries[idx] = { key: entries[idx].key, value };
  else entries.push({ key, value });
  return { ...tag, entries };
};

/** {tag:キー} に使う値 (version と last は含めない) */
export const tagValues = (tag: RbmTag | null | undefined): Record<string, string> => {
  const out: Record<string, string> = {};
  if (tag) for (const e of tag.entries) out[e.key] = e.value;
  return out;
};
