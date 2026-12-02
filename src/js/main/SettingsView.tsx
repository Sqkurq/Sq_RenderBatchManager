// 設定画面 (歯車から開く)。よく使う項目だけの「基本」と、「プリセット」「詳細」(すべての項目) に分ける。
import { IconFolder } from "@tabler/icons-react";
import { useEffect, useState } from "react";
import { resolveRoot } from "../core/pathBuilder";
import type { RbmConfig } from "../core/types";
import { Field, Section, Select, TemplateField, TextInput, Toggle, pickFolder } from "./components";
import { PresetsTab } from "./PresetsTab";
import { ctxFor, previewEnv, previewOutput } from "./preview";
import { SettingsTab } from "./SettingsTab";
import { initialTab } from "./showcase";
import { useController, useControllerState } from "./useController";

type Sub = "basic" | "presets" | "advanced";

/** よく使う項目: 出力ルート・階層ミラー・ファイル名・同名ファイル・自動適用・保存先 */
const BasicSettings = () => {
  const c = useController();
  const st = useControllerState();
  const config = st.loaded.config;
  useEffect(() => {
    void c.loadPreviewComp();
  }, [c]);
  const update = (next: RbmConfig) => c.updateConfig(next);
  const o = config.output;
  const n = config.naming;
  const p = previewEnv(st, config, c.templateInfo, c.files.userName());
  const preset = config.presets.find((x) => x.id === st.selectedPresetId) ?? config.presets[0];
  const om = preset.outputModules[0];
  const ctx = ctxFor(p, preset, om);
  const root = resolveRoot(o.root, ctx);
  const out = previewOutput(p, preset, om, om.fileName.trim() || n.fileName);
  const aep = st.project.aepPath;

  return (
    <div className="scroll">
      <Section title="出力先">
        <div className="field">
          <span className="label">出力ルート</span>
          <TextInput value={o.root} onChange={(v) => update({ ...config, output: { ...o, root: v } })} invalid={!o.root.trim() || root.errors.length > 0} className="tpl-text" />
          <button
            className="icon sm"
            title="フォルダを選ぶ"
            aria-label="フォルダを選ぶ"
            onClick={() => {
              const f = pickFolder("出力ルートを選ぶ", root.path);
              if (f) update({ ...config, output: { ...o, root: f } });
            }}
          >
            <IconFolder size={13} />
          </button>
        </div>
        <Field label="AE の階層">
          <Toggle checked={o.mirrorHierarchy} onChange={(mirrorHierarchy) => update({ ...config, output: { ...o, mirrorHierarchy } })} label="プロジェクトパネルと同じフォルダ階層に出す" />
        </Field>
        <TemplateField
          label="ファイル名"
          value={n.fileName}
          onChange={(fileName) => update({ ...config, naming: { ...n, fileName } })}
          ctx={ctx}
          customTokens={n.customTokens.map((t) => t.name)}
        />
        <div className={`preview${out.errors.length ? " bad" : ""}`} title={out.preview}>
          {out.errors.length ? out.errors.map((e) => e.message).join(" / ") : `例: ${out.preview}`}
        </div>
      </Section>

      <Section title="動作">
        <Field label="自動適用">
          <Toggle checked={config.autoApply} onChange={(autoApply) => update({ ...config, autoApply })} label="キューで見つけたアイテムに自動で適用" />
        </Field>
        <Field label="同名ファイル">
          <Select
            value={config.conflict}
            options={[
              { value: "ask", label: "確認する" },
              { value: "warn", label: "確認せず保留" },
              { value: "bump", label: "番号を上げる" },
              { value: "overwrite", label: "上書き" },
            ]}
            onChange={(conflict) => update({ ...config, conflict })}
          />
        </Field>
      </Section>

      <Section title="保存先">
        <div className="muted" style={{ marginBottom: 4 }}>
          {st.loaded.source === "project" ? "このプロジェクトの設定" : "共通設定"}に自動で保存されます
        </div>
        <div className="action-pair">
          <button onClick={() => void c.saveConfigTo("project")} disabled={!aep} title={aep ? "<基本名>.rbm.json を .aep の横に作ります" : "プロジェクトが未保存です"}>
            このプロジェクトだけに保存
          </button>
          <button onClick={() => void c.saveConfigTo("common")}>共通設定として保存</button>
        </div>
        {st.configErrors.length > 0 && <div className="preview bad">誤りがあるため保存していません: {st.configErrors.join(" / ")}</div>}
      </Section>
      <p className="muted" style={{ padding: "0 2px" }}>
        バージョン表記・フォルダの細かい規則・カスタムトークンなどは「詳細」にあります。
      </p>
    </div>
  );
};

export const SettingsView = () => {
  const [sub, setSub] = useState<Sub>(() => {
    const t0 = initialTab();
    return t0 === "presets" ? "presets" : t0 === "advanced" ? "advanced" : "basic";
  });
  return (
    <div className="tab">
      <div className="tabs" role="tablist">
        {(
          [
            ["basic", "基本"],
            ["presets", "プリセット"],
            ["advanced", "詳細"],
          ] as [Sub, string][]
        ).map(([k, label]) => (
          <button key={k} role="tab" aria-selected={sub === k} className={sub === k ? "tab-btn active" : "tab-btn"} onClick={() => setSub(k)}>
            {label}
          </button>
        ))}
      </div>
      {sub === "basic" && <BasicSettings />}
      {sub === "presets" && <PresetsTab />}
      {sub === "advanced" && <SettingsTab />}
    </div>
  );
};
