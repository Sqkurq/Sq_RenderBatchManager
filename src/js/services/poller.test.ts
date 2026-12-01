import { describe, expect, it } from "vitest";
import { makeConfig } from "../core/testUtils";
import type { Preset } from "../core/types";
import { MockAdapter } from "../host/MockAdapter";
import { Controller } from "./controller";
import { MemoryFileStore } from "./fileStore";
import { Poller, type PollerEnv } from "./poller";

/** 手動で進めるタイマー */
class FakeClock {
  t = 0;
  private timers: { at: number; fn: () => void; id: number }[] = [];
  private seq = 0;
  visible = true;
  private visListeners = new Set<() => void>();
  env(): PollerEnv {
    return {
      setTimeout: (fn, ms) => {
        const id = ++this.seq;
        this.timers.push({ at: this.t + ms, fn, id });
        return id;
      },
      clearTimeout: (h) => {
        this.timers = this.timers.filter((x) => x.id !== h);
      },
      now: () => this.t,
      isVisible: () => this.visible,
      onVisibilityChange: (fn) => {
        this.visListeners.add(fn);
        return () => this.visListeners.delete(fn);
      },
    };
  }
  get pending() {
    return this.timers.length;
  }
  get listenerCount() {
    return this.visListeners.size;
  }
  setVisible(v: boolean) {
    this.visible = v;
    for (const l of this.visListeners) l();
  }
  /** ms 進めて、期限が来たタイマーを実行する (非同期の処理も待つ) */
  async advance(ms: number) {
    const end = this.t + ms;
    for (;;) {
      this.timers.sort((a, b) => a.at - b.at);
      const next = this.timers[0];
      if (!next || next.at > end) break;
      this.timers.shift();
      this.t = next.at;
      next.fn();
      for (let i = 0; i < 20; i++) await Promise.resolve();
      await new Promise((r) => setTimeout(r, 0));
    }
    this.t = end;
  }
  nextDelay() {
    this.timers.sort((a, b) => a.at - b.at);
    return this.timers[0] ? this.timers[0].at - this.t : null;
  }
}

const preset: Preset = {
  id: "master",
  name: "Master",
  renderSettingsTemplate: "Best Settings",
  renderSettingsOverrides: {},
  outputModules: [{ label: "master", template: "RBM_ProRes422HQ", fileName: "" }],
};

const setup = async (cfg = {}) => {
  const host = new MockAdapter();
  const files = new MemoryFileStore();
  const ctrl = new Controller(host, files);
  await ctrl.start();
  ctrl.updateConfig(makeConfig({ presets: [preset], ...cfg }), "common");
  const clock = new FakeClock();
  const poller = new Poller(ctrl, clock.env());
  return { host, files, ctrl, clock, poller };
};

