// Windows のファイル名・フォルダ名のサニタイズ (DESIGN.md 5章)
import type { SpacesMode } from "./types";

const FORBIDDEN = /[\\/:*?"<>|\u0000-\u001f]/g;
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

/** Windows の MAX_PATH。これ以上になりそうなら警告する */
export const MAX_PATH = 260;

/** 1 つのファイル名 / フォルダ名をサニタイズする。日本語や絵文字はそのまま */
export const sanitizeName = (name: string): string => {
  let s = name.replace(FORBIDDEN, "_");
  s = s.replace(/[. ]+$/, "");
  if (s === "") return "_";
  // 予約名は拡張子が付いていても予約扱い (CON.txt も不可)
  const dot = s.indexOf(".");
  const stem = dot >= 0 ? s.slice(0, dot) : s;
  if (RESERVED.test(stem)) s = stem + "_" + (dot >= 0 ? s.slice(dot) : "");
  return s;
};

/** 空白の扱い (9章: そのまま / _ に置換 / 削除)。全角空白も対象 */
export const applySpaces = (s: string, mode: SpacesMode): string => {
  if (mode === "underscore") return s.replace(/[ 　]/g, "_");
  if (mode === "remove") return s.replace(/[ 　]/g, "");
  return s;
};

/** \ または / で区切られた相対パスの各セグメントをサニタイズし、\ で連結する */
export const sanitizePath = (rel: string): string =>
  rel
    .split(/[\\/]+/)
    .filter((seg) => seg !== "")
    .map(sanitizeName)
    .join("\\");

export const isPathTooLong = (fullPath: string): boolean => fullPath.length >= MAX_PATH;
