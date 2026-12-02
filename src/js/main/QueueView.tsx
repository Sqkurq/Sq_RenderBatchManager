// キュー画面 (メイン)。1 行 = チェック・状態アイコン・コンポ名・印 (連番 / 複数出力)・バージョン −/+。
// チェックした行には上部の「選択に適用」でまとめて適用し、一覧の上の帯でバージョンをまとめて変えられる。
// 行をクリックすると詳細 (プリセット・出力先・フォルダ) を開く。詳細は複数同時に開ける。
// 200 件を超えたら見えている行だけ描画し、詳細は一覧の下に出す (12-2章: 仮想スクロール)
import {
  IconAlertTriangle,
  IconChevronDown,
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
import { useEffect, useRef, useState, type MouseEvent, type UIEvent } from "react";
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
const stop = (e: MouseEvent) => e.stopPropagation();
/** "V02" / "v2" / "2" → 2 */
const parseVersion = (s: string): number | null => {
  const n = parseInt(s.replace(/[^\d]/g, ""), 10);
  return isNaN(n) ? null : n;
};

/** バージョンを変えられるか (コメント欄で管理していて、書き出し済み・レンダリング中でない) */
const useCanEditVersion = () => {
  const st = useControllerState();
  const base = st.loaded.config.version.mode === "comment" && !st.project.rendering && !st.busy && st.connected;
  return (row: QueueRow) => base && row.state !== "done" && row.item.status !== "RENDERING";
};

/** 行のバージョン: − 番号 +。番号をクリックすると直接入力 */
const VersionControl = ({ row }: { row: QueueRow }) => {
  const c = useController();
  const st = useControllerState();
  const editable = useCanEditVersion()(row);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const text = row.version === null ? "—" : formatVersion(row.version, st.loaded.config.version.format);
  const commit = () => {
    setEditing(false);
    const n = parseVersion(draft);
    if (n !== null && n !== row.version) void c.setVersion(row.key, { set: n });
  };
  return (
    <span className={`qver-ctl${editable ? "" : " locked"}`} onClick={stop}>
      <button className="vbtn" disabled={!editable} title={t("versionDown")} aria-label={t("versionDown")} onClick={() => void c.setVersion(row.key, { delta: -1 })}>
        <IconMinus size={10} stroke={2} />
      </button>
      {editing ? (
        <input
          className="vinput"
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onFocus={(e) => e.currentTarget.select()}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") commit();
            if (e.key === "Escape") setEditing(false);
          }}
        />
      ) : (
        <span
          className={`qver${editable ? " editable" : ""}${row.version === null ? " none" : ""}`}
          title={editable ? "クリックで直接入力" : ""}
          onClick={() => {
            if (!editable) return;
            setDraft(text === "—" ? "" : text);
            setEditing(true);
          }}
        >
          {text}
        </span>
      )}
      <button className="vbtn" disabled={!editable} title={t("versionUp")} aria-label={t("versionUp")} onClick={() => void c.setVersion(row.key, { delta: 1 })}>
        <IconPlus size={10} stroke={2} />
      </button>
    </span>
  );
};

const Row = ({ row, open, checked, onCheck }: { row: QueueRow; open: boolean; checked: boolean; onCheck: (shift: boolean) => void }) => {
  const c = useController();
  const s = STATE_ICON[row.state];
  const I = s.icon;
  const tip = `${t(s.label)}${row.message ? ` — ${row.message}` : ""}`;
  return (
    <div
      className={`qrow${open ? " open" : ""}${checked ? " checked" : ""}${row.state === "pending" ? " dim" : ""}`}
      style={{ height: ROW_H }}
      onClick={() => c.toggleExpanded(row.key)}
      title={tip}
      role="button"
      aria-expanded={open}
    >
      <input
        type="checkbox"
        className="qcheck"
        checked={checked}
        aria-label={`${row.item.compName} を選ぶ`}
        onClick={(e) => {
          e.stopPropagation();
          onCheck(e.shiftKey);
        }}
        onChange={() => undefined}
      />
      <I size={15} stroke={1.75} className={`sicon ${s.cls}`} aria-label={t(s.label)} />
      <span className="qname">{row.item.compName}</span>
      {isSequence(row) && <IconPhoto size={14} stroke={1.5} className="mark" aria-label="連番" />}
      {row.paths.length > 1 && (
        <span className="mark" title={`${row.paths.length} 出力`}>
          <IconStack2 size={14} stroke={1.5} aria-label={`${row.paths.length} 出力`} />
        </span>
      )}
      <VersionControl row={row} />
      <IconChevronDown size={12} stroke={1.75} className={`chev${open ? " open" : ""}`} aria-hidden />
    </div>
  );
};

