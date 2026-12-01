// 命名テンプレートのトークン展開 (DESIGN.md 6章)
//
// 2 段階で展開する:
//   1. RBM の {...} トークンをここで展開する (expandRbmTokens)
//   2. 残った [...] (AE 標準プロパティ) はそのまま AE に渡し、AE 自身に展開させる
// プレビュー用に、[...] をコンポ情報から近似で展開する previewAeProps も用意する。
import { sanitizeName } from "./sanitize";
import type { CustomToken, NamingSettings } from "./types";

export interface TokenContext {
  compName: string;
  compId?: number;
  /** {folder} {folderPath} に使う階層 (加工済み, ルート→直上) */
  folders: string[];
  aepPath: string | null;
  /** 次に書き出すバージョン番号 */
  version: number;
  versionFormat: string;
  presetName: string;
  omLabel: string;
  omTemplate: string;
  rsTemplate?: string;
  /** OM の形式 (QuickTime など)。適用前は空 */
  format: string;
  /** 拡張子 (ドットなし)。適用前は分からないことがある */
  ext?: string;
  /** コーデック名 ([compressor] のプレビュー用) */
  compressor?: string;
  width: number;
  height: number;
  frameRate: number;
  pixelAspect?: number;
  duration: number;
  timeSpanStart: number;
  timeSpanDuration: number;
  now: Date;
  userName: string;
  /** コメントタグのキー=値 ({tag:キー}) */
  tags: Record<string, string>;
  naming: NamingSettings;
}

export interface TokenError {
  token: string;
  message: string;
}

export interface ExpandOptions {
  /** トークンの値を 1 つずつサニタイズする (ファイル名・フォルダ名に使うとき) */
  sanitizeValues?: boolean;
  /** {aepDir} を許可する (出力ルートのみ) */
  allowAepDir?: boolean;
  /**
   * ルール照合用の印を入れる。バージョンの数字・日付時刻を私用領域の文字に置き換え、
   * 後で正規表現に変換できるようにする (pathBuilder.buildRulePattern)
   */
  markers?: boolean;
}

export interface ExpandResult {
  text: string;
  errors: TokenError[];
  warnings: string[];
  /** テンプレートに含まれていた AE 標準プロパティ (例: "[frameRate]") */
  aeProps: string[];
}

/** 照合用の印 */
export const MARK_VERSION = "";
export const MARK_ANY = "";

// ---------- テンプレートの分解 ----------

export type TemplatePart =
  | { kind: "text"; value: string }
  | { kind: "token"; raw: string; name: string; arg: string | null; filters: string[] }
  | { kind: "ae"; raw: string; name: string };

/** AE の「ファイル名とディレクトリのテンプレート」のプロパティ (6章の表) */
export const AE_PROPERTIES = [
  "projectName",
  "projectFolder",
  "compName",
  "width",
  "height",
  "frameRate",
  "aspectRatio",
  "startFrame",
  "endFrame",
  "durationFrames",
  "startTimecode",
  "endTimecode",
  "durationTimecode",
  "renderSettingsName",
  "outputModuleName",
  "compressor",
  "channels",
  "outputColorDepth",
  "fileExtension",
  "dateYear",
  "dateMonth",
  "dateDay",
  "dateHour",
  "dateMinute",
  "dateSecond",
] as const;

const AE_PROP_SET = new Set<string>(AE_PROPERTIES);
export const isAeProp = (name: string) => AE_PROP_SET.has(name) || /^#+$/.test(name);

