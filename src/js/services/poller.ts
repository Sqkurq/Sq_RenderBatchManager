// ポーリング制御 (DESIGN.md 4章・12-2章)
// - setInterval ではなく、呼び出しが終わってから次の setTimeout を仕掛ける (呼び出しが積み重ならない)
// - 普段は指紋だけ取得し、変わったときだけ詳細を取る
// - 前の呼び出しが終わるまで次を出さない
// - タイマーとイベントは stop() で必ず解除する
import { nextPollDelay } from "../core/queueDiff";
import type { Controller } from "./controller";

export interface PollerEnv {
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (h: unknown) => void;
  now: () => number;
  /** パネルが表示されているか */
  isVisible: () => boolean;
  /** 表示状態の変化を購読する。戻り値で解除 */
  onVisibilityChange: (fn: () => void) => () => void;
}

export const browserPollerEnv = (): PollerEnv => ({
  setTimeout: (fn, ms) => window.setTimeout(fn, ms),
  clearTimeout: (h) => window.clearTimeout(h as number),
  now: () => performance.now(),
  isVisible: () => document.visibilityState !== "hidden" && !cepHidden,
  onVisibilityChange: (fn) => {
    const onDoc = () => fn();
    document.addEventListener("visibilitychange", onDoc);
    // CEP: パネルがタブの裏に回ったとき
    const cs = (window as unknown as { __adobe_cep__?: { addEventListener: Function; removeEventListener: Function } }).__adobe_cep__;
    const onCep = (e: { data?: unknown }) => {
      cepHidden = String(e?.data) === "false";
      fn();
    };
    cs?.addEventListener(CEP_VISIBILITY_EVENT, onCep);
    return () => {
      document.removeEventListener("visibilitychange", onDoc);
      cs?.removeEventListener(CEP_VISIBILITY_EVENT, onCep);
    };
  },
});

const CEP_VISIBILITY_EVENT = "com.adobe.csxs.events.WindowVisibilityChanged";
let cepHidden = false;

export class Poller {
  private timer: unknown = null;
  private inFlight = false;
  private running = false;
  private unsubVisibility: (() => void) | null = null;
  private lastFp: string | null = null;
  private lastChangeAt = 0;
  private prevDelay = 0;
  private lastCallMs = 0;
  private wasRendering = false;
  private lastAep: string | null | undefined = undefined;
  /** テスト・性能確認用 */
  ticks = 0;
  detailFetches = 0;

  constructor(
    private readonly ctrl: Controller,
    private readonly env: PollerEnv,
  ) {}

  start(): void {
    if (this.running) return; // 二重に動かさない
    this.running = true;
    this.lastChangeAt = this.env.now();
    this.prevDelay = this.ctrl.config.pollIntervalMs;
    this.unsubVisibility = this.env.onVisibilityChange(() => this.kick());
    // 自動適用・間隔の設定が変わったら計算し直す
    let sig = this.configSig();
    this.unsubCtrl = this.ctrl.subscribe(() => {
      const s = this.configSig();
      if (s !== sig) {
        sig = s;
        this.kick();
      }
    });
    this.schedule(0);
  }

  private unsubCtrl: (() => void) | null = null;
  private configSig = () => `${this.ctrl.config.autoApply}:${this.ctrl.config.pollIntervalMs}`;

  stop(): void {
    this.running = false;
    if (this.timer !== null) this.env.clearTimeout(this.timer);
    this.timer = null;
    this.unsubVisibility?.();
    this.unsubVisibility = null;
    this.unsubCtrl?.();
    this.unsubCtrl = null;
  }

  get isRunning(): boolean {
    return this.running;
  }
  /** 最後に仕掛けた間隔 */
  get currentDelay(): number {
    return this.prevDelay;
  }
  get hasTimer(): boolean {
    return this.timer !== null;
  }

  /** 表示状態や設定が変わったとき: すぐに 1 回確認し、間隔を計算し直す */
  kick(): void {
    if (!this.running) return;
    if (this.inFlight) return;
    this.schedule(0);
  }

  private schedule(ms: number): void {
    if (this.timer !== null) this.env.clearTimeout(this.timer);
    this.timer = this.env.setTimeout(() => {
      this.timer = null;
      void this.tick();
    }, ms);
  }

  private planNext(): void {
    if (!this.running) return;
    const cfg = this.ctrl.config;
    const d = nextPollDelay({
      baseMs: cfg.pollIntervalMs,
      prevDelayMs: this.prevDelay,
      hidden: !this.env.isVisible(),
      autoApply: cfg.autoApply,
      idleMs: this.env.now() - this.lastChangeAt,
      lastCallMs: this.lastCallMs,
      projectOpen: this.ctrl.getState().project.open,
    });
    if (d === null) {
      if (this.ctrl.getState().pollState !== "stopped") this.ctrl.setPollState("stopped");
      return; // 表示されたら kick() で再開
    }
    this.prevDelay = d;
    this.schedule(d);
  }

  async tick(): Promise<void> {
    if (!this.running || this.inFlight) return;
    // 手動適用などの最中は待つ
    if (this.ctrl.getState().busy) {
      this.planNext();
      return;
    }
    this.inFlight = true;
    this.ticks++;
    try {
      const t0 = this.env.now();
      const r = await this.ctrl.host.getFingerprint();
      this.lastCallMs = Math.max(r.hostMs, this.env.now() - t0);
      const fp = r.data;
      this.ctrl.perf("ポーリング (指紋)", r.hostMs, r.roundTripMs);

      // プロジェクトの切り替え (12章 #9)
      if (this.lastAep !== undefined && (fp.aepPath !== this.lastAep || fp.open !== this.ctrl.getState().project.open)) {
        this.lastAep = fp.aepPath;
        this.lastFp = null;
        await this.ctrl.onProjectChanged(fp.aepPath, fp.open);
        this.lastChangeAt = this.env.now();
        return;
      }
      this.lastAep = fp.aepPath;

      if (fp.rendering) {
        // レンダリング中は何も書き換えない。AE はスクリプトを待たせるので、次の呼び出しは完了後に返る
        if (!this.wasRendering) this.ctrl.onRenderingChanged(true);
        this.wasRendering = true;
        this.ctrl.setPollState("rendering");
        return;
      }
      const renderEnded = this.wasRendering;
      if (renderEnded) {
        this.wasRendering = false;
        this.ctrl.onRenderingChanged(false);
      }
      this.ctrl.setPollState(this.env.isVisible() ? "active" : "background");

      if (fp.fp === this.lastFp && !renderEnded) return; // 変化なし: 差分処理をしない
      this.lastFp = fp.fp;
      this.lastChangeAt = this.env.now();
      if (!fp.open) return;
      this.detailFetches++;
      await this.ctrl.onQueueChanged();
      // 自動適用で出力パスが変わった分を次回の比較に含める
      const after = await this.ctrl.host.getFingerprint();
      this.lastFp = after.data.fp;
    } catch (e) {
      this.ctrl.log.error(`ポーリングに失敗しました: ${(e as Error).message}`);
      this.lastCallMs = 1000;
    } finally {
      this.inFlight = false;
      this.planNext();
    }
  }
}