/** 行の詳細: プリセット・出力先・メッセージ・フォルダ (同名ファイルなら上書き / 番号を上げる) */
const Detail = ({ row, showName = false }: { row: QueueRow; showName?: boolean }) => {
  const c = useController();
  const st = useControllerState();
  const cfg = st.loaded.config;
  const preset = cfg.presets.find((p) => p.id === row.presetId)?.name ?? row.presetId;
  const busy = st.busy || st.project.rendering || !st.connected;
  return (
    <div className="qdetail" onClick={stop}>
      <div className="qd-line">
        {showName && <span>{row.item.compName}</span>}
        <span className="muted">{preset}</span>
        {row.planned && <span className="muted">（予定）</span>}
        <span className="grow" />
        <button className="icon sm" disabled={!row.paths[0] || !st.connected} title={t("openFolder")} aria-label={t("openFolder")} onClick={() => void c.openFolderOf(row.key)}>
          <IconFolder size={13} />
        </button>
      </div>
      {row.paths.map((p, i) => (
        <div key={i} className="qd-path" title={p}>
          {row.paths.length > 1 ? `${i + 1}. ` : "→ "}
          {fileName(p) || "（出力先なし）"}
        </div>
      ))}
      {row.message && <div className={row.state === "error" ? "err-text" : row.state === "conflict" ? "warn-text" : "muted"}>{row.message}</div>}
      {row.state === "conflict" && (
        <div className="qd-actions">
          <button className="sm" disabled={busy} onClick={() => c.promptConflict(row.key)}>
            上書き / 番号を上げる…
          </button>
        </div>
      )}
    </div>
  );
};

/** 一覧の上の帯: すべて選択・選択数・選択した行のバージョンをまとめて変える */
const SelectionBar = () => {
  const c = useController();
  const st = useControllerState();
  const rows = st.rows;
  const n = st.selection.length;
  const all = n > 0 && n === rows.length;
  const boxRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (boxRef.current) boxRef.current.indeterminate = n > 0 && !all;
  }, [n, all]);
  const canEdit = useCanEditVersion();
  const editable = rows.some((r) => st.selection.includes(r.key) && canEdit(r));
  const [draft, setDraft] = useState("");
  const setAll = () => {
    const v = parseVersion(draft);
    if (v === null) return;
    void c.setVersions(st.selection, { set: v });
    setDraft("");
  };
  const placeholder = formatVersion(st.loaded.config.version.start + 1, st.loaded.config.version.format);
  return (
    <div className="qsel">
      <label className="qsel-all" title={all ? "すべて外す" : "すべて選ぶ"}>
        <input ref={boxRef} type="checkbox" className="qcheck" checked={all} onChange={() => c.selectAll(!all)} />
        <span className={n ? "" : "muted"}>{n ? `${n} 件選択` : "すべて選ぶ"}</span>
      </label>
      <span className="grow" />
      {n > 0 && (
        <span className="qsel-ver" title="チェックした行のバージョンをまとめて変えます">
          <button className="vbtn" disabled={!editable} title="まとめて −1" aria-label="まとめて −1" onClick={() => void c.setVersions(st.selection, { delta: -1 })}>
            <IconMinus size={10} stroke={2} />
          </button>
          <input
            className="vinput"
            value={draft}
            placeholder={placeholder}
            disabled={!editable}
            aria-label="バージョンを入力"
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") setAll();
            }}
          />
          <button className="vbtn" disabled={!editable} title="まとめて +1" aria-label="まとめて +1" onClick={() => void c.setVersions(st.selection, { delta: 1 })}>
            <IconPlus size={10} stroke={2} />
          </button>
          <button className="sm" disabled={!editable || parseVersion(draft) === null} onClick={setAll} title="入力した番号に揃えます">
            に揃える
          </button>
        </span>
      )}
    </div>
  );
};

export const QueueView = () => {
  const c = useController();
  const st = useControllerState();
  // 撮影用: ?open=<コンポ名> の行を開く
  const wantOpen = initialOpenComp();
  const openedOnce = useRef(false);
  useEffect(() => {
    if (!wantOpen || openedOnce.current) return;
    const r = st.rows.find((x) => x.item.compName === wantOpen && x.state !== "pending");
    if (r) {
      openedOnce.current = true;
      if (!st.expanded.includes(r.key)) c.toggleExpanded(r.key);
    }
  }, [wantOpen, st.rows, st.expanded, c]);
  const [scrollTop, setScrollTop] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  /** Shift + クリックの起点 */
  const anchor = useRef<string | null>(null);
  const rows = st.rows;
  const virtual = rows.length > VIRTUAL_THRESHOLD;
  const viewH = listRef.current?.clientHeight ?? 600;
  const first = virtual ? Math.max(0, Math.floor(scrollTop / ROW_H) - 5) : 0;
  const last = virtual ? Math.min(rows.length, Math.ceil((scrollTop + viewH) / ROW_H) + 5) : rows.length;
  const disabled = st.busy || st.project.rendering || !st.connected;
  const sel = new Set(st.selection);
  const open = new Set(st.expanded);
  const onCheck = (key: string, shift: boolean) => {
    if (shift && anchor.current && anchor.current !== key) c.selectRange(anchor.current, key);
    else c.toggleSelection(key);
    anchor.current = key;
  };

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
      {rows.length > 0 && <SelectionBar />}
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
            <Row row={r} open={open.has(r.key)} checked={sel.has(r.key)} onCheck={(shift) => onCheck(r.key, shift)} />
            {!virtual && open.has(r.key) && <Detail row={r} />}
          </div>
        ))}
        {virtual && <div style={{ height: (rows.length - last) * ROW_H }} />}
      </div>
      {virtual && open.size > 0 && (
        <div className="qdetails-dock">
          {rows
            .filter((r) => open.has(r.key))
            .map((r) => (
              <Detail key={r.key} row={r} showName />
            ))}
        </div>
      )}
    </div>
  );
};
