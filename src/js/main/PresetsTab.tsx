// プリセットタブ (DESIGN.md 9章・8章・F-07・F-09・F-10)
// プリセットの一覧と編集、OM テンプレートの選択、命名テンプレート (トークンのパレット付き)、選択中のコンポでのライブプレビュー
import { useEffect, useState } from "react";
import type { OMPreset, Preset, RbmConfig } from "../core/types";
import { Field, Section, TemplateField, TextInput } from "./components";
import { ctxFor, previewEnv, previewOutput } from "./preview";
import { useController, useControllerState } from "./useController";

const newId = (presets: Preset[], base: string) => {
  const slug = base.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "preset";
  let id = slug;
  for (let i = 2; presets.some((p) => p.id === id); i++) id = `${slug}-${i}`;
  return id;
};

/** テンプレート名の選択 (AE の一覧にないものも入力できる) */
const TemplatePicker = ({ value, options, onChange, placeholder }: { value: string; options: string[]; onChange: (v: string) => void; placeholder: string }) => {
  const known = !value || options.includes(value);
  return (
    <>
      <select value={known ? value : "__custom"} onChange={(e) => onChange(e.target.value === "__custom" ? value || " " : e.target.value)}>
        <option value="">{placeholder}</option>
        {options.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
        <option value="__custom">{known ? "名前を入力…" : `${value} (AE に未登録)`}</option>
      </select>
      {!known && <TextInput value={value.trim()} onChange={onChange} invalid={options.length > 0} />}
    </>
  );
};

const OMCard = ({
  om,
  index,
  preset,
  config,
  onChange,
  onRemove,
  canRemove,
}: {
  om: OMPreset;
  index: number;
  preset: Preset;
  config: RbmConfig;
  onChange: (om: OMPreset) => void;
  onRemove: () => void;
  canRemove: boolean;
}) => {
  const c = useController();
  const st = useControllerState();
  const p = previewEnv(st, config, c.templateInfo, c.files.userName());
  const ctx = ctxFor(p, preset, om);
  const tpl = om.fileName.trim() || config.naming.fileName;
  const out = previewOutput(p, preset, om, tpl);
  const info = om.template ? c.templateInfo[om.template] : undefined;
  const missing = om.template && st.templates.om.length > 0 && !st.templates.om.includes(om.template);
  return (
    <div className="card">
      <div className="card-head">
        <span className="muted">OM {index + 1}</span>
        <span className="grow" />
        <button className="mini danger" disabled={!canRemove} onClick={onRemove} title="この出力モジュールを削除">
          ×
        </button>
      </div>
      <Field label="ラベル" hint="{omLabel} で命名に使えます">
        <TextInput value={om.label} onChange={(v) => onChange({ ...om, label: v })} />
      </Field>
      <Field label="OM テンプレート">
        <TemplatePicker value={om.template} options={st.templates.om} onChange={(v) => onChange({ ...om, template: v })} placeholder="(変更しない)" />
      </Field>
      {missing && <div className="hint err-text">この AE には未登録です。適用するとエラーになります</div>}
      {info && <div className="hint">形式: {info.format || "?"} / 拡張子: .{info.ext}{info.isSequence ? " (連番)" : ""}</div>}
      <TemplateField
        label="ファイル名"
        value={om.fileName}
        placeholder={config.naming.fileName}
        onChange={(v) => onChange({ ...om, fileName: v })}
        ctx={ctx}
        customTokens={config.naming.customTokens.map((t) => t.name)}
        previewOverride={<span title={out.preview}>→ {out.preview}</span>}
      />
      {!om.fileName && <div className="hint">空なら設定の「ファイル名テンプレート」を使います</div>}
      {out.errors.length > 0 && <div className="preview bad">{out.errors.map((e) => e.message).join(" / ")}</div>}
    </div>
  );
};

export const PresetsTab = () => {
  const c = useController();
  const st = useControllerState();
  const config = st.loaded.config;
  const [editId, setEditId] = useState(st.selectedPresetId);
  useEffect(() => {
    void c.loadPreviewComp();
  }, [c]);
  const preset = config.presets.find((p) => p.id === editId) ?? config.presets[0];
  const commonIds = new Set((st.loaded.commonLayer.presets ?? []).map((p) => p.id));
  const fromCommon = st.loaded.source === "project" && commonIds.has(preset.id);

  const savePresets = (presets: Preset[]) => c.updateConfig({ ...config, presets });
  const update = (next: Preset) => savePresets(config.presets.map((p) => (p.id === preset.id ? next : p)));
  const add = (base?: Preset) => {
    const name = base ? `${base.name} のコピー` : "新しいプリセット";
    const p: Preset = base
      ? { ...JSON.parse(JSON.stringify(base)), id: newId(config.presets, name), name }
      : { id: newId(config.presets, name), name, renderSettingsTemplate: "", renderSettingsOverrides: {}, outputModules: [{ label: "master", template: "", fileName: "" }] };
    savePresets([...config.presets, p]);
    setEditId(p.id);
  };
  const remove = () => {
    if (config.presets.length <= 1) return;
    const rest = config.presets.filter((p) => p.id !== preset.id);
    c.updateConfig({ ...config, presets: rest, defaultPreset: config.defaultPreset === preset.id ? rest[0].id : config.defaultPreset });
    if (st.selectedPresetId === preset.id) c.setPreset(rest[0].id);
    setEditId(rest[0].id);
  };
  const overridesText = Object.entries(preset.renderSettingsOverrides)
    .map(([k, v]) => `${k}=${v}`)
    .join("\n");
  const comp = st.previewComp;

  return (
    <div className="tab">
      <div className="scroll">
        <Section title="プリセット">
          <div className="field">
            <select className="grow" value={preset.id} onChange={(e) => setEditId(e.target.value)}>
              {config.presets.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                  {p.id === config.defaultPreset ? " (既定)" : ""}
                </option>
              ))}
            </select>
            <button className="mini" onClick={() => add()} title="新しいプリセット">
              ＋
            </button>
            <button className="mini" onClick={() => add(preset)} title="複製">
              ⧉
            </button>
            <button className="mini danger" onClick={remove} disabled={config.presets.length <= 1 || fromCommon} title={fromCommon ? "共通設定のプリセットは共通設定で削除します" : "削除"}>
              ×
            </button>
          </div>
          <Field label="名前">
            <TextInput value={preset.name} onChange={(v) => update({ ...preset, name: v })} invalid={!preset.name.trim()} />
          </Field>
          <Field label="ID" hint="コメント欄の preset= にはこの ID か名前を書きます">
            <span className="muted">{preset.id}</span>
            <span className="grow" />
            <button className="chip" disabled={config.defaultPreset === preset.id} onClick={() => c.updateConfig({ ...config, defaultPreset: preset.id })}>
              既定にする
            </button>
          </Field>
          <Field label="レンダリング設定">
            <TemplatePicker value={preset.renderSettingsTemplate} options={st.templates.rs} onChange={(v) => update({ ...preset, renderSettingsTemplate: v.trim() ? v : "" })} placeholder="(変更しない)" />
          </Field>
          <div className="field col">
            <label className="muted">レンダリング設定の上書き (1 行に キー=値。例: Quality=Best)</label>
            <textarea
              rows={2}
              defaultValue={overridesText}
              key={preset.id}
              onChange={(e) => {
                const o: Record<string, string | number | boolean> = {};
                for (const line of e.target.value.split(/\r?\n/)) {
                  const i = line.indexOf("=");
                  if (i <= 0) continue;
                  const k = line.slice(0, i).trim();
                  const v = line.slice(i + 1).trim();
                  o[k] = v === "true" ? true : v === "false" ? false : v !== "" && !isNaN(Number(v)) ? Number(v) : v;
                }
                update({ ...preset, renderSettingsOverrides: o });
              }}
            />
          </div>
        </Section>

        <Section title={`出力モジュール (${preset.outputModules.length})`}>
          <div className="muted">
            プレビュー: {comp ? `${comp.compName} (選択中のコンポ)` : st.rows[0] ? `${st.rows[0].item.compName} (キューの先頭)` : "サンプル SC01_C010"}
            <button className="chip" style={{ marginLeft: 6 }} onClick={() => void c.loadPreviewComp()}>
              選択中のコンポを取得
            </button>
          </div>
          {preset.outputModules.map((om, i) => (
            <OMCard
              key={i}
              om={om}
              index={i}
              preset={preset}
              config={config}
              canRemove={preset.outputModules.length > 1}
              onChange={(next) => update({ ...preset, outputModules: preset.outputModules.map((o, j) => (j === i ? next : o)) })}
              onRemove={() => update({ ...preset, outputModules: preset.outputModules.filter((_, j) => j !== i) })}
            />
          ))}
          <div className="row-buttons">
            <button
              className="chip"
              onClick={() =>
                update({ ...preset, outputModules: [...preset.outputModules, { label: `om${preset.outputModules.length + 1}`, template: "", fileName: "{comp}_{version}_{omLabel}" }] })
              }
            >
              ＋ 出力モジュールを追加 (例: 本番 + 確認用)
            </button>
          </div>
        </Section>

        <Section title="コンポ別の上書き (F-10)">
          <div className="hint" style={{ marginLeft: 0 }}>
            特定のコンポだけ別のプリセットや名前を使うには、コンポのコメント欄のタグに書きます。
            <br />
            例: <span className="tpl-text">[rbm v00 preset={preset.id}]</span>
            <br />
            例: <span className="tpl-text">[rbm v00 name="{"{comp}_check_{version}"}"]</span>
            <br />
            その他の キー=値 は {"{tag:キー}"} で命名に使えます。
          </div>
        </Section>
      </div>
    </div>
  );
};
