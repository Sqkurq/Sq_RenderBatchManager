// 設定タブ (DESIGN.md 9章「環境設定の項目」)。出力先・バージョン表記・命名はすべてここで変えられる。
// 各項目の横 (下) に、選択中のコンポでの結果をプレビュー表示する。
import { useEffect } from "react";
import { resolveRoot } from "../core/pathBuilder";
import { formatDate, formatFps, formatVersion, stripVersionSuffix, aepStem } from "../core/tokens";
import type { CustomToken, RbmConfig } from "../core/types";
import { Field, ListInput, MapEditor, NumberInput, Section, Select, TemplateField, TextInput, Toggle, pickFolder, pickOpenFile, pickSaveFile } from "./components";
import { ctxFor, previewEnv, previewOutput, previewTemplate } from "./preview";
import { useController, useControllerState } from "./useController";

const CustomTokensEditor = ({ config, update }: { config: RbmConfig; update: (c: RbmConfig) => void }) => {
  const c = useController();
  const st = useControllerState();
  const tokens = config.naming.customTokens;
  const set = (list: CustomToken[]) => update({ ...config, naming: { ...config.naming, customTokens: list } });
  const p = previewEnv(st, config, c.templateInfo, c.files.userName());
  const preset = config.presets.find((x) => x.id === st.selectedPresetId) ?? config.presets[0];
  const ctx = ctxFor(p, preset, preset.outputModules[0]);
  const change = (i: number, t: CustomToken) => set(tokens.map((x, j) => (j === i ? t : x)));
  const names = tokens.map((t) => t.name);
  return (
    <>
      {tokens.map((tok, i) => {
        const r = previewTemplate(`{${tok.name}}`, ctx);
        const dup = names.indexOf(tok.name) !== i;
        return (
          <div className="card" key={i}>
            <div className="card-head">
              <span className="tpl-text tok-rbm">{`{${tok.name || "?"}}`}</span>
              <span className="grow" />
              <button className="mini danger" onClick={() => set(tokens.filter((_, j) => j !== i))} title="削除">
                ×
              </button>
            </div>
            <Field label="名前">
              <TextInput value={tok.name} onChange={(v) => change(i, { ...tok, name: v.replace(/[{}|:\s]/g, "") })} invalid={!tok.name || dup} />
            </Field>
            <Field label="種類">
              <Select
                value={tok.type}
                options={[
                  { value: "fixed", label: "固定値" },
                  { value: "map", label: "変換表" },
                  { value: "regex", label: "正規表現" },
                  { value: "template", label: "組み合わせ" },
                ]}
                onChange={(type) => {
                  const base = { name: tok.name };
                  if (type === "fixed") change(i, { ...base, type, value: "" });
                  if (type === "map") change(i, { ...base, type, source: "{fps}", map: {}, fallback: "" });
                  if (type === "regex") change(i, { ...base, type, source: "{comp}", pattern: "", group: 1 });
                  if (type === "template") change(i, { ...base, type, value: "" });
                }}
              />
            </Field>
            {tok.type === "fixed" && (
              <Field label="値">
                <TextInput value={tok.value} onChange={(v) => change(i, { ...tok, value: v })} />
              </Field>
            )}
            {tok.type === "template" && (
              <TemplateField label="テンプレート" value={tok.value} onChange={(v) => change(i, { ...tok, value: v })} ctx={ctx} customTokens={names} showAe={false} />
            )}
            {tok.type === "map" && (
              <>
                <TemplateField label="元の値" value={tok.source} onChange={(v) => change(i, { ...tok, source: v })} ctx={ctx} customTokens={names} showAe={false} />
                <Field label="変換表">
                  <MapEditor value={tok.map} onChange={(m) => change(i, { ...tok, map: m })} keyPlaceholder="23.976" valuePlaceholder="2398" />
                </Field>
                <Field label="ないとき">
                  <TextInput value={tok.fallback ?? ""} placeholder="(元の値のまま)" onChange={(v) => change(i, { ...tok, fallback: v })} />
                </Field>
              </>
            )}
            {tok.type === "regex" && (
              <>
                <TemplateField label="対象" value={tok.source} onChange={(v) => change(i, { ...tok, source: v })} ctx={ctx} customTokens={names} showAe={false} />
                <Field label="正規表現" hint="名前付きグループ (?<shot>C\d+) は {re:shot} で取り出せます">
                  <TextInput value={tok.pattern} onChange={(v) => change(i, { ...tok, pattern: v })} className="tpl-text" />
                </Field>
                <Field label="グループ">
                  <TextInput
                    value={String(tok.group ?? 1)}
                    onChange={(v) => change(i, { ...tok, group: /^\d+$/.test(v) ? Number(v) : v || 1 })}
                  />
                </Field>
              </>
            )}
            <div className={`preview${r.errors.length ? " bad" : ""}`}>{r.errors.length ? r.errors.map((e) => e.message).join(" / ") : `→ ${r.text || "(空)"}`}</div>
          </div>
        );
      })}
      <div className="row-buttons">
        <button className="chip" onClick={() => set([...tokens, { name: `token${tokens.length + 1}`, type: "fixed", value: "" }])}>
          ＋ カスタムトークンを追加
        </button>
      </div>
    </>
  );
};