describe("Poller (自動検知)", () => {
  it("ドラッグ&ドロップで入れたコンポに 2 秒以内にルールが入る", async () => {
    const s = await setup();
    s.poller.start();
    await s.clock.advance(10);
    s.host.enqueue(s.host.addComp({ name: "SC01_C010", folders: ["01_Shots", "SC01"] }));
    await s.clock.advance(2000);
    expect(s.host.items[0].oms[0].path).toBe("D:\\Works\\ProjectA\\ae\\Render\\01_Shots\\SC01\\SC01_C010_v00.mov");
    expect(s.ctrl.getState().rows[0].state).toBe("applied");
    s.poller.stop();
  });

  it("変化がなければ詳細を取らない (指紋だけ)", async () => {
    const s = await setup();
    s.host.enqueue(s.host.addComp({ name: "A" }));
    s.poller.start();
    await s.clock.advance(10);
    const before = s.host.calls.filter((c) => c === "snapshot").length;
    await s.clock.advance(15000);
    expect(s.host.calls.filter((c) => c === "snapshot").length).toBe(before);
    expect(s.poller.ticks).toBeGreaterThan(5);
    s.poller.stop();
  });

  it("10 個まとめて入れても取り漏らしと二重適用がない", async () => {
    const s = await setup();
    s.poller.start();
    await s.clock.advance(10);
    for (let i = 0; i < 10; i++) s.host.enqueue(s.host.addComp({ name: `C${i}` }));
    await s.clock.advance(3000);
    expect(s.host.items.every((it) => it.oms[0].path.endsWith("_v00.mov"))).toBe(true);
    expect(s.host.calls.filter((c) => c.startsWith("apply"))).toEqual(["apply:10"]);
    await s.clock.advance(10000);
    expect(s.host.calls.filter((c) => c.startsWith("apply"))).toEqual(["apply:10"]);
    s.poller.stop();
  });

  it("開いた時点でキューにあったアイテムには自動適用しない", async () => {
    const s = await setup();
    s.host.enqueue(s.host.addComp({ name: "Old" }));
    await s.ctrl.refresh(true);
    s.poller.start();
    await s.clock.advance(5000);
    expect(s.host.items[0].oms[0].path).toBe("");
    s.poller.stop();
  });

  it("自動適用オフなら検知と一覧表示だけ", async () => {
    const s = await setup({ autoApply: false });
    s.poller.start();
    await s.clock.advance(10);
    s.host.enqueue(s.host.addComp({ name: "M" }));
    await s.clock.advance(2000);
    expect(s.host.items[0].oms[0].path).toBe("");
    expect(s.ctrl.getState().rows).toHaveLength(1);
    expect(s.ctrl.getState().rows[0].state).toBe("pending");
    s.poller.stop();
  });

  it("レンダリング中は書き換えず、詳細も取らない", async () => {
    const s = await setup();
    s.poller.start();
    await s.clock.advance(10);
    s.host.rendering = true;
    s.host.enqueue(s.host.addComp({ name: "R" }));
    await s.clock.advance(5000);
    expect(s.host.items[0].oms[0].path).toBe("");
    expect(s.ctrl.getState().pollState).toBe("rendering");
    s.host.rendering = false;
    await s.clock.advance(2000);
    expect(s.host.items[0].oms[0].path).not.toBe("");
    s.poller.stop();
  });

  it("非表示なら 5 秒間隔、自動適用オフなら止まり、表示で再開", async () => {
    const s = await setup();
    s.poller.start();
    await s.clock.advance(10);
    s.clock.setVisible(false);
    await s.clock.advance(10);
    expect(s.poller.currentDelay).toBe(5000);
    s.ctrl.updateConfig({ ...s.ctrl.config, autoApply: false });
    await s.clock.advance(6000);
    expect(s.clock.pending).toBe(0);
    s.clock.setVisible(true);
    await s.clock.advance(10);
    expect(s.clock.pending).toBe(1);
    s.poller.stop();
  });

  it("1 分変化がなければ 3 秒間隔", async () => {
    const s = await setup();
    s.poller.start();
    await s.clock.advance(61000);
    expect(s.poller.currentDelay).toBe(3000);
    s.poller.stop();
  });

  it("stop でタイマーとイベントを解除し、start を何度呼んでも二重に動かない", async () => {
    const s = await setup();
    s.poller.start();
    s.poller.start();
    expect(s.clock.pending).toBe(1);
    expect(s.clock.listenerCount).toBe(1);
    s.poller.stop();
    expect(s.clock.pending).toBe(0);
    expect(s.clock.listenerCount).toBe(0);
    // 閉じて開き直すのを 20 回
    for (let i = 0; i < 20; i++) {
      const p = new Poller(s.ctrl, s.clock.env());
      p.start();
      await s.clock.advance(100);
      p.stop();
    }
    expect(s.clock.pending).toBe(0);
    expect(s.clock.listenerCount).toBe(0);
  });

  it("プロジェクトが切り替わると設定を読み直す", async () => {
    const s = await setup();
    s.poller.start();
    await s.clock.advance(10);
    s.host.aepPath = "E:\\Other\\CM_B_v001.aep";
    await s.clock.advance(2000);
    expect(s.ctrl.getState().project.aepPath).toBe("E:\\Other\\CM_B_v001.aep");
    expect(s.ctrl.log.list().some((e) => e.message.includes("プロジェクトが切り替わりました"))).toBe(true);
    s.poller.stop();
  });

  it("キューの並べ替え・削除後も管理状態がずれない", async () => {
    const s = await setup();
    s.poller.start();
    await s.clock.advance(10);
    for (const n of ["A", "B", "C"]) s.host.enqueue(s.host.addComp({ name: n }));
    await s.clock.advance(2000);
    const applyCalls = s.host.calls.filter((c) => c.startsWith("apply")).length;
    // 並べ替え (C, A) と B の削除
    s.host.items = [s.host.items[2], s.host.items[0]];
    await s.clock.advance(3000);
    expect(s.host.calls.filter((c) => c.startsWith("apply")).length).toBe(applyCalls);
    expect(s.ctrl.getState().rows.map((r) => `${r.item.compName}:${r.state}`)).toEqual(["C:applied", "A:applied"]);
    s.poller.stop();
  });
});
