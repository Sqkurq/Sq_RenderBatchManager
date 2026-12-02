import { IconAlertTriangle, IconArrowLeft, IconChecks, IconListDetails, IconRefresh, IconSettings } from "@tabler/icons-react";
import { useState } from "react";
import { t } from "./i18n";
import { LogTab } from "./LogTab";
import { QueueView } from "./QueueView";
import { SettingsView } from "./SettingsView";
import { initialTab, isShowcase } from "./showcase";
import { useController, useControllerState, useLogEntries } from "./useController";
import "./main.scss";

/** 画面: キュー (メイン)・設定 (歯車)・ログ (下のアイコン) */
type Screen = "queue" | "settings" | "log";

const SCREEN_TITLE: Record<Exclude<Screen, "queue">, string> = { settings: "設定", log: "ログ" };

/** 上部バー: 接続・プロジェクト名・更新・設定。2 行目にプリセットと自動適用 */
const TopBar = ({ screen, setScreen }: { screen: Screen; setScreen: (s: Screen) => void }) => {
  const c = useController();
  const st = useControllerState();
  const cfg = st.loaded.config;
  const aep = st.project.aepPath;
  const projectName = !st.project.open ? t("noProject") : aep ? aep.split("\\").pop() : t("unsaved");
  const source = st.loaded.source === "project" ? "このプロジェクトの設定" : "共通設定";
  const nSel = st.selection.length;
  if (screen !== "queue") {
    return (
      <nav className="topbar">
        <div className="bar-row">
          <button className="icon" onClick={() => setScreen("queue")} title="キューに戻る" aria-label="キューに戻る">
            <IconArrowLeft size={15} />
          </button>
          <span className="bar-title">{SCREEN_TITLE[screen]}</span>
          <span className="source" title={st.loaded.projectPath ?? c.configStore.commonPath()}>
            {source}
          </span>
        </div>
      </nav>
    );
  }
  return (
    <nav className="topbar">
      <div className="bar-row">
        <span id="connection" className={st.connected ? "live" : ""} title={st.connected ? t("connected") : st.hostError ?? t("disconnected")} />
        <span className="bar-title" title={`${aep ?? ""}
設定: ${source}`}>
          {projectName}
        </span>
        <button className="icon" onClick={() => c.requestRefresh()} disabled={st.busy || !st.connected} title="AE のキューを読み直す" aria-label="更新">
          <IconRefresh size={15} />
        </button>
        <button className="icon" onClick={() => setScreen("settings")} title="設定" aria-label="設定">
          <IconSettings size={15} />
        </button>
      </div>
      <div className="bar-row">
        <select
          className="grow"
          value={st.selectedPresetId}
          onChange={(e) => c.setPreset(e.target.value)}
          aria-label={t("preset")}
          title="適用に使うプリセット。キューに新しく入ったアイテムにも自動でこのプリセットを適用します"
        >
          {cfg.presets.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <button
          className="apply-sel"
          disabled={!nSel || st.busy || st.project.rendering || !st.connected}
          onClick={() => void c.applySelected()}
          title={nSel ? `チェックした ${nSel} 件にこのプリセットを適用します` : "キューの行にチェックを入れると、まとめて適用できます"}
        >
          <IconChecks size={14} stroke={1.75} />
          選択に適用{nSel ? ` (${nSel})` : ""}
        </button>
      </div>
    </nav>
  );
};

/** 未保存プロジェクトで適用しようとしたとき (5章「例外処理」) */
const UnsavedDialog = () => {
  const st = useControllerState();
  const [seen, setSeen] = useState(st.unsavedNotice);
  if (st.unsavedNotice === seen) return null;
  return (
    <div className="dialog-backdrop" role="dialog" aria-modal="true" aria-labelledby="unsaved-title">
      <div className="dialog">
        <div className="dialog-heading">
          <span id="unsaved-title">{t("unsavedTitle")}</span>
          <button className="mini" onClick={() => setSeen(st.unsavedNotice)} aria-label={t("close")}>
            ×
          </button>
        </div>
        <p>{t("unsavedBody")}</p>
        <button className="primary" style={{ width: "100%" }} onClick={() => setSeen(st.unsavedNotice)}>
          OK
        </button>
      </div>
    </div>
  );
};

/** 同名ファイルの確認 (設定「同名ファイル」= 確認する) */
const ConflictDialog = () => {
  const c = useController();
  const st = useControllerState();
  const p = st.conflictPrompt;
  if (!p) return null;
  const shown = p.files.slice(0, 4);
  return (
    <div className="dialog-backdrop" role="dialog" aria-modal="true" aria-labelledby="conflict-title">
      <div className="dialog">
        <div className="dialog-heading">
          <span id="conflict-title" className="dialog-title">
            <IconAlertTriangle size={14} className="sicon warn" />
            同名ファイルがあります
          </span>
        </div>
        <p className="muted">次の出力先にはすでにファイルがあります ({p.keys.length} 件)。</p>
        <div className="conflict-files">
          {shown.map((f) => (
            <div key={f}>{f}</div>
          ))}
          {p.files.length > shown.length && <div className="muted">ほか {p.files.length - shown.length} 件</div>}
        </div>
        <div className="dialog-actions">
          <button className="primary" onClick={() => void c.resolveConflicts("overwrite")} title="レンダリング対象に戻します。AE でレンダリングすると上書きされます">
            上書きしてレンダリング
          </button>
          <button onClick={() => void c.resolveConflicts("bump")}>番号を上げる</button>
          <button onClick={() => void c.resolveConflicts("hold")}>保留</button>
        </div>
      </div>
    </div>
  );
};

export const App = () => {
  const st = useControllerState();
  const [screen, setScreen] = useState<Screen>(() => {
    const t0 = initialTab();
    return t0 === "settings" || t0 === "presets" || t0 === "advanced" ? "settings" : t0 === "log" ? "log" : "queue";
  });
  const logs = useLogEntries();
  const lastLog = logs[logs.length - 1];
  const status = st.project.rendering ? "レンダリング中 — 終わると自動で更新します" : lastLog?.message ?? t("appName");
  return (
    <div className="app">
      <TopBar screen={screen} setScreen={setScreen} />
      <main className="content">
        {screen === "queue" && <QueueView />}
        {screen === "settings" && <SettingsView />}
        {screen === "log" && <LogTab />}
      </main>
      <UnsavedDialog />
      <ConflictDialog />
      <footer className="statusbar">
        <span className={`status${!st.project.rendering && lastLog?.level === "error" ? " error" : ""}${st.project.rendering ? " busy" : ""}`} title={lastLog?.message ?? ""}>
          {st.hostKind === "mock" && !isShowcase() ? t("mock") + " — " : ""}
          {status}
        </span>
        <button
          className={`icon sm${screen === "log" ? " on" : ""}`}
          onClick={() => setScreen(screen === "log" ? "queue" : "log")}
          title="ログ"
          aria-label="ログ"
        >
          <IconListDetails size={13} />
        </button>
      </footer>
    </div>
  );
};
