// パネルの状態とホスト連携をまとめるクラス。React からは subscribe / getState で使う。
// AE 側には状態を持たせず、管理状態はすべてここ (パネル側のメモリ) に持つ (DESIGN.md 10章・12-2章 #6)。
import { parseComment, tagDigits, writeTag } from "../core/commentTag";
import { formatDate, formatVersion } from "../core/tokens";
import { adjustVersion, bumpAfterRender, planRenderBumps } from "../core/versioning";
import { DEFAULT_CONFIG, configSchema, diffLayer, mergeConfig, type ConfigLayer } from "../core/config";
import { setLanguage } from "../main/i18n";
import { buildItemPlan, matchItemToRule, type PlanEnv, type TemplateInfoCache } from "../core/plan";
import { diffQueue, itemKey, keyedItems, type ItemState, type ManagedEntry } from "../core/queueDiff";
import type { ConflictMode, ProjectInfo, QueueItemSnapshot, RbmConfig } from "../core/types";
import type { CompInfo, HostAdapter, RenderFlagChange } from "../host/HostAdapter";
import { applyToItems, type ApplyOutcome } from "./applier";
import { ConfigStore, type ConfigSource, type LoadedConfig } from "./configStore";
import { FolderCache } from "./folderCache";
import type { FileStore } from "./fileStore";
import { Logger } from "./logger";
import { readTemplatesFromPrefs } from "./aePrefs";

export interface QueueRow {
  key: string;
  item: QueueItemSnapshot;
  state: ItemState;
  managed: boolean;
  version: number | null;
  presetId: string;
  /** 実際の出力パス (適用済み) または予定のパス (未適用・プレビュー) */
  paths: string[];
  planned: boolean;
  message?: string;
}

export interface ControllerState {
  hostKind: HostAdapter["kind"];
  connected: boolean;
  hostError: string | null;
  project: ProjectInfo;
  loaded: LoadedConfig;
  selectedPresetId: string;
  rows: QueueRow[];
  /** チェックした行 (キー)。適用で出力パスが変わってもキーを付け替えて残す */
  selection: string[];
  /** 詳細を開いている行 (キー) */
  expanded: string[];
  templates: { om: string[]; rs: string[] };
  busy: boolean;
  lastPollMs: number | null;
  /** ポーリングの状態 (性能ログ・画面表示用) */
  pollState: PollState;
  /** 設定の形式エラー (保存を止めている理由) */
  configErrors: string[];
  /** プリセット画面のライブプレビューに使うコンポ */
  previewComp: CompInfo | null;
  /** 未保存プロジェクトのダイアログを出す回数 (増えたら表示) */
  unsavedNotice: number;
  /** 同名ファイルの確認 (conflict = ask)。seq が増えたらダイアログを出す */
  conflictPrompt: ConflictPrompt | null;
}

export interface ConflictPrompt {
  seq: number;
  /** 管理キー (コンポID + 出力パス) */
  keys: string[];
  /** 既にあるファイル (表示用) */
  files: string[];
}

export type ConflictChoice = "overwrite" | "bump" | "hold";

/** 適用の上書き指定。presetId: プルダウンの代わりに使うプリセット (設定し直しで行のプリセットを保つ) */
export interface ApplyOpts {
  conflict?: ConflictMode;
  presetId?: string;
}

export type PollState = "idle" | "active" | "background" | "rendering" | "stopped";

const LS_TEMPLATE_INFO = "rbm.templateInfo";
const LS_PRESET = "rbm.selectedPreset";