export const parseTemplate = (template: string): TemplatePart[] => {
  const parts: TemplatePart[] = [];
  const re = /\{([^{}]*)\}|\[([^[\]]*)\]/g;
  let last = 0;
  let m: RegExpExecArray | null;
  const pushText = (v: string) => {
    if (!v) return;
    const prev = parts[parts.length - 1];
    if (prev && prev.kind === "text") prev.value += v;
    else parts.push({ kind: "text", value: v });
  };
  while ((m = re.exec(template))) {
    pushText(template.slice(last, m.index));
    last = re.lastIndex;
    if (m[1] !== undefined) {
      const body = m[1];
      const [head, ...filters] = body.split("|");
      const colon = head.indexOf(":");
      const name = (colon >= 0 ? head.slice(0, colon) : head).trim();
      const arg = colon >= 0 ? head.slice(colon + 1) : null;
      parts.push({ kind: "token", raw: m[0], name, arg, filters });
    } else {
      const name = m[2];
      if (isAeProp(name)) parts.push({ kind: "ae", raw: m[0], name });
      else pushText(m[0]);
    }
  }
  pushText(template.slice(last));
  return parts;
};

/** テンプレートに含まれる、AE 標準でない [...] (警告用) */
export const findUnknownBrackets = (template: string): string[] => {
  const out: string[] = [];
  const re = /\[([^[\]]*)\]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(template))) if (!isAeProp(m[1])) out.push(m[0]);
  return out;
};

// ---------- 書式 ----------

const pad = (n: number | string, width: number) => {
  const s = String(n);
  return s.length >= width ? s : "0".repeat(width - s.length) + s;
};

/** 23.976023976 → "23.976"、24 → "24"、29.97 → "29.97" */
export const fpsDecimal = (fr: number): string => String(Math.round(fr * 1000) / 1000);

export const formatFps = (fr: number, fmt: string): string | null => {
  switch (fmt) {
    case "decimal":
      return fpsDecimal(fr);
    case "int":
      return String(Math.round(fr));
    case "p":
      return String(Math.round(fr)) + "p";
    case "nodot":
      return fpsDecimal(fr).replace(".", "");
    default:
      return null;
  }
};

/** YYYY YY MM DD HH mm ss を置き換える */
export const formatDate = (d: Date, fmt: string): string =>
  fmt.replace(/YYYY|YY|MM|DD|HH|mm|ss/g, (t) => {
    switch (t) {
      case "YYYY":
        return pad(d.getFullYear(), 4);
      case "YY":
        return pad(d.getFullYear() % 100, 2);
      case "MM":
        return pad(d.getMonth() + 1, 2);
      case "DD":
        return pad(d.getDate(), 2);
      case "HH":
        return pad(d.getHours(), 2);
      case "mm":
        return pad(d.getMinutes(), 2);
      default:
        return pad(d.getSeconds(), 2);
    }
  });

/** バージョン表記の書式から桁数を取り出す (`v{num:3}` → 3、`r{num}` → 0) */
export const versionDigits = (format: string): number => {
  const m = /\{num(?::(\d+))?\}/.exec(format);
  return m && m[1] ? parseInt(m[1], 10) : 0;
};

/** バージョン番号を表記の書式で表す。num に文字列を渡すと、その文字列をそのまま数字部分に入れる */
export const formatVersion = (num: number | string, format: string): string => {
  if (!/\{num(?::\d+)?\}/.test(format)) return format + String(num);
  return format.replace(/\{num(?::(\d+))?\}/g, (_m, d) =>
    typeof num === "string" ? num : pad(num, d ? parseInt(d, 10) : 0),
  );
};

/** .aep 名から末尾のバージョン表記を除いた基本名 (10章) */
export const stripVersionSuffix = (name: string, patterns: string[]): string => {
  for (const p of patterns) {
    let re: RegExp;
    try {
      re = new RegExp(p, "i");
    } catch {
      continue;
    }
    const stripped = name.replace(re, "");
    if (stripped !== name && stripped !== "") return stripped;
  }
  return name;
};

const basename = (p: string) => p.split(/[\\/]/).pop() || "";
const dirname = (p: string) => {
  const i = Math.max(p.lastIndexOf("\\"), p.lastIndexOf("/"));
  return i >= 0 ? p.slice(0, i) : "";
};
export const aepStem = (aepPath: string | null): string =>
  aepPath ? basename(aepPath).replace(/\.aepx?$/i, "") : "Untitled";

// ---------- フィルタ ----------