export const SettingsTab = () => {
  const c = useController();
  const st = useControllerState();
  const config = st.loaded.config;
  useEffect(() => {
    void c.loadPreviewComp();
  }, [c]);
  const update = (next: RbmConfig) => c.updateConfig(next);
  const o = config.output;
  const v = config.version;
  const n = config.naming;
  const setO = (patch: Partial<RbmConfig["output"]>) => update({ ...config, output: { ...o, ...patch } });
  const setV = (patch: Partial<RbmConfig["version"]>) => update({ ...config, version: { ...v, ...patch } });
  const setN = (patch: Partial<RbmConfig["naming"]>) => update({ ...config, naming: { ...n, ...patch } });

  const p = previewEnv(st, config, c.templateInfo, c.files.userName());
  const preset = config.presets.find((x) => x.id === st.selectedPresetId) ?? config.presets[0];
  const om = preset.outputModules[0];
  const ctx = ctxFor(p, preset, om);
  const root = resolveRoot(o.root, ctx);
  const out = previewOutput(p, preset, om, om.fileName.trim() || n.fileName);
  const customNames = n.customTokens.map((t) => t.name);
  const aep = st.project.aepPath;
  const now = new Date();

  return (
    <div className="tab">
      <div className="scroll">
        <Section title="保存先">
          <div className="muted" style={{ marginBottom: 4 }}>
            読み込み元: {st.loaded.source === "project" ? `プロジェクト設定 (${st.loaded.projectPath})` : `共通設定 (${c.configStore.commonPath()})`}
            <br />
            変更は入力が止まってから 0.5 秒後に読み込み元へ保存されます。
          </div>
          <div className="action-pair">
            <button onClick={() => void c.saveConfigTo("project")} disabled={!aep} title={aep ? "" : "プロジェクトが未保存です"}>
              このプロジェクトだけに保存
            </button>
            <button onClick={() => void c.saveConfigTo("common")}>共通設定として保存</button>
          </div>
          <div className="action-pair" style={{ marginTop: 4 }}>
            <button
              onClick={() => {
                const path = pickSaveFile("設定を書き出す", "rbm-settings.json", ["json"]);
                if (path) void c.exportConfig(path);
              }}
            >
              JSON を書き出す
            </button>
            <button
              onClick={() => {
                const path = pickOpenFile("設定を読み込む", ["json"]);
                if (path) void c.importConfig(path);
              }}
            >
              JSON を読み込む
            </button>
          </div>
          {st.loaded.sharingAeps.length > 0 && (
            <div className="hint" style={{ marginLeft: 0, marginTop: 4 }}>
              この設定を使っている .aep: {st.loaded.sharingAeps.join(", ")}
              {st.loaded.sharingAeps.length > 1 && <span className="warn-text"> (別案件なら .aep 名を変えてください)</span>}
            </div>
          )}
          {st.configErrors.length > 0 && (
            <div className="preview bad" style={{ marginLeft: 0 }}>
              誤りがあるため保存していません: {st.configErrors.join(" / ")}
            </div>
          )}
        </Section>

        <Section title="出力先">
          <div className="field">
            <span className="label">出力ルート</span>
            <TextInput value={o.root} onChange={(root) => setO({ root })} invalid={!o.root.trim() || root.errors.length > 0} className="tpl-text" />
            <button
              className="mini"
              title="フォルダを選ぶ"
              onClick={() => {
                const f = pickFolder("出力ルートを選ぶ", root.path);
                if (f) setO({ root: f });
              }}
            >
              …
            </button>
          </div>
          <div className="hint">.aep からの相対パス、または D:\Render や \\server\share のような絶対パス。{"{aepDir}"} = .aep のフォルダ</div>
          <div className={`preview${root.errors.length ? " bad" : ""}`}>{root.errors.length ? root.errors.map((e) => e.message).join(" / ") : `→ ${root.path}`}</div>
          <Field label="階層をミラー">
            <Toggle checked={o.mirrorHierarchy} onChange={(mirrorHierarchy) => setO({ mirrorHierarchy })} label="プロジェクトパネルと同じ階層に出力" />
          </Field>
          <Field label="使う深さ" hint="0 = 全階層。1 なら上から 1 階層目だけ">
            <NumberInput value={o.hierarchyDepth} min={0} max={50} onChange={(hierarchyDepth) => setO({ hierarchyDepth })} />
          </Field>
          <Field label="無視するフォルダ" hint="カンマ区切り (例: _precomp, 00_Assets)">
            <ListInput value={o.ignoreFolders} onChange={(ignoreFolders) => setO({ ignoreFolders })} placeholder="_precomp, 00_Assets" />
          </Field>
          <Field label="頭の番号除去">
            <Toggle checked={o.stripNumberPrefix} onChange={(stripNumberPrefix) => setO({ stripNumberPrefix })} label="01_Shots → Shots" />
          </Field>
          <Field label="コンポ名フォルダ" hint="連番 (PNG/EXR など) は常にコンポ名フォルダの中に書き出します">
            <Select
              value={o.compSubfolder}
              options={[
                { value: "auto", label: "連番のときだけ作る" },
                { value: "always", label: "常に作る" },
                { value: "never", label: "作らない (連番は作る)" },
              ]}
              onChange={(compSubfolder) => setO({ compSubfolder })}
            />
          </Field>
          <div className="hint">出力フォルダは適用したときに作ります</div>
          <div className={`preview${out.errors.length ? " bad" : ""}`} title={out.preview}>
            出力例 ({p.comp.compName}): {out.errors.length ? out.errors.map((e) => e.message).join(" / ") : out.preview}
          </div>
        </Section>

        <Section title="バージョン">
          <Field label="表記の書式" hint="{num:3} が数字 (3 桁)。例: v{num:3} → v004、V{num:2} → V04、r{num} → r4">
            <TextInput value={v.format} onChange={(format) => setV({ format })} invalid={!v.format.trim()} className="tpl-text" />
          </Field>
          <div className="preview">
            → {[0, 1, 12].map((x) => formatVersion(x, v.format)).join(", ")} … (コメント欄には常に v + 数字で保存)
          </div>
          <Field label="開始番号">
            <NumberInput value={v.start} min={0} max={9999} onChange={(start) => setV({ start })} />
          </Field>
          <Field label="管理モード">
            <Select
              value={v.mode}
              options={[
                { value: "comment", label: "コメント欄のタグ" },
                { value: "folderScan", label: "出力先を走査 (最大 +1)" },
                { value: "projectFile", label: ".aep のファイル名に合わせる" },
              ]}
              onChange={(mode) => setV({ mode })}
            />
          </Field>
          <Field label="増やすタイミング">
            <Select
              value={v.bumpOn}
              options={[
                { value: "renderDone", label: "書き出し成功時" },
                { value: "apply", label: "キュー投入時" },
              ]}
              onChange={(bumpOn) => setV({ bumpOn })}
            />
          </Field>
          <Field label="複製コンポ">
            <Toggle checked={v.resetOnDuplicate} onChange={(resetOnDuplicate) => setV({ resetOnDuplicate })} label={`開始番号 (${formatVersion(v.start, v.format)}) に戻す`} />
          </Field>
        </Section>

        <Section title="命名">
          <TemplateField
            label="ファイル名"
            value={n.fileName}
            onChange={(fileName) => setN({ fileName })}
            ctx={ctx}
            customTokens={customNames}
            previewOverride={<span>→ {out.preview.split("\\").pop()}</span>}
          />
          <TemplateField label="サブフォルダ" value={n.subfolder} onChange={(subfolder) => setN({ subfolder })} ctx={ctx} customTokens={customNames} placeholder="" showAe={false} />
          <div className="hint">階層の末尾に足すフォルダ (例: {"{comp}/{version}/"})。空ならなし</div>
          <Field label="連番の番号">
            <TextInput value={n.sequenceSuffix} onChange={(sequenceSuffix) => setN({ sequenceSuffix })} className="tpl-text" invalid={!/\[#+\]/.test(n.sequenceSuffix)} />
          </Field>
          <div className="hint"># の数が桁数。ファイル名に [#…] がないとき末尾に付けます (例: _[####] → _0000)</div>
          <Field label="日付の書式">
            <TextInput value={n.dateFormat} onChange={(dateFormat) => setN({ dateFormat })} />
          </Field>
          <div className="preview">→ {formatDate(now, n.dateFormat)} (YYYY YY MM DD HH mm ss)</div>
          <Field label="時刻の書式">
            <TextInput value={n.timeFormat} onChange={(timeFormat) => setN({ timeFormat })} />
          </Field>
          <div className="preview">→ {formatDate(now, n.timeFormat)}</div>
          <Field label="フレームレート">
            <Select
              value={n.fpsFormat}
              options={[
                { value: "decimal", label: `小数 (${formatFps(p.comp.frameRate, "decimal")})` },
                { value: "int", label: `整数 (${formatFps(p.comp.frameRate, "int")})` },
                { value: "p", label: `p 付き (${formatFps(p.comp.frameRate, "p")})` },
                { value: "nodot", label: `点なし (${formatFps(p.comp.frameRate, "nodot")})` },
              ]}
              onChange={(fpsFormat) => setN({ fpsFormat })}
            />
          </Field>
          <Field label="空白の扱い">
            <Select
              value={n.spaces}
              options={[
                { value: "keep", label: "そのまま" },
                { value: "underscore", label: "_ に置換" },
                { value: "remove", label: "削除" },
              ]}
              onChange={(spaces) => setN({ spaces })}
            />
          </Field>
          <div className="field col">
            <label className="muted">コーデック略称の変換表 (OMテンプレート名 → {"{codec}"})</label>
            <MapEditor value={n.codecAliases} onChange={(codecAliases) => setN({ codecAliases })} keyPlaceholder="RBM_ProRes422HQ" valuePlaceholder="PR422HQ" />
          </div>
          <div className="field col">
            <label className="muted">解像度の変換表 ({"{res}"})</label>
            <MapEditor value={n.resolutionAliases} onChange={(resolutionAliases) => setN({ resolutionAliases })} keyPlaceholder="1920x1080" valuePlaceholder="FHD" />
          </div>
          <Field label="ユーザー名" hint={`{user} に使う名前。空なら Windows のユーザー名 (${c.files.userName()})`}>
            <TextInput value={n.userName} onChange={(userName) => setN({ userName })} />
          </Field>
          <Field label="{project}">
            <Toggle checked={n.projectStripVersion} onChange={(projectStripVersion) => setN({ projectStripVersion })} label="末尾のバージョン表記を除く" />
          </Field>
          <Field label="除くバージョン表記" hint="正規表現をカンマ区切りで。{project} とプロジェクト設定のファイル名 (<基本名>.rbm.json) に使います">
            <ListInput value={n.versionStripPatterns} onChange={(versionStripPatterns) => setN({ versionStripPatterns })} />
          </Field>
          <div className="preview">→ {aep ? `${aepStem(aep)} → ${stripVersionSuffix(aepStem(aep), n.versionStripPatterns)}` : "(未保存)"}</div>
        </Section>

        <Section title="カスタムトークン">
          <CustomTokensEditor config={config} update={update} />
        </Section>

        <Section title="動作">
          <Field label="自動適用">
            <Toggle checked={config.autoApply} onChange={(autoApply) => update({ ...config, autoApply })} label="キューに入ったアイテムへ自動で適用" />
          </Field>
          <Field label="AE の確認">
            <Select
              value={config.watchMode}
              options={[
                { value: "manual", label: "操作したときだけ (推奨)" },
                { value: "poll", label: "一定間隔で確認" },
              ]}
              onChange={(watchMode) => update({ ...config, watchMode })}
            />
          </Field>
          <div className="hint">
            {config.watchMode === "manual"
              ? "更新ボタン・パネルにマウスを乗せたとき・レンダリングが終わったときだけ AE を見ます。長時間開いていても AE に負担をかけません"
              : "一定間隔で AE を見ます。レンダリング中は見ません"}
          </div>
          {config.watchMode === "poll" && (
            <Field label="確認の間隔" hint="ミリ秒 (500〜60000)。既定 1500">
              <NumberInput value={config.pollIntervalMs} min={500} max={60000} step={100} onChange={(pollIntervalMs) => update({ ...config, pollIntervalMs })} />
            </Field>
          )}
          <Field label="同名ファイル">
            <Select
              value={config.conflict}
              options={[
                { value: "ask", label: "確認する (上書き・番号を上げる・保留)" },
                { value: "warn", label: "確認せず保留" },
                { value: "bump", label: "空いている番号まで上げる" },
                { value: "overwrite", label: "上書き" },
              ]}
              onChange={(conflict) => update({ ...config, conflict })}
            />
          </Field>
          <Field label="性能ログ">
            <Toggle checked={config.perfLog} onChange={(perfLog) => update({ ...config, perfLog })} label="AE 側の処理時間をログに出す" />
          </Field>
          <Field label="言語">
            <Select
              value={config.language}
              options={[
                { value: "ja", label: "日本語" },
                { value: "en", label: "English (一部)" },
              ]}
              onChange={(language) => update({ ...config, language })}
            />
          </Field>
        </Section>
      </div>
    </div>
  );
};
