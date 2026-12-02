// キュー画面 (メイン)。1 行 = 状態アイコン・コンポ名・印 (連番 / 複数出力)・バージョン。
// 行をクリックすると詳細 (プリセット・出力先・バージョン操作・フォルダ・適用) を開く。
// 200 件を超えたら見えている行だけ描画し、詳細は一覧の下に出す (12-2章: 仮想スクロール)
import {
  IconAlertTriangle,
  IconCircle,
  IconCircleCheck,
  IconCircleDot,
  IconCircleX,
  IconFolder,
  IconMinus,
  IconPhoto,
  IconPlayerPause,
  IconPlus,
  IconStack2,
  IconWand,
  type Icon,
} from "@tabler/icons-react";
import { useRef, useState, type UIEvent } from "react";
import type { ItemState } from "../core/queueDiff";
import { formatVersion } from "../core/tokens";
import type { QueueRow } from "../services/controller";
import { t, type Dict } from "./i18n";
import { initialOpenComp } from "./showcase";
import { useController, useControllerState } from "./useController";

const ROW_H = 30;
const VIRTUAL_THRESHOLD = 200;

const STATE_ICON: Record<ItemState, { icon: Icon; cls: string; label: keyof Dict }> = {
  done: { icon: IconCircleCheck, cls: "ok", label: "stateDone" },
  applied: { icon: IconCircleDot, cls: "", label: "stateApplied" },
  conflict: { icon: IconAlertTriangle, cls: "warn", label: "stateConflict" },
  error: { icon: IconCircleX, cls: "err", label: "stateError" },
  pending: { icon: IconCircle, cls: "dim", label: "statePending" },
  hold: { icon: IconPlayerPause, cls: "dim", label: "stateHold" },
};

const isSequence = (row: QueueRow) => row.paths.some((p) => /\[#+\]/.test(p));
const fileName = (p: string) => p.slice(p.lastIndexOf("\\") + 1);

const Row = ({ row, open, onToggle }: { row: QueueRow; open: boolean; onToggle: () => void }) => {
  const st = useControllerState();
  const cfg = st.loaded.config;
  const s = STATE_ICON[row.state];
  const I = s.icon;
  const vText = row.version === null ? "—" : formatVersion(row.version, cfg.version.format);
  const tip = `${t(s.label)}${row.message ? ` — ${row.message}` : ""}`;
  return (
    <div className={`qrow${open ? " open" : ""}${row.state === "pending" ? " dim" : ""}`} style={{ height: ROW_H }} onClick={onToggle} title={tip} role="button" aria-expanded={open}>
      <I size={15} stroke={1.75} className={`sicon ${s.cls}`} aria-label={t(s.label)} />
      <span className="qname">{row.item.compName}</span>
      {isSequence(row) && <IconPhoto size={14} stroke={1.5} className="mark" aria-label="連番" />}
      {row.paths.length > 1 && (
        <span className="mark" title={`${row.paths.length} 出力`}>
          <IconStack2 size={14} stroke={1.5} aria-label={`${row.paths.length} 出力`} />
        </span>
      )}
      <span className="qver">{vText}</span>
    </div>
  );
};

/** 行の詳細: プリセット・出力先・バージョン −/+・フォルダ・この行に適用 */
const Detail = ({ row }: { row: QueueRow }) => {
  const c = useController();
  const st = useControllerState();
  const cfg = st.loaded.config;
  const preset = cfg.presets.find((p) => p.id === row.presetId)?.name ?? row.presetId;
  const editable = cfg.version.mode === "comment" && row.state !== "done" && row.item.status !== "RENDERING" && !st.project.rendering && !st.busy;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const commit = () => {
    setEditing(false);
    const n = parseInt(draft.replace(/[^\d]/g, ""), 10);
    if (!isNaN(n)) void c.setVersion(row.key, { set: n });
  };
  const busy = st.busy || st.project.rendering || !st.connected;
  return (
    <div className="qdetail" onClick={(e) => e.stopPropagation()}>
      <div className="qd-line">
        <span className="muted">{preset}</span>
        {row.planned && <span className="muted">（予定）</span>}
      </div>
      {row.paths.map((p, i) => (
        <div key={i} className="qd-path" title={p}>
          {row.paths.length > 1 ? `${i + 1}. ` : "→ "}
          {fileName(p) || "（出力先なし）"}
        </div>
      ))}
      {row.message && <div className={row.state === "error" ? "err-text" : row.state === "conflict" ? "warn-text" : "muted"}>{row.message}</div>}
      <div className="qd-actions">
        <button className="icon sm" disabled={!editable} title={t("versionDown")} aria-label={t("versionDown")} onClick={() => void c.setVersion(row.key, { delta: -1 })}>
          <IconMinus size={13} />
        </button>
        {editing ? (
          <input
            className="vinput"
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === "Enter") commit();
              if (e.key === "Escape") setEditing(false);
            }}
          />
        ) : (
          <span
            className={`qd-ver${editable ? " editable" : ""}`}
            title={editable ? "クリックで直接入力" : ""}
            onClick={() => {
              if (!editable) return;
              setDraft(String(row.version ?? ""));
              setEditing(true);
            }}
          >
            {row.version === null ? "—" : formatVersion(row.version, cfg.version.format)}
          </span>
        )}
        <button className="icon sm" disabled={!editable} title={t("versionUp")} aria-label={t("versionUp")} onClick={() => void c.setVersion(row.key, { delta: 1 })}>
          <IconPlus size={13} />
        </button>
        <button className="icon sm" disabled={!row.paths[0] || !st.connected} title={t("openFolder")} aria-label={t("openFolder")} onClick={() => void c.openFolderOf(row.key)}>
          <IconFolder size={13} />
        </button>
        <span className="grow" />
        {row.state === "conflict" ? (
          <button className="sm" disabled={busy} onClick={() => c.promptConflict(row.key)}>
            上書き / 番号を上げる…
          </button>
        ) : (
          row.state !== "done" && (
            <button className="sm" disabled={busy} onClick={() => void c.apply([row.key])}>
              この行に適用
            </button>
          )
        )}
      </div>
    </div>
  );
};

