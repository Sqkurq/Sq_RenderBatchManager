// 出力先パス: 出力ルート ＋ AE のフォルダ階層 ＋ ファイル名 (DESIGN.md 5章)
import { applySpaces, isPathTooLong, sanitizeName } from "./sanitize";
import { MARK_ANY, MARK_VERSION, expandRbmTokens, isAeProp, previewAeProps, type TokenContext, type TokenError } from "./tokens";
import type { NamingSettings, OutputSettings } from "./types";

/** 連番として扱う拡張子 */
export const SEQUENCE_EXTS = ["png", "exr", "tif", "tiff", "tga", "dpx", "jpg", "jpeg", "psd", "bmp", "cin", "sgi", "rla", "rpf", "hdr", "iff", "pxr"];

/** 拡張子・形式名から連番かどうか */
export const isSequenceOutput = (ext?: string, format?: string): boolean => {
  if (format && /sequence|シーケンス/i.test(format)) return true;
  return !!ext && SEQUENCE_EXTS.includes(ext.toLowerCase());
};

// ---------- 階層 ----------

/** 頭の番号を取り除く (01_Shots → Shots)。全部消えるならそのまま */
export const stripNumberPrefix = (name: string): string => {
  const s = name.replace(/^\d+[\s._-]*/, "");
  return s === "" ? name : s;
};

/** 5章ルール3: 無視フォルダ・頭の番号除去・深さ。ミラーしない設定でも {folder} 用に加工済みの階層を返す */
export const processHierarchy = (folders: string[], out: OutputSettings): string[] => {
  const ignore = new Set(out.ignoreFolders.map((f) => f.trim().toLowerCase()).filter(Boolean));
  let list = folders.filter((f) => !ignore.has(f.toLowerCase()));
  if (out.stripNumberPrefix) list = list.map(stripNumberPrefix);
  if (out.hierarchyDepth > 0) list = list.slice(0, out.hierarchyDepth);
  return list;
};

// ---------- ルート ----------

export const isAbsoluteWinPath = (p: string): boolean => /^[A-Za-z]:[\\/]/.test(p) || /^[\\/]{2}[^\\/]/.test(p);

/** \ にそろえ、重複した区切り・. ・.. を整理する。UNC (\\server\share) の先頭は残す */
export const normalizeWinPath = (p: string): string => {
  const unc = /^[\\/]{2}[^\\/]/.test(p);
  const segs = p.split(/[\\/]+/).filter((s) => s !== "");
  const out: string[] = [];
  for (const s of segs) {
    if (s === ".") continue;
    if (s === "..") {
      if (out.length > (unc ? 2 : 1)) out.pop();
      continue;
    }
    out.push(s);
  }
  return (unc ? "\\\\" : "") + out.join("\\");
};

export interface RootResult {
  path: string;
  errors: TokenError[];
}

/** 出力ルートを決める。相対パスは .aep のフォルダが基準 (5章ルール1) */
export const resolveRoot = (rootTemplate: string, ctx: TokenContext): RootResult => {
  const r = expandRbmTokens(rootTemplate, ctx, { allowAepDir: true });
  const errors = [...r.errors];
  let p = r.text.trim();
  if (!isAbsoluteWinPath(p)) {
    if (!ctx.aepPath) {
      errors.push({ token: rootTemplate, message: "プロジェクトが未保存のため、.aep 基準の出力ルートを決められません" });
      return { path: "", errors };
    }
    const dir = ctx.aepPath.replace(/[\\/][^\\/]*$/, "");
    p = dir + "\\" + p;
  }
  return { path: normalizeWinPath(p), errors };
};

// ---------- 出力パス ----------

export interface OutputParams {
  output: OutputSettings;
  naming: NamingSettings;
  /** {folder} 等に使う加工済み階層は ctx.folders に入れておく */
  ctx: TokenContext;
  /** このOMのファイル名テンプレート (空なら naming.fileName) */
  fileNameTemplate: string;
  /** 連番として作るか */
  sequence: boolean;
}

export interface OutputPlan {
  /** 出力フォルダ (絶対パス) */
  dir: string;
  /** ファイル名。AE標準プロパティ [..] を含むことがある。拡張子は hasExtToken でなければ含まない */
  fileName: string;
  /** ファイル名に [fileExtension] が入っている (AE が拡張子を付ける) */
  hasExtToken: boolean;
  /** ファイル名に AE 標準プロパティがある (setSettings の File Template で設定する) */
  hasAeProps: boolean;
  /** プレビュー用のフルパス (AE標準プロパティは近似値) */
  preview: string;
  tooLong: boolean;
  errors: TokenError[];
  warnings: string[];
}

const splitSegs = (s: string) => s.split(/[\\/]+/).filter((x) => x !== "");

/**
 * 1 つの OM の出力先を組み立てる。
 * フォルダ部分の AE 標準プロパティは RBM の近似値で展開する (AE に渡すのはファイル名だけ)。
 */
