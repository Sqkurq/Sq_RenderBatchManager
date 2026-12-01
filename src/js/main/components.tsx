// 設定・プリセット画面の部品。見た目は Sq Baton の入力欄・ボタンに合わせる (main.scss)
import { useEffect, useRef, useState, type ReactNode } from "react";
import { AE_PROPERTIES, BUILTIN_TOKENS, parseTemplate, type TokenContext } from "../core/tokens";
import { previewTemplate } from "./preview";

export const Field = ({ label, children, hint, title }: { label: string; children: ReactNode; hint?: ReactNode; title?: string }) => (
  <>
    <div className="field" title={title}>
      <span className="label">{label}</span>
      {children}
    </div>
    {hint && <div className="hint">{hint}</div>}
  </>
);

export const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <div className="section">
    <div className="section-title">{title}</div>
    {children}
  </div>
);

/** 文字入力。入力中はローカルに持ち、確定 (入力ごと) で onChange */
export const TextInput = ({
  value,
  onChange,
  placeholder,
  invalid,
  className,
  inputRef,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  invalid?: boolean;
  className?: string;
  inputRef?: React.RefObject<HTMLInputElement | null>;
}) => (
  <input
    ref={inputRef}
    type="text"
    className={`${className ?? ""}${invalid ? " invalid" : ""}`}
    value={value}
    placeholder={placeholder}
    spellCheck={false}
    onChange={(e) => onChange(e.target.value)}
  />
);

export const NumberInput = ({ value, onChange, min, max, step }: { value: number; onChange: (v: number) => void; min?: number; max?: number; step?: number }) => {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  return (
    <input
      type="number"
      value={draft}
      min={min}
      max={max}
      step={step}
      style={{ maxWidth: 80 }}
      onChange={(e) => {
        setDraft(e.target.value);
        const n = Number(e.target.value);
        if (e.target.value !== "" && !isNaN(n) && (min === undefined || n >= min) && (max === undefined || n <= max)) onChange(n);
      }}
    />
  );
};

export const Select = <T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) => (
  <select value={value} onChange={(e) => onChange(e.target.value as T)}>
    {options.map((o) => (
      <option key={o.value} value={o.value}>
        {o.label}
      </option>
    ))}
  </select>
);

export const Toggle = ({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label?: string; disabled?: boolean }) => (
  <label className="switch">
    <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
    {label && <span>{label}</span>}
  </label>
);