const applyFilters = (value: string, filters: string[], token: string, errors: TokenError[]): string => {
  let v = value;
  for (const f of filters) {
    const colon = f.indexOf(":");
    const name = (colon >= 0 ? f.slice(0, colon) : f).trim();
    const arg = colon >= 0 ? f.slice(colon + 1) : "";
    switch (name) {
      case "upper":
        v = v.toUpperCase();
        break;
      case "lower":
        v = v.toLowerCase();
        break;
      case "snake":
        v = v
          .trim()
          .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
          .replace(/[\s\-]+/g, "_")
          .toLowerCase();
        break;
      case "noSpace":
        v = v.replace(/[ 　]/g, "");
        break;
      case "default":
        if (v === "") v = arg;
        break;
      default:
        errors.push({ token, message: `不明なフィルタ: ${name}` });
    }
  }
  return v;
};

// ---------- 展開 ----------

/** RBM の組み込みトークン名 */
export const BUILTIN_TOKENS = [
  "comp",
  "project",
  "folder",
  "folderPath",
  "version",
  "versionNum",
  "fps",
  "res",
  "codec",
  "format",
  "date",
  "time",
  "user",
  "preset",
  "omLabel",
  "omTemplate",
  "tag",
  "re",
  "aepDir",
] as const;
const BUILTIN_SET = new Set<string>(BUILTIN_TOKENS);

const MAX_DEPTH = 10;

interface State {
  ctx: TokenContext;
  opts: ExpandOptions;
  errors: TokenError[];
  warnings: string[];
  stack: string[];
}

const findCustom = (ctx: TokenContext, name: string): CustomToken | undefined =>
  ctx.naming.customTokens.find((t) => t.name === name);

/** テンプレートを値として展開する (カスタムトークン内部用: サニタイズや印は付けない) */
const expandInner = (template: string, st: State): string => {
  const inner: State = { ...st, opts: { ...st.opts, sanitizeValues: false, markers: false } };
  return expandParts(parseTemplate(template), inner, false).text;
};

const evalCustom = (tok: CustomToken, st: State): string => {
  if (st.stack.includes(tok.name)) {
    st.errors.push({ token: `{${tok.name}}`, message: `カスタムトークンが循環しています: ${[...st.stack, tok.name].join(" → ")}` });
    return "";
  }
  if (st.stack.length >= MAX_DEPTH) {
    st.errors.push({ token: `{${tok.name}}`, message: "カスタムトークンの入れ子が深すぎます" });
    return "";
  }
  const sub: State = { ...st, stack: [...st.stack, tok.name] };
  switch (tok.type) {
    case "fixed":
      return tok.value;
    case "template":
      return expandInner(tok.value, sub);
    case "map": {
      const src = expandInner(tok.source, sub);
      if (Object.prototype.hasOwnProperty.call(tok.map, src)) return tok.map[src];
      return tok.fallback !== undefined && tok.fallback !== "" ? expandInner(tok.fallback, sub) : src;
    }
    case "regex": {
      const src = expandInner(tok.source, sub);
      let re: RegExp;
      try {
        re = new RegExp(tok.pattern);
      } catch {
        st.errors.push({ token: `{${tok.name}}`, message: `正規表現が不正です: ${tok.pattern}` });
        return "";
      }
      const m = re.exec(src);
      if (!m) return "";
      const g = tok.group ?? 1;
      if (typeof g === "string") return (m.groups && m.groups[g]) || "";
      return m[g] !== undefined ? m[g] : m[0];
    }
  }
};

/** {re:名前}: 正規表現カスタムトークンの名前付きグループ、または同名の正規表現トークンの値 */
const evalRe = (name: string, st: State, raw: string): string => {
  for (const tok of st.ctx.naming.customTokens) {
    if (tok.type !== "regex") continue;
    if (!new RegExp(`\\(\\?<${name.replace(/[^\w]/g, "")}>`).test(tok.pattern)) continue;
    let re: RegExp;
    try {
      re = new RegExp(tok.pattern);
    } catch {
      continue;
    }
    const m = re.exec(expandInner(tok.source, st));
    return (m && m.groups && m.groups[name]) || "";
  }
  const named = findCustom(st.ctx, name);
  if (named && named.type === "regex") return evalCustom(named, st);
  st.errors.push({ token: raw, message: `正規表現 "${name}" が見つかりません (カスタムトークンで名前付きグループを定義してください)` });
  return "";
};

