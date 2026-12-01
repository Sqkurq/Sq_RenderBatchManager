import { useEffect, useState } from "react";
import { t } from "./i18n";
import { QueueTab } from "./QueueTab";
import { subscribeTheme } from "./theme";
import { useController, useControllerState } from "./useController";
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

export const App = () => {
  const c = useController();
  const st = useControllerState();
  const [tab, setTab] = useState<Tab>("queue");

  useEffect(() => subscribeTheme(), []);

  const lastLog = c.log.list()[c.log.list().length - 1];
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
        {tab !== "queue" && <p className="empty">準備中</p>}
      </main>
      <footer className="statusbar">
        <span className={`status${lastLog?.level === "error" ? " error" : ""}`} title={lastLog?.message ?? ""}>
          {st.hostKind === "mock" ? t("mock") + " — " : ""}
          {lastLog?.message ?? t("appName")}
        </span>
      </footer>
    </div>
  );
};
