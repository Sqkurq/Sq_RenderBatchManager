import { useState } from "react";
import { t } from "./i18n";
import { LogTab } from "./LogTab";
import { PresetsTab } from "./PresetsTab";
import { QueueTab } from "./QueueTab";
import { SettingsTab } from "./SettingsTab";
import { initialTab, isShowcase } from "./showcase";
import { useController, useControllerState, useLogEntries } from "./useController";
import "./main.scss";

type Tab = "queue" | "presets" | "settings" | "log";

/** 上部バー (常時表示): プロジェクト名と設定の読み込み元、自動適用スイッチ、プリセット (9章) */
const TopBar = () => {
  const c = useController();
  const st = useControllerState();
  const cfg = st.loaded.config;
  const aep = st.project.aepPath;
  const projectName = !st.project.open ? t("noProject") : aep ? aep.split("\\").pop() : t("unsaved");
  const source = st.loaded.source === "project" ? t("sourceProject") : t("sourceCommon");
  return (
    <nav className="topbar">
      <div className="context-row">
        <span id="connection" className={st.connected ? "live" : ""} title={st.connected ? t("connected") : st.hostError ?? t("disconnected")} />
        <span className="context-value project" title={aep ?? ""}>
          {projectName}
        </span>
        <span className="source" title={st.loaded.projectPath ?? c.configStore.commonPath()}>
          {source}
        </span>
      </div>
      <div className="context-row">
        <label className="switch" title="レンダーキューに入ったアイテムへ自動でルールを適用します">
          <input type="checkbox" checked={cfg.autoApply} onChange={(e) => c.updateConfig({ ...cfg, autoApply: e.target.checked })} />
          <span>{t("autoApply")}</span>
        </label>
        <select className="grow" value={st.selectedPresetId} onChange={(e) => c.setPreset(e.target.value)} aria-label={t("preset")}>
          {cfg.presets.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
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
          <span id="conflict-title">⚠ 同名ファイルがあります</span>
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
  const [tab, setTab] = useState<Tab>(() => {
    const t0 = initialTab();
    return t0 === "presets" || t0 === "settings" || t0 === "log" ? t0 : "queue";
  });

  const logs = useLogEntries();
  const lastLog = logs[logs.length - 1];
  return (
    <div className="app">
      <TopBar />
      <div className="tabs" role="tablist">
        {(["queue", "presets", "settings", "log"] as Tab[]).map((k) => (
          <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? "tab-btn active" : "tab-btn"} onClick={() => setTab(k)}>
            {t(k === "queue" ? "tabQueue" : k === "presets" ? "tabPresets" : k === "settings" ? "tabSettings" : "tabLog")}
          </button>
        ))}
      </div>
      <main className="content">
        {tab === "queue" && <QueueTab />}
        {tab === "presets" && <PresetsTab />}
        {tab === "settings" && <SettingsTab />}
        {tab === "log" && <LogTab />}
      </main>
      <UnsavedDialog />
      <ConflictDialog />
      <footer className="statusbar">
        <span className={`status${lastLog?.level === "error" ? " error" : ""}`} title={lastLog?.message ?? ""}>
          {st.hostKind === "mock" && !isShowcase() ? t("mock") + " — " : ""}
          {lastLog?.message ?? t("appName")}
        </span>
      </footer>
    </div>
  );
};