const evalToken = (part: Extract<TemplatePart, { kind: "token" }>, st: State): string => {
  const { ctx, opts } = st;
  const { name, arg, raw } = part;
  const err = (message: string) => {
    st.errors.push({ token: raw, message });
    return "";
  };
  switch (name) {
    case "comp":
      return ctx.compName;
    case "project": {
      const stem = aepStem(ctx.aepPath);
      return ctx.naming.projectStripVersion ? stripVersionSuffix(stem, ctx.naming.versionStripPatterns) : stem;
    }
    case "folder": {
      if (arg === null || arg === "") return ctx.folders.length ? ctx.folders[ctx.folders.length - 1] : "";
      const n = parseInt(arg, 10);
      if (!(n >= 1)) return err(`{folder:n} の n は 1 以上の数字です`);
      return ctx.folders[n - 1] ?? "";
    }
    case "folderPath":
      return ctx.folders.join("\\");
    case "version":
      return opts.markers ? formatVersion(MARK_VERSION, ctx.versionFormat) : formatVersion(ctx.version, ctx.versionFormat);
    case "versionNum": {
      if (opts.markers) return MARK_VERSION;
      const w = arg ? parseInt(arg, 10) : 0;
      return pad(ctx.version, w > 0 ? w : 0);
    }
    case "fps": {
      const v = formatFps(ctx.frameRate, arg || ctx.naming.fpsFormat);
      return v === null ? err(`{fps} の書式が不明です: ${arg}`) : v;
    }
    case "res": {
      const r = `${ctx.width}x${ctx.height}`;
      if (arg === "raw") return r;
      if (arg === "w") return String(ctx.width);
      if (arg === "h") return String(ctx.height);
      return ctx.naming.resolutionAliases[r] ?? r;
    }
    case "codec":
      return ctx.naming.codecAliases[ctx.omTemplate] ?? ctx.omTemplate;
    case "format":
      return ctx.format;
    case "date":
      return opts.markers ? MARK_ANY : formatDate(ctx.now, arg || ctx.naming.dateFormat);
    case "time":
      return opts.markers ? MARK_ANY : formatDate(ctx.now, arg || ctx.naming.timeFormat);
    case "user":
      return ctx.naming.userName || ctx.userName;
    case "preset":
      return ctx.presetName;
    case "omLabel":
      return ctx.omLabel;
    case "omTemplate":
      return ctx.omTemplate;
    case "tag":
      if (!arg) return err("{tag:キー} のキーがありません");
      return ctx.tags[arg] ?? "";
    case "re":
      if (!arg) return err("{re:名前} の名前がありません");
      return evalRe(arg, st, raw);
    case "aepDir":
      if (!opts.allowAepDir) return err("{aepDir} は出力ルートでのみ使えます");
      return ctx.aepPath ? dirname(ctx.aepPath) : "";
  }
  const custom = findCustom(ctx, name);
  if (custom) return evalCustom(custom, st);
  return err(`存在しないトークンです: {${name}}`);
};

const expandParts = (parts: TemplatePart[], st: State, top: boolean) => {
  let text = "";
  const aeProps: string[] = [];
  for (const p of parts) {
    if (p.kind === "text") text += p.value;
    else if (p.kind === "ae") {
      text += p.raw;
      aeProps.push(p.raw);
    } else {
      let v = evalToken(p, st);
      v = applyFilters(v, p.filters, p.raw, st.errors);
      if (top && st.opts.sanitizeValues) {
        // {folderPath} は区切りを残してセグメントごとに、それ以外は値全体をサニタイズ
        // (コンポ名の "/" がフォルダ区切りにならないように)
        if (p.name === "folderPath") v = v.split("\\").filter(Boolean).map(sanitizeName).join("\\");
        else if (v !== "" && !v.includes(MARK_VERSION) && v !== MARK_ANY) v = sanitizeName(v);
      }
      text += v;
    }
  }
  return { text, aeProps };
};

