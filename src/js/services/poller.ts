// AE の様子を見る仕組み (DESIGN.md 4章・12-2章)
// 既定 (watchMode = manual): 一定間隔では見ない。次のときだけ 1 回見る
//   - 起動時 / 更新ボタン / パネルにマウスが入った・パネルを選んだ・パネルが表示された (最短 1.5 秒おき)
//   - レンダリングの通知 (AE の RenderQueueItem.onStatusChanged → CSXSEvent) で、すべて終わったとき
//   レンダリング中は AE を一切呼ばない (呼ぶと AE 側で待たされて固まって見えるため)
// watchMode = poll (旧方式):
// - setInterval ではなく、呼び出しが終わってから次の setTimeout を仕掛ける (呼び出しが積み重ならない)
// - 普段は指紋だけ取得し、変わったときだけ詳細を取る
// - 前の呼び出しが終わるまで次を出さない
// - タイマーとイベントは stop() で必ず解除する
import { nextPollDelay } from "../core/queueDiff";
import type { RenderStatusEvent } from "../host/HostAdapter";
import type { Controller } from "./controller";

/** パネル操作で読み直すときの最短間隔 */
export const ACTIVITY_MIN_MS = 1500;
/** 最後のアイテムが終わってから確認するまで */
export const RENDER_END_DELAY_MS = 800;
/** 途中で止まった (残りがあるのに次が始まらない) とみなすまで */
export const RENDER_STALL_MS = 5000;
const TERMINAL = ["DONE", "USER_STOPPED", "ERR_STOPPED"];

export interface PollerEnv {
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (h: unknown) => void;
  now: () => number;
  /** パネルが表示されているか */
  isVisible: () => boolean;
  /** 表示状態の変化を購読する。戻り値で解除 */
  onVisibilityChange: (fn: () => void) => () => void;
  /** パネルにマウスが入った・パネルを選んだ。戻り値で解除 */
  onActivity?: (fn: () => void) => () => void;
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
  onActivity: (fn) => {
    const h = () => fn();
    window.addEventListener("focus", h);
    document.documentElement.addEventListener("pointerenter", h);
    return () => {
      window.removeEventListener("focus", h);
      document.documentElement.removeEventListener("pointerenter", h);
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
  private lastTickAt = -Infinity;
  private renderTimer: unknown = null;
  private unsubActivity: (() => void) | null = null;
  private unsubRender: (() => void) | null = null;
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
    this.unsubVisibility = this.env.onVisibilityChange(() => {
      // 手動モードは表示されたときだけ読む。一定間隔モードは間隔を計算し直す
      if (!this.manual || this.env.isVisible()) this.kick();
    });
    this.unsubActivity = this.env.onActivity?.(() => this.kick()) ?? null;
    this.unsubRender = this.ctrl.host.subscribeRenderStatus?.((e) => this.onRenderEvent(e)) ?? null;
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
  private configSig = () => `${this.ctrl.config.pollIntervalMs}:${this.ctrl.config.watchMode}`;
  private get manual(): boolean {
    return this.ctrl.config.watchMode !== "poll";
  }

  stop(): void {
    this.running = false;
    if (this.timer !== null) this.env.clearTimeout(this.timer);
    this.timer = null;
    if (this.renderTimer !== null) this.env.clearTimeout(this.renderTimer);
    this.renderTimer = null;
    this.unsubActivity?.();
    this.unsubActivity = null;
    this.unsubRender?.();
    this.unsubRender = null;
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

  /**
   * すぐに 1 回確認する。
   * force = 更新ボタン (間隔を空けずに読む)。afterRender = レンダリング終了の確認 (レンダリング中の印を無視する)
   */
  kick(opts: { force?: boolean; afterRender?: boolean } = {}): void {
    if (!this.running) return;
    if (this.inFlight) return;
    if (this.ctrl.getState().project.rendering && !opts.afterRender) {
      if (opts.force) this.ctrl.log.info("レンダリング中は AE を読みに行きません。終わると自動で更新します");
      return;
    }
    if (this.manual && !opts.force && !opts.afterRender && this.env.now() - this.lastTickAt < ACTIVITY_MIN_MS) return;
    this.schedule(0);
  }

  /** 更新ボタン */
  refreshNow(): void {
    this.kick({ force: true });
  }

  /** AE からのレンダリング通知。AE は呼ばず、すべて終わったら 1 回だけ確認する */
  onRenderEvent(e: RenderStatusEvent): void {
    if (!this.running) return;
    if (this.renderTimer !== null) this.env.clearTimeout(this.renderTimer);
    this.renderTimer = null;
    const terminal = TERMINAL.includes(e.status);
    if (!terminal || e.remaining > 0) {
      if (!this.wasRendering) {
        this.wasRendering = true;
        this.ctrl.onRenderingChanged(true);
        this.ctrl.setPollState("rendering");
      }
    }
    if (!terminal) return;
    // 最後のアイテムが終わった → すぐ確認。残りがあるのに次が始まらない (中止など) → 少し待って確認
    const delay = e.remaining === 0 ? RENDER_END_DELAY_MS : RENDER_STALL_MS;
    this.renderTimer = this.env.setTimeout(() => {
      this.renderTimer = null;
      this.kick({ afterRender: true });
    }, delay);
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
    if (this.manual) {
      // 一定間隔では見ない。次のきっかけ (ボタン・パネル操作・レンダリング通知) を待つ
      const ps = this.ctrl.getState().pollState;
      if (ps !== "idle" && ps !== "rendering") this.ctrl.setPollState("idle");
      return;
    }
    const d = nextPollDelay({
      baseMs: cfg.pollIntervalMs,
      prevDelayMs: this.prevDelay,
      hidden: !this.env.isVisible(),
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
    this.lastTickAt = this.env.now();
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
        // 手動モード: 通知が来なかった場合の保険として、少し後にもう 1 回だけ確かめる
        if (this.manual && this.renderTimer === null) {
          this.renderTimer = this.env.setTimeout(() => {
            this.renderTimer = null;
            this.kick({ afterRender: true });
          }, RENDER_STALL_MS);
        }
        return;
      }
      const renderEnded = this.wasRendering;
      if (renderEnded) {
        this.wasRendering = false;
        this.ctrl.onRenderingChanged(false);
      }
      if (!this.manual) this.ctrl.setPollState(this.env.isVisible() ? "active" : "background");

      // 変化なし: 差分処理をしない (ボタン操作の読み直しで見つけた新しいアイテムが残っていれば処理する)
      if (fp.fp === this.lastFp && !renderEnded && !this.ctrl.hasPendingNew()) return;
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