export const buildOutput = (p: OutputParams, markers = false): OutputPlan => {
  const { output, naming, ctx } = p;
  const errors: TokenError[] = [];
  const warnings: string[] = [];
  const seg = (s: string) => sanitizeName(applySpaces(s, naming.spaces));

  const root = resolveRoot(output.root, ctx);
  errors.push(...root.errors);
  const dirSegs: string[] = [];

  if (output.mirrorHierarchy) for (const f of ctx.folders) dirSegs.push(seg(f));

  const compFolder = p.sequence || output.compSubfolder === "always";
  if (compFolder) dirSegs.push(seg(ctx.compName));

  const expandFolderTemplate = (tpl: string, label: string) => {
    if (!tpl.trim()) return;
    const r = expandRbmTokens(tpl, ctx, { sanitizeValues: true, markers });
    errors.push(...r.errors);
    warnings.push(...r.warnings);
    if (r.aeProps.length) warnings.push(`${label}のAE標準プロパティ (${r.aeProps.join(" ")}) はRBMの近似値で展開します`);
    const text = markers ? r.text.replace(/\[[^[\]]*\]/g, MARK_ANY) : previewAeProps(r.text, ctx);
    for (const s of splitSegs(text)) dirSegs.push(seg(s));
  };
  expandFolderTemplate(naming.subfolder, "サブフォルダ");

  // ファイル名 (テンプレートに \ があれば手前はフォルダとして扱う)
  const tpl = p.fileNameTemplate.trim() || naming.fileName;
  const fr = expandRbmTokens(tpl, ctx, { sanitizeValues: true, markers });
  errors.push(...fr.errors);
  warnings.push(...fr.warnings);
  const parts = splitSegs(fr.text);
  let fileName = parts.pop() ?? "";
  for (const s of parts) {
    const t = markers ? s.replace(/\[[^[\]]*\]/g, MARK_ANY) : previewAeProps(s, ctx);
    dirSegs.push(seg(t));
  }
  if (p.sequence && !/\[#+\]/.test(fileName)) fileName += naming.sequenceSuffix;
  fileName = seg(fileName);
  if (!fr.text && fr.errors.length === 0) errors.push({ token: tpl, message: "ファイル名が空になります" });

  const hasExtToken = fileName.includes("[fileExtension]");
  const hasAeProps = (fileName.match(/\[([^[\]]*)\]/g) ?? []).some((b) => isAeProp(b.slice(1, -1)));
  const dir = root.path ? normalizeWinPath([root.path, ...dirSegs].join("\\")) : "";
  const ext = ctx.ext ? "." + ctx.ext : "";
  const preview = dir + "\\" + previewAeProps(fileName, ctx) + (hasExtToken ? "" : ext);
  const tooLong = isPathTooLong(preview);
  if (tooLong) warnings.push(`パスが ${preview.length} 文字あり、Windows の上限 (260) を超えそうです`);
  return { dir, fileName, hasExtToken, hasAeProps, preview, tooLong, errors, warnings };
};

// ---------- ルールとの照合・フォルダ走査 ----------

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const planToRegexSource = (plan: OutputPlan): string => {
  const full = plan.dir + "\\" + plan.fileName;
  let src = "";
  // [....] (AE標準プロパティ) と印を正規表現に置き換える
  const re = /\[[A-Za-z#]+\]||/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(full))) {
    src += escapeRe(full.slice(last, m.index));
    src += m[0] === MARK_VERSION ? "(\\d+)" : "[^\\\\]+?";
    last = re.lastIndex;
  }
  src += escapeRe(full.slice(last));
  if (!plan.hasExtToken) src += "\\.[^.\\\\]+";
  return src;
};

/**
 * 実際の出力パスが RBM のルールで作ったものか判定する正規表現 (10章: 再起動後の管理状態の復元)。
 * バージョン・日付時刻・AE標準プロパティの部分は何にでも一致させ、バージョンは 1 番目のグループで取り出す。
 * 連番/非連番の両方を | でつなぐ。
 */
export const buildRulePattern = (p: Omit<OutputParams, "sequence">): RegExp | null => {
  const a = buildOutput({ ...p, sequence: false }, true);
  const b = buildOutput({ ...p, sequence: true }, true);
  if (!a.dir || a.errors.length) return null;
  return new RegExp(`^(?:${planToRegexSource(a)}|${planToRegexSource(b)})$`, "i");
};

export const matchRulePattern = (pattern: RegExp, path: string): { matched: boolean; version: number | null } => {
  const m = pattern.exec(normalizeWinPath(path));
  if (!m) return { matched: false, version: null };
  const v = m.slice(1).find((g) => g !== undefined);
  return { matched: true, version: v !== undefined ? parseInt(v, 10) : null };
};

export interface ScanSpec {
  /** 走査を始めるフォルダ (バージョンなどの可変部分を含まない最も深いフォルダ) */
  baseDir: string;
  /** baseDir から何階層下までファイルを見るか (0 = baseDir 直下のファイルだけ) */
  depth: number;
  pattern: RegExp;
}

/** 初期バージョンを決めるためのフォルダ走査の範囲 (7章「初期値」) */
export const buildScanSpec = (p: OutputParams): ScanSpec | null => {
  const plan = buildOutput(p, true);
  if (!plan.dir || plan.errors.length) return null;
  const segs = plan.dir.split("\\");
  const isUnc = plan.dir.startsWith("\\\\");
  let fixed = segs.length;
  for (let i = 0; i < segs.length; i++) {
    if (segs[i].includes(MARK_VERSION) || segs[i].includes(MARK_ANY) || /\[[A-Za-z#]+\]/.test(segs[i])) {
      fixed = i;
      break;
    }
  }
  const baseDir = segs.slice(0, fixed).join("\\") || (isUnc ? "\\\\" : "");
  return { baseDir, depth: segs.length - fixed, pattern: new RegExp(`^${planToRegexSource(plan)}$`, "i") };
};