/** 1 段目: RBM トークンを展開する。[...] はそのまま残す */
export const expandRbmTokens = (template: string, ctx: TokenContext, opts: ExpandOptions = {}): ExpandResult => {
  const st: State = { ctx, opts, errors: [], warnings: [], stack: [] };
  const { text, aeProps } = expandParts(parseTemplate(template), st, true);
  for (const u of findUnknownBrackets(template)) st.warnings.push(`AE標準プロパティではない [...] は文字としてそのまま使います: ${u}`);
  for (const t of ctx.naming.customTokens) {
    if (BUILTIN_SET.has(t.name)) st.warnings.push(`カスタムトークン {${t.name}} は組み込みトークンと同じ名前のため使われません`);
  }
  return { text, errors: st.errors, warnings: st.warnings, aeProps };
};

// ---------- 2 段目のプレビュー ----------

const frames = (sec: number, fr: number) => Math.round(sec * fr);

/** 秒をタイムコードにする (ファイル名用に区切りは _ ) */
const timecode = (sec: number, fr: number) => {
  const fps = Math.round(fr) || 1;
  const total = frames(sec, fr);
  const f = total % fps;
  const s = Math.floor(total / fps);
  return `${pad(Math.floor(s / 3600), 1)}_${pad(Math.floor(s / 60) % 60, 2)}_${pad(s % 60, 2)}_${pad(f, 2)}`;
};

/**
 * [...] を近似値で置き換える (プレビュー用)。実際のファイル名は適用後に AE が決めたもの (om.file) を表示する。
 * 日付・サイズ・名前など AE と同じ値になるもの以外 ([compressor] など) は推定値。
 */
export const previewAeProps = (text: string, ctx: TokenContext): string =>
  text.replace(/\[([^[\]]*)\]/g, (whole, name: string) => {
    if (/^#+$/.test(name)) return pad(frames(ctx.timeSpanStart, ctx.frameRate), name.length);
    const fr = ctx.frameRate;
    switch (name) {
      case "projectName":
        return aepStem(ctx.aepPath);
      case "projectFolder":
        return ctx.aepPath ? basename(dirname(ctx.aepPath)) : "";
      case "compName":
        return ctx.compName;
      case "width":
        return String(ctx.width);
      case "height":
        return String(ctx.height);
      case "frameRate":
        return fpsDecimal(fr);
      case "aspectRatio":
        return String(ctx.pixelAspect ?? 1);
      case "startFrame":
        return String(frames(ctx.timeSpanStart, fr));
      case "endFrame":
        return String(frames(ctx.timeSpanStart + ctx.timeSpanDuration, fr) - 1);
      case "durationFrames":
        return String(frames(ctx.timeSpanDuration, fr));
      case "startTimecode":
        return timecode(ctx.timeSpanStart, fr);
      case "endTimecode":
        return timecode(ctx.timeSpanStart + ctx.timeSpanDuration, fr);
      case "durationTimecode":
        return timecode(ctx.timeSpanDuration, fr);
      case "renderSettingsName":
        return ctx.rsTemplate || "";
      case "outputModuleName":
        return ctx.omTemplate;
      case "compressor":
        return ctx.compressor || ctx.format || "";
      case "channels":
        return "RGB";
      case "outputColorDepth":
        return "8";
      case "fileExtension":
        return ctx.ext || "ext";
      case "dateYear":
        return pad(ctx.now.getFullYear(), 4);
      case "dateMonth":
        return pad(ctx.now.getMonth() + 1, 2);
      case "dateDay":
        return pad(ctx.now.getDate(), 2);
      case "dateHour":
        return pad(ctx.now.getHours(), 2);
      case "dateMinute":
        return pad(ctx.now.getMinutes(), 2);
      case "dateSecond":
        return pad(ctx.now.getSeconds(), 2);
      default:
        return whole;
    }
  });