const baseKey = (k: string) => k.replace(/#\d+$/, "");
const dirOf = (p: string) => p.slice(0, Math.max(0, p.lastIndexOf("\\")));

const loadLS = <T>(key: string, fallback: T): T => {
  try {
    const v = typeof localStorage !== "undefined" ? localStorage.getItem(key) : null;
    return v ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
};
const saveLS = (key: string, v: unknown) => {
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(key, JSON.stringify(v));
  } catch {
    /* 保存できなくても動作には影響しない */
  }
};

export class Controller {
  readonly log = new Logger();
  readonly configStore: ConfigStore;
  readonly folders = new FolderCache();
  private listeners = new Set<() => void>();
  private state: ControllerState;
  /** 管理しているアイテム (キー: コンポID + 出力パス) */
  readonly managed = new Map<string, ManagedEntry>();
  /** 管理外アイテムの一時的な状態 (保留・エラー) */
  private transient = new Map<string, { state: ItemState; message?: string }>();
  /** 今回と前回のキューだけを持つ (12-2章: 履歴を溜めない) */
  current: QueueItemSnapshot[] = [];
  previous: QueueItemSnapshot[] | null = null;
  templateInfo: TemplateInfoCache = loadLS<TemplateInfoCache>(LS_TEMPLATE_INFO, {});
  private disposed = false;
  private lastSnapshotMs = 0;
  /**
   * 新しくキューに入り、まだ適用していないアイテム (キー)。どの読み直しで見つけても次の機会に適用する。
   * キューに無くなったキーは読み直しのたびに外すので増え続けない
   */
  private pendingNew = new Set<string>();

  constructor(
    readonly host: HostAdapter,
    readonly files: FileStore,
  ) {
    this.configStore = new ConfigStore(files, this.log);
    this.state = {
      hostKind: host.kind,
      connected: false,
      hostError: null,
      project: { aepPath: null, rendering: false, open: false },
      loaded: { config: DEFAULT_CONFIG, source: "common", commonLayer: {}, projectLayer: null, projectPath: null, sharingAeps: [], errors: [] },
      selectedPresetId: loadLS<string>(LS_PRESET, DEFAULT_CONFIG.defaultPreset),
      rows: [],
      selection: [],
      expanded: [],
      templates: { om: [], rs: [] },
      busy: false,
      lastPollMs: null,
      pollState: "idle",
      configErrors: [],
      previewComp: null,
      unsavedNotice: 0,
      conflictPrompt: null,
    };
  }

  // ---------- 購読 ----------

  getState = (): ControllerState => this.state;
  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  protected set(patch: Partial<ControllerState>): void {
    if (this.disposed) return;
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l();
  }

  get config(): RbmConfig {
    return this.state.loaded.config;
  }

  env(): PlanEnv {
    return {
      config: this.config,
      selectedPresetId: this.state.selectedPresetId,
      aepPath: this.state.project.aepPath,
      now: new Date(),
      userName: this.files.userName(),
      templateInfo: this.templateInfo,
    };
  }

  // ---------- 起動・終了 ----------

  async start(): Promise<void> {
    try {
      const project = await this.host.getProjectInfo();
      this.set({ project, connected: true, hostError: null });
      await this.reloadConfig();
      await this.loadTemplates();
      await this.refresh(true);
    } catch (e) {
      this.set({ connected: false, hostError: (e as Error).message });
      this.log.error(`AE と接続できません: ${(e as Error).message}`);
    }
  }

  dispose(): void {
    this.disposed = true;
    void this.configStore.flush();
    this.configStore.dispose();
    this.listeners.clear();
  }

  async reloadConfig(): Promise<void> {
    const loaded = await this.configStore.load(this.state.project.aepPath);
    for (const e of loaded.errors) this.log.error(e);
    let preset = this.state.selectedPresetId;
    if (!loaded.config.presets.some((p) => p.id === preset)) preset = loaded.config.defaultPreset;
    if (!loaded.config.presets.some((p) => p.id === preset)) preset = loaded.config.presets[0].id;
    setLanguage(loaded.config.language);
    this.set({ loaded, selectedPresetId: preset, configErrors: [] });
    this.log.info(`設定を読み込みました (${loaded.source === "project" ? "プロジェクト設定: " + loaded.projectPath : "共通設定"})`);
  }

  async loadTemplates(): Promise<void> {
    try {
      let t = await this.host.listTemplates();
      if (!t) t = readTemplatesFromPrefs();
      if (t) this.set({ templates: t });
    } catch (e) {
      this.log.warn(`テンプレート一覧を取得できません: ${(e as Error).message}`);
    }
  }

  // ---------- キューの取得 ----------

  /** キューの詳細を取り直し、一覧を作り直す。baseline=true なら差分の基準を作り直す */
  async refresh(baseline = false): Promise<QueueItemSnapshot[]> {
    const r = await this.host.getQueueSnapshot(this.folders.knownIds());
    this.lastSnapshotMs = r.hostMs;
    const snap = r.data;
    this.folders.add(snap.folders);
    const items = snap.items.map((raw) => this.folders.toSnapshot(raw, snap.rootId));
    const prev = this.current;
    this.previous = baseline ? null : prev;
    this.current = items;
    this.set({ project: snap.project });
    this.restoreManaged(items);
    this.trackNewItems(baseline ? null : prev, items);
    this.rebuildRows();
    return items;
  }

  /** 前回の一覧になかった (RBM のルールにも合わない) アイテムを「新しいアイテム」として覚える */
  private trackNewItems(prev: QueueItemSnapshot[] | null, items: QueueItemSnapshot[]): void {
    const keyed = keyedItems(items);
    const present = new Set(keyed.map((k) => k.key));
    for (const k of this.pendingNew) if (!present.has(k)) this.pendingNew.delete(k);
    if (prev === null) return;
    const diff = diffQueue({ prev, next: items, managed: this.managedByKeyedKey(items), matchesRule: this.isRuleMatch });
    if (!diff.added.length) return;
    const added = new Set(diff.added);
    for (const { key, item } of keyed) if (added.has(item)) this.pendingNew.add(key);
  }

  /** まだ適用していない新しいアイテムがあるか (ポーラーが指紋に変化がなくても処理するため) */
  hasPendingNew(): boolean {
    return this.pendingNew.size > 0;
  }

  /** 新しく入ったアイテムだけに、プルダウンで選んでいるプリセットを適用する */
  protected async applyNewItems(): Promise<void> {
    if (!this.pendingNew.size || this.state.project.rendering || this.state.busy) return;
    const items = this.current;
    const target = keyedItems(items)
      .filter(({ key }) => this.pendingNew.has(key) && !this.managed.has(baseKey(key)))
      .filter(({ item }) => item.status !== "DONE" && item.status !== "RENDERING")
      .map(({ item }) => item);
    this.pendingNew.clear();
    if (!target.length) return;
    this.log.info(`新しく追加された ${target.length} 件に「${this.presetName()}」を適用します`);
    this.set({ busy: true });
    try {
      await this.applyItems(target, items);
    } finally {
      this.set({ busy: false });
    }
  }

  private presetName(): string {
    return this.config.presets.find((p) => p.id === this.state.selectedPresetId)?.name ?? this.state.selectedPresetId;
  }

  /** 再起動後など: 出力パスがルールと一致するアイテムを管理対象として復元する (10章) */
  protected restoreManaged(items: QueueItemSnapshot[]): void {
    const env = this.env();
    for (const { key, item } of keyedItems(items)) {
      const bk = baseKey(key);
      if (this.managed.has(bk)) continue;
      const parsed = parseComment(item.comment);
      const tag = parsed.kind === "ok" ? parsed.tag : null;
      const m = matchItemToRule(item, env, tag);
      if (!m.matched) continue;
      this.managed.set(bk, {
        key: bk,
        compId: item.compId,
        outputPaths: item.oms.map((o) => o.path),
        version: m.version ?? 0,
        state: item.status === "DONE" ? "done" : "applied",
        presetId: this.state.selectedPresetId,
        // 開く前に完了していたものは、ここで +1 しない (二重に上げないため)
        bumped: item.status === "DONE",
      });
    }
  }

  isRuleMatch = (item: QueueItemSnapshot): boolean => {
    const parsed = parseComment(item.comment);
    return matchItemToRule(item, this.env(), parsed.kind === "ok" ? parsed.tag : null).matched;
  };

  protected rebuildRows(): void {
    const env = this.env();
    const rows: QueueRow[] = keyedItems(this.current).map(({ key, item }) => {
      const m = this.managed.get(baseKey(key));
      if (m) {
        const state: ItemState = item.status === "DONE" ? "done" : m.state === "done" ? "applied" : m.state;
        return { key, item, state, managed: true, version: m.version, presetId: m.presetId, paths: item.oms.map((o) => o.path), planned: false, message: m.message };
      }
      const parsed = parseComment(item.comment);
      const tag = parsed.kind === "ok" ? parsed.tag : null;
      const t = this.transient.get(key);
      const version = tag ? tag.version : this.config.version.mode === "comment" ? null : null;
      const plan = buildItemPlan(item, env, version ?? this.config.version.start, tag);
      const paths = plan.oms.map((om) => (om.expected ?? om.movie).preview);
      let state: ItemState = t?.state ?? "pending";
      if (item.status === "DONE") state = "done";
      const message = t?.message ?? (parsed.kind === "broken" ? `タグが壊れています: ${parsed.reason}` : plan.errors[0]);
      return { key, item, state, managed: false, version, presetId: plan.preset.id, paths, planned: true, message };
    });
    this.set({ rows, selection: this.remapKeys(this.state.selection, rows), expanded: this.remapKeys(this.state.expanded, rows) });
  }

  /**
   * 前の一覧のキーを新しい一覧のキーに付け替える。
   * キーは出力パスを含むので、適用で出力先が変わるとキーも変わる。同じコンポ・同じキュー番号の行に引き継ぐ
   */
  private remapKeys(keys: string[], rows: QueueRow[]): string[] {
    if (!keys.length) return keys;
    const now = new Set(rows.map((r) => r.key));
    const old = new Map(this.state.rows.map((r) => [r.key, r]));
    const out = new Set<string>();
    for (const k of keys) {
      if (now.has(k)) {
        out.add(k);
        continue;
      }
      const o = old.get(k);
      const n = o && rows.find((r) => r.item.compId === o.item.compId && r.item.index === o.item.index);
      if (n) out.add(n.key);
    }
    return [...out];
  }

  // ---------- 適用 ----------

  /** 選択 (keys) またはすべてに適用する (F-02) */
  async apply(keys?: string[], opts: ApplyOpts = {}): Promise<ApplyOutcome[]> {
    if (this.state.busy) return [];
    if (this.state.project.rendering) {
      this.log.warn("レンダリング中は適用できません");
      return [];
    }
    this.set({ busy: true });
    try {
      this.folders.clear();
      const items = await this.refresh();
      const all = keyedItems(items);
      const target = all
        .filter(({ key }) => !keys || keys.includes(key))
        .filter(({ item }) => item.status !== "DONE" && item.status !== "RENDERING")
        .map(({ item }) => item);
      if (!target.length) {
        this.log.info("適用するアイテムがありません");
        return [];
      }
      return await this.applyItems(target, items, opts);
    } finally {
      this.set({ busy: false });
      await this.applyNewItems();
    }
  }

  /** チェックした行に、プルダウンで選んでいるプリセットを適用する */
  async applySelected(): Promise<ApplyOutcome[]> {
    const keys = this.state.selection;
    if (!keys.length) {
      this.log.warn("適用する行にチェックを入れてください");
      return [];
    }
    return this.apply(keys);
  }

  /** アイテムに適用し、管理状態を更新する */
  protected async applyItems(target: QueueItemSnapshot[], queue: QueueItemSnapshot[], opts: ApplyOpts = {}): Promise<ApplyOutcome[]> {
    const before = new Map(keyedItems(queue).map(({ key, item }) => [item, key]));
    const outcomes = await applyToItems(target, {
      host: this.host,
      files: this.files,
      log: this.log,
      env: {
        ...this.env(),
        ...(opts.conflict ? { config: { ...this.config, conflict: opts.conflict } } : {}),
        ...(opts.presetId ? { selectedPresetId: opts.presetId } : {}),
      },
      queue,
      onTiming: (label, hostMs, rt) => this.perf(label, hostMs, rt),
    });
    saveLS(LS_TEMPLATE_INFO, this.templateInfo);
    for (const o of outcomes) {
      const oldKey = before.get(o.item) ?? before.get(target.find((t) => t.compId === o.item.compId && t.index === o.item.index)!) ?? "";
      this.managed.delete(baseKey(oldKey));
      this.transient.delete(oldKey);
      this.pendingNew.delete(oldKey);
      if (o.state === "applied" || o.state === "conflict") {
        const k = itemKey(o.item.compId, o.paths);
        this.managed.set(k, { key: k, compId: o.item.compId, outputPaths: o.paths, version: o.version, state: o.state, presetId: o.presetId, message: o.message });
      } else {
        this.transient.set(oldKey, { state: o.state, message: o.message });
      }
    }
    if (outcomes.some((o) => o.state === "hold" && o.message?.includes("未保存"))) this.onUnsavedProject();
    // 同名ファイル: 「確認する」設定ならダイアログで選んでもらう
    const conflicts = outcomes.filter((o) => o.state === "conflict");
    if (conflicts.length && (opts.conflict ?? this.config.conflict) === "ask") {
      this.set({
        conflictPrompt: {
          seq: (this.state.conflictPrompt?.seq ?? 0) + 1,
          keys: conflicts.map((o) => itemKey(o.item.compId, o.paths)),
          files: conflicts.flatMap((o) => o.paths.map((p) => p.slice(p.lastIndexOf("\\") + 1))),
        },
      });
    }
    await this.refresh();
    return outcomes;
  }

  /** 未保存プロジェクト: 画面側で保存を促すダイアログを出す (5章) */
  protected onUnsavedProject(): void {
    this.set({ unsavedNotice: this.state.unsavedNotice + 1 });
    this.log.warn("プロジェクトが未保存のため保留にしました。保存してから適用してください");
  }

  perf(label: string, hostMs: number, roundTripMs: number): void {
    this.set({ lastPollMs: hostMs });
    if (this.config.perfLog) this.log.perf(`${label}: AE ${hostMs.toFixed(2)}ms / 往復 ${roundTripMs.toFixed(1)}ms`);
  }

  // ---------- 自動検知 (P3) ----------

  setPollState(p: PollState): void {
    if (p === this.state.pollState) return;
    const prev = this.state.pollState;
    this.set({ pollState: p });
    if (this.config.perfLog) this.log.perf(`ポーリング: ${prev} → ${p}`);
  }

  /** プロジェクトが切り替わった: 設定を読み直し、管理状態を作り直す (12章 #9) */
  async onProjectChanged(aepPath: string | null, open: boolean): Promise<void> {
    await this.configStore.flush();
    this.managed.clear();
    this.transient.clear();
    this.folders.clear();
    this.pendingNew.clear();
    this.set({ project: { aepPath, open, rendering: false }, selection: [], expanded: [] });
    this.log.info(`プロジェクトが切り替わりました: ${aepPath ?? (open ? "未保存" : "なし")}`);
    await this.reloadConfig();
    if (open) {
      await this.loadTemplates();
      await this.refresh(true);
    } else {
      this.current = [];
      this.previous = null;
      this.rebuildRows();
    }
  }

  onRenderingChanged(rendering: boolean): void {
    this.set({ project: { ...this.state.project, rendering } });
    this.log.info(rendering ? "レンダリングが始まりました (完了まで何も書き換えません)" : "レンダリングが終わりました");
  }

  /** 指紋が変わった: 詳細を取り直し、差分に応じて自動適用・完了処理をする (4章) */
  async onQueueChanged(): Promise<void> {
    const r0 = performance.now();
    const items = await this.refresh();
    this.perf("ポーリング (詳細)", this.lastSnapshotMs, performance.now() - r0);
    const diff = diffQueue({ prev: this.previous, next: items, managed: this.managedByKeyedKey(items), matchesRule: this.isRuleMatch });
    for (const k of diff.removedKeys) this.managed.delete(baseKey(k));
    if (diff.removedKeys.length) this.log.info(`キューから ${diff.removedKeys.length} 件のアイテムが外れました`);
    if (diff.completed.length) await this.onCompleted(diff.completed.map((c) => c.item));
    if (diff.added.length) this.log.info(`新しいアイテムを ${diff.added.length} 件検知しました`);
    // 新しく入ったアイテムだけに適用する (この読み直しより前に見つけていた分も含む)
    await this.applyNewItems();
  }

  /** keyedItems のキー (#n 付き) で引ける管理状態 */
  private managedByKeyedKey(items: QueueItemSnapshot[]): Map<string, ManagedEntry> {
    const out = new Map<string, ManagedEntry>();
    for (const { key } of keyedItems(items)) {
      const m = this.managed.get(baseKey(key));
      if (m) out.set(key, m);
    }
    for (const [k, m] of this.managed) if (!out.has(k)) out.set(k, m);
    return out;
  }

  /** 管理対象のアイテムが完了した (P4 で実装) */
  /**
   * 管理対象のアイテムが完了した (7章「バージョンが動くタイミング」2)。
   * コメント欄の vNNN を +1 し last= を更新する。同じコンポが複数あっても +1 は 1 回だけ。
   */
  protected async onCompleted(items: QueueItemSnapshot[]): Promise<void> {
    const cfg = this.config;
    const done: { compId: number; version: number; name: string }[] = [];
    for (const { key, item } of keyedItems(this.current)) {
      if (!items.includes(item)) continue;
      const m = this.managed.get(baseKey(key));
      if (!m) continue;
      m.bumped = true;
      m.state = "done";
      done.push({ compId: item.compId, version: m.version, name: item.compName });
      this.log.info(`書き出し完了: ${item.compName} (${formatVersion(m.version, cfg.version.format)}) → ${item.oms.map((o) => o.path).join(" , ")}`);
      for (const o of item.oms) this.files.invalidate(dirOf(o.path));
    }
    if (cfg.version.mode !== "comment" || cfg.version.bumpOn !== "renderDone" || !done.length) {
      this.rebuildRows();
      return;
    }
    const bumps = planRenderBumps(done);
    const comments = await this.host.getCompComments(bumps.map((b) => b.compId));
    const digits = tagDigits(cfg.version.format);
    const date = formatDate(new Date(), "YYYYMMDD");
    const changes: { compId: number; expected: string; next: string }[] = [];
    for (const b of bumps) {
      const name = done.find((d) => d.compId === b.compId)?.name ?? String(b.compId);
      const cur = comments.find((c) => c.compId === b.compId)?.comment;
      if (cur === null || cur === undefined) {
        this.log.warn(`${name}: コンポが見つからないためバージョンを更新できません`);
        continue;
      }
      const parsed = parseComment(cur);
      if (parsed.kind === "broken") {
        this.log.warn(`${name}: コメント欄のタグが壊れているためバージョンを更新しません (${parsed.reason})`);
        continue;
      }
      const tag = parsed.kind === "ok" ? parsed.tag : { version: b.version, entries: [] };
      const next = bumpAfterRender(tag, b.version, date);
      const w = writeTag(cur, next, digits);
      if (!w.ok) continue;
      changes.push({ compId: b.compId, expected: cur, next: w.comment });
      this.log.version(`${name}: 書き出し成功のためバージョンを ${formatVersion(next.version, cfg.version.format)} にしました (last=${formatVersion(b.version, cfg.version.format)})`);
    }
    if (changes.length) {
      const res = await this.host.setCompComments(changes, "RBM: バージョンを確定");
      for (const r of res) if (!r.ok) this.log.warn(`コンポ ${r.compId}: コメント欄が変更されていたためバージョンを更新できませんでした`);
    }
    await this.refresh();
  }

  // ---------- 選択・プリセット ----------

  setSelection(keys: string[]): void {
    this.set({ selection: keys });
  }
  /** すべての行をチェック / すべて外す */
  selectAll(on: boolean): void {
    this.set({ selection: on ? this.state.rows.map((r) => r.key) : [] });
  }
  /** from から to までの行をまとめてチェックする (Shift + クリック) */
  selectRange(fromKey: string, toKey: string): void {
    const keys = this.state.rows.map((r) => r.key);
    const a = keys.indexOf(fromKey);
    const b = keys.indexOf(toKey);
    if (a < 0 || b < 0) return this.toggleSelection(toKey);
    const s = new Set(this.state.selection);
    for (const k of keys.slice(Math.min(a, b), Math.max(a, b) + 1)) s.add(k);
    this.set({ selection: [...s] });
  }
  /** 行の詳細を開く / 閉じる (複数開ける) */
  toggleExpanded(key: string): void {
    const s = new Set(this.state.expanded);
    if (s.has(key)) s.delete(key);
    else s.add(key);
    this.set({ expanded: [...s] });
  }
  toggleSelection(key: string): void {
    const s = new Set(this.state.selection);
    if (s.has(key)) s.delete(key);
    else s.add(key);
    this.set({ selection: [...s] });
  }
  setPreset(id: string): void {
    saveLS(LS_PRESET, id);
    this.set({ selectedPresetId: id });
    this.rebuildRows();
  }

  /** 行の出力フォルダを開く */
  async openFolderOf(key: string): Promise<void> {
    const row = this.state.rows.find((r) => r.key === key);
    const path = row?.paths[0] ? dirOf(row.paths[0]) : "";
    if (!path) {
      this.log.warn("開く出力フォルダがありません");
      return;
    }
    await this.host.revealInExplorer(path);
  }

  /** 保留中の同名ファイルの行から、確認ダイアログを出し直す */
  promptConflict(key: string): void {
    const row = this.state.rows.find((r) => r.key === key);
    if (!row || row.state !== "conflict") return;
    this.set({
      conflictPrompt: {
        seq: (this.state.conflictPrompt?.seq ?? 0) + 1,
        keys: [itemKey(row.item.compId, row.paths)],
        files: row.paths.map((p) => p.slice(p.lastIndexOf("\\") + 1)),
      },
    });
  }

  /** 出力フォルダを開く (選択中の最初のアイテム、なければ出力ルート) */
  async openOutputFolder(): Promise<void> {
    const row = this.state.rows.find((r) => this.state.selection.includes(r.key)) ?? this.state.rows[0];
    const path = row?.paths[0] ? dirOf(row.paths[0]) : "";
    if (!path) {
      this.log.warn("開く出力フォルダがありません");
      return;
    }
    await this.host.revealInExplorer(path);
  }

  /**
   * キュー一覧からのバージョンの +1 / −1 / 直接入力 (7章「パネルからの操作」)。
   * その場でコメント欄に書き戻し、適用済みのアイテムは新しい番号で出力先を設定し直す。
   */
  async setVersion(key: string, op: { delta: number } | { set: number }): Promise<void> {
    await this.setVersions([key], op);
  }

  /**
   * 複数の行のバージョンをまとめて変える (チェックした行を V02 に揃える など)。
   * バージョンはコンポごと (コメント欄) なので、同じコンポの行は 1 回だけ書き、
   * そのコンポの適用済みの行はすべて新しい番号で設定し直す。取り消しは 1 回にまとめる
   */
  async setVersions(keys: string[], op: { delta: number } | { set: number }): Promise<void> {
    const cfg = this.config;
    if (this.state.busy || this.state.project.rendering) return;
    if (cfg.version.mode !== "comment") {
      this.log.warn("バージョンの手動変更は、管理モードが「コメント欄」のときだけ使えます");
      return;
    }
    const rows = this.state.rows.filter((r) => keys.includes(r.key) && r.state !== "done" && r.item.status !== "RENDERING");
    if (!rows.length) return;
    const byComp = new Map<number, QueueRow>();
    for (const r of rows) if (!byComp.has(r.item.compId)) byComp.set(r.item.compId, r);
    this.set({ busy: true });
    /** 設定し直す行。行ごとのプリセットを保つため、プリセット別に分ける */
    const reapply = new Map<string, string[]>();
    try {
      const comments = await this.host.getCompComments([...byComp.keys()]);
      const changes: { compId: number; expected: string; next: string }[] = [];
      const notes = new Map<number, string>();
      for (const [compId, row] of byComp) {
        const c = comments.find((x) => x.compId === compId);
        if (!c || c.comment === null) continue;
        const parsed = parseComment(c.comment);
        if (parsed.kind === "broken") {
          this.log.error(`${row.item.compName}: コメント欄のタグが壊れているため変更できません (${parsed.reason})`);
          continue;
        }
        const tag = parsed.kind === "ok" ? parsed.tag : { version: row.version ?? cfg.version.start, entries: [] };
        const nextV = adjustVersion(tag.version, op);
        if (nextV === tag.version && parsed.kind === "ok") continue;
        const w = writeTag(c.comment, { ...tag, version: nextV }, tagDigits(cfg.version.format));
        if (!w.ok) continue;
        changes.push({ compId, expected: c.comment, next: w.comment });
        notes.set(compId, `${row.item.compName}: バージョンを ${formatVersion(tag.version, cfg.version.format)} → ${formatVersion(nextV, cfg.version.format)} に変更しました`);
      }
      if (!changes.length) return;
      const res = await this.host.setCompComments(changes, changes.length > 1 ? "RBM: バージョンをまとめて変更" : "RBM: バージョンを変更");
      for (const r of res) {
        const name = byComp.get(r.compId)?.item.compName ?? String(r.compId);
        if (!r.ok) {
          this.log.warn(`${name}: コメント欄が変更されていたため書き戻せませんでした`);
          continue;
        }
        this.log.version(notes.get(r.compId) ?? name);
        for (const x of this.state.rows) {
          if (x.item.compId !== r.compId || !x.managed || x.state === "done" || x.item.status === "RENDERING") continue;
          reapply.set(x.presetId, [...(reapply.get(x.presetId) ?? []), x.key]);
        }
      }
    } finally {
      this.set({ busy: false });
    }
    if (reapply.size) {
      for (const [presetId, ks] of reapply) await this.apply(ks, { presetId });
    } else {
      await this.refresh();
      await this.applyNewItems();
    }
  }

  /**
   * 同名ファイルの確認ダイアログの答え。
   * overwrite: レンダリング対象に戻す (AE のレンダリングでそのまま上書きされる)
   * bump: 空いている番号まで上げて設定し直す / hold: 保留のまま
   */
  async resolveConflicts(choice: ConflictChoice): Promise<void> {
    const prompt = this.state.conflictPrompt;
    this.set({ conflictPrompt: null });
    if (!prompt || choice === "hold") {
      if (prompt) this.log.info(`同名ファイルの ${prompt.keys.length} 件は保留のままにしました`);
      return;
    }
    if (this.state.project.rendering) {
      this.log.warn("レンダリング中は変更できません");
      return;
    }
    if (choice === "bump") {
      const outs = await this.apply(prompt.keys, { conflict: "bump" });
      // 保留でレンダリング対象から外していたので戻す
      const back = outs.filter((o) => o.state === "applied");
      if (back.length) {
        await this.host.setRenderFlags(back.map((o) => ({ index: o.item.index, compId: o.item.compId, expectPaths: o.paths, render: true })));
        await this.refresh();
      }
      return;
    }
    const items = await this.refresh();
    const changes: RenderFlagChange[] = [];
    for (const { key, item } of keyedItems(items)) {
      const m = this.managed.get(baseKey(key));
      if (!m || !prompt.keys.includes(m.key)) continue;
      changes.push({ index: item.index, compId: item.compId, expectPaths: m.outputPaths, render: true });
    }
    const ok = changes.length ? await this.host.setRenderFlags(changes) : [];
    changes.forEach((c, i) => {
      const m = [...this.managed.values()].find((x) => x.compId === c.compId && x.outputPaths.join(";") === c.expectPaths.join(";"));
      if (!m) return;
      if (ok[i]) {
        m.state = "applied";
        m.message = "同名ファイルに上書きします";
        this.log.warn(`${c.expectPaths.map((p) => p.slice(p.lastIndexOf("\\") + 1)).join(" , ")} を上書きします (AE でレンダリングすると置き換わります)`);
      } else this.log.warn("キューが変わっていたため、上書きの設定ができませんでした。もう一度適用してください");
    });
    await this.refresh();
  }

  /** 更新ボタン: ポーラーに 1 回読ませる (index-react で設定する)。なければ直接読む */
  refreshHandler: (() => void) | null = null;
  requestRefresh(): void {
    if (this.refreshHandler) this.refreshHandler();
    else void this.onQueueChanged();
  }

  /** プロジェクトパネルで選んだコンポをレンダーキューに入れ、そのまま設定する (ワンボタン) */
  async addSelected(): Promise<void> {
    if (this.state.busy) return;
    if (this.state.project.rendering) {
      this.log.warn("レンダリング中は追加できません");
      return;
    }
    let added: { index: number; compId: number; name: string }[] = [];
    try {
      added = await this.host.addSelectedComps();
    } catch (e) {
      this.log.error(`キューに追加できませんでした: ${(e as Error).message}`);
      return;
    }
    if (!added.length) {
      this.log.warn("プロジェクトパネルでコンポを選んでから押してください");
      return;
    }
    this.log.info(`${added.map((a) => a.name).join(", ")} をレンダーキューに追加しました`);
    const items = await this.refresh();
    const idx = new Set(added.map((a) => a.index));
    const keys = keyedItems(items)
      .filter(({ item }) => idx.has(item.index))
      .map(({ key }) => key);
    await this.apply(keys);
  }

  // ---------- 設定 (P5) ----------

  /** 保存先の層に書く差分: 共通設定は既定値との差分、プロジェクト設定は共通設定との差分 */
  private layerFor(target: ConfigSource, config: RbmConfig): ConfigLayer {
    if (target === "common") return diffLayer(config, DEFAULT_CONFIG);
    return diffLayer(config, mergeConfig(this.state.loaded.commonLayer).config);
  }

  /** 形式チェック。不正ならエラーの一覧 */
  validateConfig(config: RbmConfig): string[] {
    const r = configSchema.safeParse(config);
    return r.success ? [] : r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
  }

  /** 設定を変更する。入力が止まってから 0.5 秒後に、今の読み込み元の層へ保存する */
  updateConfig(next: RbmConfig, target: ConfigSource = this.state.loaded.source): void {
    const errors = this.validateConfig(next);
    const loaded: LoadedConfig = { ...this.state.loaded, config: next };
    this.set({ loaded, configErrors: errors });
    if (errors.length) return; // 不正な間は保存しない
    if (target === "project" && !this.state.project.aepPath) return;
    const layer = this.layerFor(target, next);
    // 層 (commonLayer / projectLayer) は実際に保存できたときだけ更新する
    this.configStore.scheduleSave(target, layer, this.state.project.aepPath, next.naming.versionStripPatterns, () => {
      const key = target === "common" ? "commonLayer" : "projectLayer";
      this.set({ loaded: { ...this.state.loaded, [key]: layer } });
    });
    setLanguage(next.language);
    this.rebuildRows();
  }

  /** 「このプロジェクトだけに保存」/「共通設定として保存」 */
  async saveConfigTo(target: ConfigSource): Promise<void> {
    const cfg = this.config;
    const errors = this.validateConfig(cfg);
    if (errors.length) {
      this.log.error(`設定に誤りがあるため保存しません: ${errors[0]}`);
      return;
    }
    if (target === "project" && !this.state.project.aepPath) {
      this.log.warn("プロジェクトが未保存のため、プロジェクト設定は保存できません。保存後にもう一度押してください");
      return;
    }
    // 読み込み元と違う層へ保存するときは、読み込み元への保存待ちを捨てる (共通設定を書き換えずにプロジェクトへ移す)
    if (this.configStore.pendingTarget && this.configStore.pendingTarget !== target) this.configStore.cancel();
    else await this.configStore.flush();
    const layer = this.layerFor(target, cfg);
    try {
      const path = await this.configStore.saveNow(target, layer, this.state.project.aepPath, cfg.naming.versionStripPatterns);
      this.log.info(`設定を保存しました: ${path}`);
      if (target === "project") {
        this.set({ loaded: { ...this.state.loaded, source: "project", projectLayer: layer, projectPath: path } });
        await this.reloadConfig();
      } else {
        this.set({ loaded: { ...this.state.loaded, commonLayer: layer } });
        if (this.state.loaded.projectLayer) this.log.info("このプロジェクトにはプロジェクト設定があるため、そちらが優先されます");
      }
    } catch {
      /* ログ済み */
    }
  }

  async exportConfig(path: string): Promise<void> {
    await this.configStore.exportTo(path, this.config);
    this.log.info(`設定を書き出しました: ${path}`);
  }

  /** 設定 JSON を読み込み、今の設定に重ねる (保存先は今の読み込み元) */
  async importConfig(path: string): Promise<void> {
    try {
      const layer = await this.configStore.importFrom(path);
      const merged = mergeConfig(this.state.loaded.commonLayer, layer);
      if (merged.errors.length) throw new Error(merged.errors[0]);
      this.updateConfig(merged.config);
      this.log.info(`設定を読み込みました: ${path}`);
    } catch (e) {
      this.log.error(`設定を読み込めません: ${(e as Error).message}`);
    }
  }

  /** プリセットのライブプレビューに使うコンポ: 選択中のコンポ、なければキューの先頭 */
  async loadPreviewComp(): Promise<void> {
    try {
      const c = await this.host.getSelectedComp();
      if (c) {
        this.set({ previewComp: c });
        return;
      }
    } catch {
      /* 取れなければキューの先頭 */
    }
    const first = this.current[0];
    this.set({ previewComp: first ? { ...first, pixelAspect: undefined } : null });
  }

  async saveLogText(path: string): Promise<void> {
    await this.files.writeText(path, this.log.toText());
    this.log.info(`ログを保存しました: ${path}`);
  }
}
