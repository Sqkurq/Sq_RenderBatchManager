// キュータブ (DESIGN.md 9章)。各行にチェック、コンポ名、バージョン、プリセット、出力パス、状態。
// 200 件を超えたら見えている行だけ描画する (12-2章: 仮想スクロール)
import { useRef, useState, type UIEvent } from "react";
import type { ItemState } from "../core/queueDiff";
import { formatVersion } from "../core/tokens";
import type { QueueRow } from "../services/controller";
import { t, type Dict } from "./i18n";
import { useController, useControllerState } from "./useController";

const ROW_H = 42;
const VIRTUAL_THRESHOLD = 200;

const STATE_LABEL: Record<ItemState, keyof Dict> = {
  pending: "statePending",
  applied: "stateApplied",
  conflict: "stateConflict",
  error: "stateError",
  done: "stateDone",
  hold: "stateHold",
};

const Row = ({ row, selected, presetName, versionFormat }: { row: QueueRow; selected: boolean; presetName: string; versionFormat: string }) => {
  const c = useController();
  const st = useControllerState();
  const path = row.paths.join(" , ");
  const editable =
    st.loaded.config.version.mode === "comment" && row.state !== "done" && row.item.status !== "RENDERING" && !st.project.rendering && !st.busy;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const vText = row.version === null ? "v?" : formatVersion(row.version, versionFormat);
  const commit = () => {
    setEditing(false);
    const n = parseInt(draft.replace(/[^\d]/g, ""), 10);
    if (!isNaN(n)) void c.setVersion(row.key, { set: n });
  };
  return (
    <div className={`qrow${selected ? " selected" : ""}`} style={{ height: ROW_H }} onClick={() => c.toggleSelection(row.key)}>
      <div className="qline">
        <input type="checkbox" checked={selected} onChange={() => c.toggleSelection(row.key)} onClick={(e) => e.stopPropagation()} aria-label={row.item.compName} />
        <span className="qname" title={`#${row.item.index} ${row.item.compName}`}>
          {row.item.compName}
        </span>
        <span className={`badge ${row.state}`} title={row.message || ""}>
          {t(STATE_LABEL[row.state])}
        </span>
      </div>
      <div className="qline sub" onClick={(e) => e.stopPropagation()}>
        <span className="qversion">
          <button className="mini" disabled={!editable} title={t("versionDown")} onClick={() => void c.setVersion(row.key, { delta: -1 })}>
            −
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
              className="vtext"
              title="クリックで直接入力"
              onClick={() => {
                if (!editable) return;
                setDraft(String(row.version ?? ""));
                setEditing(true);
              }}
            >
              {vText}
            </span>
          )}
          <button className="mini" disabled={!editable} title={t("versionUp")} onClick={() => void c.setVersion(row.key, { delta: 1 })}>
            +
          </button>
        </span>
        <span className="qpreset" title={presetName}>
          {presetName}
        </span>
        <span className={`qpath${row.planned ? " planned" : ""}`} title={(row.planned ? "予定: " : "") + path + (row.message ? `\n${row.message}` : "")}>
          {path || "—"}
        </span>
      </div>
    </div>
  );
};

export const QueueTab = () => {
  const c = useController();
  const st = useControllerState();
  const [scrollTop, setScrollTop] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const cfg = st.loaded.config;
  const presetName = (id: string) => cfg.presets.find((p) => p.id === id)?.name ?? id;
  const rows = st.rows;
  const virtual = rows.length > VIRTUAL_THRESHOLD;
  const viewH = listRef.current?.clientHeight ?? 600;
  const first = virtual ? Math.max(0, Math.floor(scrollTop / ROW_H) - 5) : 0;
  const last = virtual ? Math.min(rows.length, Math.ceil((scrollTop + viewH) / ROW_H) + 5) : rows.length;
  const allSelected = rows.length > 0 && st.selection.length === rows.length;
  const disabled = st.busy || st.project.rendering || !st.connected;

  return (
    <div className="tab queue">
      <div className="qhead">
        <input
          type="checkbox"
          checked={allSelected}
          onChange={() => c.setSelection(allSelected ? [] : rows.map((r) => r.key))}
          aria-label="すべて選択"
          disabled={!rows.length}
        />
        <span className="muted">{rows.length} 件</span>
        {st.project.rendering && <span className="warn-text">{t("rendering")}</span>}
        <span className="grow" />
        <button className="mini" onClick={() => void c.refresh()} disabled={st.busy || !st.connected} title={t("refresh")}>
          ↻
        </button>
      </div>
      <div className="qlist" ref={listRef} onScroll={(e: UIEvent<HTMLDivElement>) => virtual && setScrollTop(e.currentTarget.scrollTop)}>
        {rows.length === 0 && <p className="empty">{t("emptyQueue")}</p>}
        {virtual && <div style={{ height: first * ROW_H }} />}
        {rows.slice(first, last).map((r) => (
          <Row key={r.key} row={r} selected={st.selection.includes(r.key)} presetName={presetName(r.presetId)} versionFormat={cfg.version.format} />
        ))}
        {virtual && <div style={{ height: (rows.length - last) * ROW_H }} />}
      </div>
      <div className="actions">
        <div className="action-pair">
          <button disabled={disabled || st.selection.length === 0} onClick={() => void c.apply(st.selection)}>
            {t("applySelected")}
          </button>
          <button className="primary" disabled={disabled || rows.length === 0} onClick={() => void c.apply()}>
            {t("applyAll")}
          </button>
        </div>
        <div className="action-pair">
          <button disabled={!st.connected} onClick={() => void c.openOutputFolder()}>
            {t("openFolder")}
          </button>
          {cfg.output.createFolders === "beforeRender" ? (
            <button disabled={disabled} onClick={() => void c.startRender()} title="出力フォルダを作ってからレンダリングを開始します">
              {t("startRender")}
            </button>
          ) : (
            <span />
          )}
        </div>
      </div>
    </div>
  );
};