/** 一覧 (カンマ区切りで入力) */
export const ListInput = ({ value, onChange, placeholder }: { value: string[]; onChange: (v: string[]) => void; placeholder?: string }) => {
  const [draft, setDraft] = useState(value.join(", "));
  useEffect(() => {
    if (draft.split(",").map((s) => s.trim()).filter(Boolean).join(",") !== value.join(",")) setDraft(value.join(", "));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <input
      type="text"
      value={draft}
      placeholder={placeholder}
      spellCheck={false}
      onChange={(e) => {
        setDraft(e.target.value);
        onChange(
          e.target.value
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
        );
      }}
    />
  );
};

/** 変換表 (キー → 値) */
export const MapEditor = ({
  value,
  onChange,
  keyPlaceholder,
  valuePlaceholder,
}: {
  value: Record<string, string>;
  onChange: (v: Record<string, string>) => void;
  keyPlaceholder: string;
  valuePlaceholder: string;
}) => {
  const [rows, setRows] = useState<[string, string][]>(Object.entries(value));
  useEffect(() => {
    const cur = Object.fromEntries(rows.filter(([k]) => k !== ""));
    if (JSON.stringify(cur) !== JSON.stringify(value)) setRows(Object.entries(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  const commit = (next: [string, string][]) => {
    setRows(next);
    onChange(Object.fromEntries(next.filter(([k]) => k !== "")));
  };
  return (
    <div style={{ flex: 1, minWidth: 0 }}>
      {rows.map(([k, v], i) => (
        <div className="field" key={i}>
          <input type="text" value={k} placeholder={keyPlaceholder} onChange={(e) => commit(rows.map((r, j) => (j === i ? [e.target.value, r[1]] : r)))} />
          <span className="muted">→</span>
          <input type="text" value={v} placeholder={valuePlaceholder} onChange={(e) => commit(rows.map((r, j) => (j === i ? [r[0], e.target.value] : r)))} />
          <button className="mini danger" onClick={() => commit(rows.filter((_, j) => j !== i))} title="削除">
            ×
          </button>
        </div>
      ))}
      <button className="chip" onClick={() => setRows([...rows, ["", ""]])}>
        ＋ 追加
      </button>
    </div>
  );
};

// ---------- テンプレート入力 (トークンのパレット・色分け・ライブプレビュー) ----------

const TOKEN_HELP: Record<string, string> = {
  comp: "コンポ名",
  project: ".aep 名 (バージョン表記を除く)",
  folder: "直上のフォルダ名 ({folder:1} で上から1番目)",
  folderPath: "ルートからのフォルダ階層",
  version: "バージョン (表記の書式どおり)",
  versionNum: "バージョンの数字 ({versionNum:4} で 0004)",
  fps: "フレームレート ({fps:int} {fps:p} {fps:nodot})",
  res: "解像度 (変換表あり)",
  codec: "コーデック略称 (変換表あり)",
  format: "出力形式",
  date: "日付",
  time: "時刻",
  user: "ユーザー名",
  preset: "プリセット名",
  omLabel: "OM のラベル",
  omTemplate: "OM テンプレート名",
  tag: "コメント欄のタグの値 ({tag:client})",
  re: "正規表現で取り出した値 ({re:shot})",
};

const PALETTE_RBM = BUILTIN_TOKENS.filter((t) => t !== "aepDir").map((t) => (t === "tag" ? "{tag:client}" : t === "re" ? "{re:name}" : `{${t}}`));
const PALETTE_AE = [...AE_PROPERTIES.map((p) => `[${p}]`), "[####]"];

/** テンプレートを色分けして表示する (存在しないトークンは赤) */
export const TemplateHighlight = ({ template, ctx }: { template: string; ctx: TokenContext }) => {
  const parts = parseTemplate(template);
  const { errors } = previewTemplate(template, ctx);
  const bad = new Set(errors.map((e) => e.token));
  return (
    <span className="tpl-text">
      {parts.map((p, i) =>
        p.kind === "text" ? (
          <span key={i}>{p.value}</span>
        ) : p.kind === "ae" ? (
          <span key={i} className="tok-ae" title="AE標準プロパティ (AE が展開)">
            {p.raw}
          </span>
        ) : (
          <span key={i} className={bad.has(p.raw) ? "tok-err" : "tok-rbm"} title={bad.has(p.raw) ? errors.find((e) => e.token === p.raw)?.message : "RBMトークン"}>
            {p.raw}
          </span>
        ),
      )}
    </span>
  );
};

export const TemplateField = ({
  label,
  value,
  onChange,
  ctx,
  customTokens,
  placeholder,
  allowAepDir,
  showAe = true,
  previewOverride,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  ctx: TokenContext;
  customTokens: string[];
  placeholder?: string;
  allowAepDir?: boolean;
  showAe?: boolean;
  /** 出力パス全体など、独自のプレビュー */
  previewOverride?: ReactNode;
}) => {
  const ref = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const r = previewTemplate(value || placeholder || "", ctx, { allowAepDir });
  const insert = (tok: string) => {
    const el = ref.current;
    const start = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? value.length;
    const next = value.slice(0, start) + tok + value.slice(end);
    onChange(next);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(start + tok.length, start + tok.length);
    });
  };
  return (
    <>
      <div className="field">
        <span className="label">{label}</span>
        <TextInput value={value} onChange={onChange} placeholder={placeholder} invalid={r.errors.length > 0} className="tpl-text" inputRef={ref} />
        <button className="mini" onClick={() => setOpen(!open)} title="トークンを挿入" aria-expanded={open}>
          {"{}"}
        </button>
      </div>
      {open && (
        <div className="hint">
          <div className="row-buttons">
            {[...(allowAepDir ? ["{aepDir}"] : []), ...PALETTE_RBM, ...customTokens.map((c) => `{${c}}`)].map((tok) => (
              <button key={tok} className="chip" onClick={() => insert(tok)} title={TOKEN_HELP[tok.replace(/[{}]|:.*$/g, "")] ?? "カスタムトークン"}>
                {tok}
              </button>
            ))}
          </div>
          {showAe && (
            <div className="row-buttons">
              {PALETTE_AE.map((tok) => (
                <button key={tok} className="chip ae" onClick={() => insert(tok)} title="AE標準プロパティ (AE が展開)">
                  {tok}
                </button>
              ))}
            </div>
          )}
          <div className="muted" style={{ marginTop: 3 }}>
            書式 {"{token:書式}"} / フィルタ {"{token|upper|lower|snake|noSpace|default:値}"}
          </div>
        </div>
      )}
      {value && (
        <div className="hint">
          <TemplateHighlight template={value} ctx={ctx} />
        </div>
      )}
      {(value || placeholder) && (
        <div className={`preview${r.errors.length ? " bad" : ""}`}>
          {r.errors.length ? r.errors.map((e) => `${e.token}: ${e.message}`).join(" / ") : previewOverride ?? `→ ${r.text}`}
        </div>
      )}
      {r.warnings.map((w, i) => (
        <div key={i} className="hint warn-text">
          {w}
        </div>
      ))}
    </>
  );
};

// ---------- ファイルダイアログ (CEP) ----------

interface DialogResult {
  err: number;
  data: string[] | string;
}

const fromUrl = (p: string) => decodeURIComponent(p.replace(/^file:\/\/\/?/, "")).replace(/\//g, "\\");

export const pickFolder = (title: string, initial = ""): string | null => {
  if (!window.cep) return window.prompt(title, initial);
  const r = (window.cep.fs.showOpenDialogEx || window.cep.fs.showOpenDialog)(false, true, title, initial) as unknown as DialogResult;
  return Array.isArray(r.data) && r.data.length ? fromUrl(r.data[0]) : null;
};

export const pickOpenFile = (title: string, types: string[]): string | null => {
  if (!window.cep) return window.prompt(title, "");
  const r = (window.cep.fs.showOpenDialogEx || window.cep.fs.showOpenDialog)(false, false, title, "", types) as unknown as DialogResult;
  return Array.isArray(r.data) && r.data.length ? fromUrl(r.data[0]) : null;
};

export const pickSaveFile = (title: string, defaultName: string, types: string[]): string | null => {
  if (!window.cep) return window.prompt(title, defaultName);
  const r = window.cep.fs.showSaveDialogEx(title, "", types, defaultName) as unknown as DialogResult;
  const p = typeof r.data === "string" ? r.data : Array.isArray(r.data) ? r.data[0] : "";
  return p ? fromUrl(p) : null;
};
