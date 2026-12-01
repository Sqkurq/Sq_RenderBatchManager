// パネルの状態とホスト連携をまとめるクラス。React からは subscribe / getState で使う。
// AE 側には状態を持たせず、管理状態はすべてここ (パネル側のメモリ) に持つ (DESIGN.md 10章・12-2章 #6)。
import { parseComment } from "../core/commentTag";
import { DEFAULT_CONFIG } from "../core/config";
import { buildItemPlan, matchItemToRule, type PlanEnv, type TemplateInfoCache } from "../core/plan";
import { diffQueue, itemKey, keyedItems, type ItemState, type ManagedEntry } from "../core/queueDiff";
import type { ProjectInfo, QueueItemSnapshot, RbmConfig } from "../core/types";
import type { HostAdapter } from "../host/HostAdapter";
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
  selection: string[];
  templates: { om: string[]; rs: string[] };
  busy: boolean;
  lastPollMs: number | null;
  /** ポーリングの状態 (性能ログ・画面表示用) */
  pollState: PollState;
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
      templates: { om: [], rs: [] },
      busy: false,
      lastPollMs: null,
      pollState: "idle",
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
    this.set({ loaded, selectedPresetId: preset });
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
    this.previous = baseline ? null : this.current;
    this.current = items;
    this.set({ project: snap.project });
    this.restoreManaged(items);
    this.rebuildRows();
    return items;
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
    const keys = new Set(rows.map((r) => r.key));
    this.set({ rows, selection: this.state.selection.filter((k) => keys.has(k)) });
  }

  // ---------- 適用 ----------

  /** 選択 (keys) またはすべてに適用する (F-02) */
  async apply(keys?: string[]): Promise<ApplyOutcome[]> {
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
      return await this.applyItems(target, items);
    } finally {
      this.set({ busy: false });
    }
  }

  /** アイテムに適用し、管理状態を更新する */
  protected async applyItems(target: QueueItemSnapshot[], queue: QueueItemSnapshot[]): Promise<ApplyOutcome[]> {
    const before = new Map(keyedItems(queue).map(({ key, item }) => [item, key]));
    const outcomes = await applyToItems(target, {
      host: this.host,
      files: this.files,
      log: this.log,
      env: this.env(),
      queue,
      onTiming: (label, hostMs, rt) => this.perf(label, hostMs, rt),
    });
    saveLS(LS_TEMPLATE_INFO, this.templateInfo);
    for (const o of outcomes) {
      const oldKey = before.get(o.item) ?? before.get(target.find((t) => t.compId === o.item.compId && t.index === o.item.index)!) ?? "";
      this.managed.delete(baseKey(oldKey));
      this.transient.delete(oldKey);
      if (o.state === "applied" || o.state === "conflict") {
        const k = itemKey(o.item.compId, o.paths);
        this.managed.set(k, { key: k, compId: o.item.compId, outputPaths: o.paths, version: o.version, state: o.state, presetId: o.presetId, message: o.message });
      } else {
        this.transient.set(oldKey, { state: o.state, message: o.message });
      }
    }
    if (outcomes.some((o) => o.state === "hold" && o.message?.includes("未保存"))) this.onUnsavedProject();
    await this.refresh();
    return outcomes;
  }

  /** 未保存プロジェクト: 画面側で保存を促すダイアログを出す (5章) */
  unsavedNotice = 0;
  protected onUnsavedProject(): void {
    this.unsavedNotice++;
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
    this.set({ project: { aepPath, open, rendering: false }, selection: [] });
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
    if (diff.added.length) {
      this.log.info(`新しいアイテムを ${diff.added.length} 件検知しました`);
      if (this.config.autoApply && !this.state.project.rendering) {
        this.set({ busy: true });
        try {
          await this.applyItems(diff.added, items);
        } finally {
          this.set({ busy: false });
        }
      } else this.rebuildRows();
    }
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
  protected async onCompleted(_items: QueueItemSnapshot[]): Promise<void> {}

  // ---------- 選択・プリセット ----------

  setSelection(keys: string[]): void {
    this.set({ selection: keys });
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

  /** バージョンの +1 / −1 / 直接入力 (P4 で実装) */
  async setVersion(_key: string, _op: { delta: number } | { set: number }): Promise<void> {
    this.log.warn("バージョンの変更はまだ使えません");
  }

  /** 「レンダリング直前に作る」設定: 出力フォルダを作ってからレンダリングを開始する (5章ルール6) */
  async startRender(): Promise<void> {
    const items = await this.refresh();
    const dirs = new Set<string>();
    for (const it of items) if (it.render && it.status === "QUEUED") for (const o of it.oms) if (o.path) dirs.add(dirOf(o.path));
    for (const d of dirs) {
      try {
        await this.files.mkdirp(d);
      } catch (e) {
        this.log.error(`出力フォルダを作れません (書き込み権限を確認してください): ${d} — ${(e as Error).message}`);
        return;
      }
    }
    this.log.info(`出力フォルダを ${dirs.size} 個用意してレンダリングを開始します`);
    await this.host.startRender();
  }

  // ---------- 設定 ----------

  /** 設定を変更して保存する (target: 保存先の層) */
  updateConfig(next: RbmConfig, target: ConfigSource = this.state.loaded.source): void {
    const loaded: LoadedConfig = { ...this.state.loaded, config: next };
    this.set({ loaded });
    this.configStore.scheduleSave(target, next, this.state.project.aepPath);
    this.rebuildRows();
  }
}