export const QueueView = () => {
  const c = useController();
  const st = useControllerState();
  const [openKey, setOpenKey] = useState<string | null>(null);
  // 撮影用: ?open=<コンポ名> の行を開く
  const wantOpen = initialOpenComp();
  const [openedOnce, setOpenedOnce] = useState(false);
  if (wantOpen && !openedOnce) {
    const r = st.rows.find((x) => x.item.compName === wantOpen && x.state !== "pending");
    if (r) {
      setOpenedOnce(true);
      setOpenKey(r.key);
    }
  }
  const [scrollTop, setScrollTop] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const rows = st.rows;
  const virtual = rows.length > VIRTUAL_THRESHOLD;
  const viewH = listRef.current?.clientHeight ?? 600;
  const first = virtual ? Math.max(0, Math.floor(scrollTop / ROW_H) - 5) : 0;
  const last = virtual ? Math.min(rows.length, Math.ceil((scrollTop + viewH) / ROW_H) + 5) : rows.length;
  const disabled = st.busy || st.project.rendering || !st.connected;
  const openRow = rows.find((r) => r.key === openKey) ?? null;
  const toggle = (k: string) => setOpenKey(openKey === k ? null : k);

  return (
    <div className="queue-view">
      <div className="main-actions">
        <button className="primary big" disabled={disabled} onClick={() => void c.addSelected()} title="プロジェクトパネルで選んだコンポをレンダーキューに入れて、出力先・名前・テンプレートを設定します">
          <IconPlus size={14} stroke={2.25} />
          選択コンポを追加
        </button>
        <button className="big" disabled={disabled || rows.length === 0} onClick={() => void c.apply()} title="キューのすべてのアイテムに設定を適用します">
          <IconWand size={14} stroke={1.75} />
          {t("applyAll")}
        </button>
      </div>
      <div className="qlist" ref={listRef} onScroll={(e: UIEvent<HTMLDivElement>) => virtual && setScrollTop(e.currentTarget.scrollTop)}>
        {rows.length === 0 && (
          <div className="empty">
            <div>キューは空です</div>
            <div className="muted">プロジェクトパネルでコンポを選んで「選択コンポを追加」を押してください</div>
          </div>
        )}
        {virtual && <div style={{ height: first * ROW_H }} />}
        {rows.slice(first, last).map((r) => (
          <div key={r.key}>
            <Row row={r} open={openKey === r.key} onToggle={() => toggle(r.key)} />
            {!virtual && openKey === r.key && <Detail row={r} />}
          </div>
        ))}
        {virtual && <div style={{ height: (rows.length - last) * ROW_H }} />}
      </div>
      {virtual && openRow && <Detail row={openRow} />}
    </div>
  );
};
