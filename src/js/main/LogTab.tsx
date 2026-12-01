// ログタブ (F-13): 適用、バージョン変更、警告、エラーを時系列で表示。クリアとテキスト保存
import { useEffect, useRef } from "react";
import type { LogLevel } from "../services/logger";
import { pickSaveFile } from "./components";
import { t } from "./i18n";
import { useController, useLogEntries } from "./useController";

const LEVEL: Record<LogLevel, string> = { info: "情報", warn: "警告", error: "エラー", version: "版", perf: "性能" };
const pad = (n: number) => String(n).padStart(2, "0");

export const LogTab = () => {
  const c = useController();
  const entries = useLogEntries();
  const ref = useRef<HTMLDivElement>(null);
  const last = entries.length ? entries[entries.length - 1].id : 0;
  useEffect(() => {
    const el = ref.current;
    if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 60) el.scrollTop = el.scrollHeight;
  }, [last]);
  return (
    <div className="tab">
      <div className="log-list" ref={ref}>
        {entries.length === 0 && <p className="empty">ログはまだありません</p>}
        {entries.map((e) => (
          <div key={e.id} className={`log-entry ${e.level}`}>
            <span className="log-time">{`${pad(e.time.getHours())}:${pad(e.time.getMinutes())}:${pad(e.time.getSeconds())}`}</span>
            <span className="log-level">{LEVEL[e.level]}</span>
            <span className="log-msg">{e.message}</span>
          </div>
        ))}
      </div>
      <div className="actions">
        <div className="action-pair">
          <button onClick={() => c.log.clear()} disabled={!entries.length}>
            {t("clear")}
          </button>
          <button
            disabled={!entries.length}
            onClick={() => {
              const d = new Date();
              const path = pickSaveFile("ログを保存", `rbm-log-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}.txt`, ["txt"]);
              if (path) void c.saveLogText(path);
            }}
          >
            {t("saveText")}
          </button>
        </div>
      </div>
    </div>
  );
};
