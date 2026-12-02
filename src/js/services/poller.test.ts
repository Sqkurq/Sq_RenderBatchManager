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
  private actListeners = new Set<() => void>();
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
      onActivity: (fn) => {
        this.actListeners.add(fn);
        return () => this.actListeners.delete(fn);
      },
    };
  }
  /** パネルにマウスが入った */
  activity() {
    for (const l of this.actListeners) l();
  }
  get activityListenerCount() {
    return this.actListeners.size;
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

const setup = async (cfg = {}) => setupWith({ watchMode: "poll", ...cfg });

const setupWith = async (cfg = {}) => {
  const host = new MockAdapter();
  const files = new MemoryFileStore();
  const ctrl = new Controller(host, files);
  await ctrl.start();
  ctrl.updateConfig(makeConfig({ presets: [preset], ...cfg }), "common");
  const clock = new FakeClock();
  const poller = new Poller(ctrl, clock.env());
  return { host, files, ctrl, clock, poller };
};

describe("Poller (一定間隔モード: watchMode = poll)", () => {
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

const calls = (s: { host: MockAdapter }) => s.host.calls.length;
const tick = async (s: { clock: FakeClock }) => s.clock.advance(10);

describe("Poller (既定: 操作したときだけ確認する)", () => {
  it("起動時に 1 回読んだあとは、時間がたっても AE を呼ばない", async () => {
    const s = await setupWith();
    s.poller.start();
    await tick(s);
    const n = calls(s);
    await s.clock.advance(60 * 60 * 1000);
    expect(calls(s)).toBe(n);
    expect(s.clock.pending).toBe(0);
    expect(s.ctrl.getState().pollState).toBe("idle");
    s.poller.stop();
  });

  it("パネルにマウスが入ったら 1 回読む (1.5 秒以内の連続は 1 回)", async () => {
    const s = await setupWith();
    s.poller.start();
    await s.clock.advance(2000);
    const t0 = s.poller.ticks;
    s.clock.activity();
    await tick(s);
    s.clock.activity();
    await tick(s);
    expect(s.poller.ticks).toBe(t0 + 1);
    await s.clock.advance(1600);
    s.clock.activity();
    await tick(s);
    expect(s.poller.ticks).toBe(t0 + 2);
    s.poller.stop();
  });

  it("AE 側でキューに入れたコンポは、更新ボタンで取り込んで自動適用する", async () => {
    const s = await setupWith();
    s.poller.start();
    await tick(s);
    s.host.enqueue(s.host.addComp({ name: "SC01_C010", folders: ["01_Shots", "SC01"] }));
    await s.clock.advance(5000);
    expect(s.host.items[0].oms[0].path).toBe("");
    s.poller.refreshNow();
    await tick(s);
    expect(s.host.items[0].oms[0].path).toBe("D:\\Works\\ProjectA\\ae\\Render\\01_Shots\\SC01\\SC01_C010_v00.mov");
    s.poller.stop();
  });

  it("レンダリング中は AE を呼ばず、すべて終わった通知で 1 回だけ読んでバージョンを上げる", async () => {
    const s = await setupWith();
    s.host.enqueue(s.host.addComp({ name: "A" }));
    s.host.enqueue(s.host.addComp({ name: "B" }));
    s.poller.start();
    await tick(s);
    await s.ctrl.apply();
    await s.clock.advance(2000);
    // レンダリング開始の通知 (まだ終わっていない)
    s.poller.onRenderEvent({ compId: 1, status: "RENDERING", remaining: 2 });
    expect(s.ctrl.getState().project.rendering).toBe(true);
    const n = calls(s);
    s.clock.activity();
    s.poller.refreshNow();
    await s.clock.advance(3000);
    expect(calls(s)).toBe(n); // レンダリング中は呼ばない
    // AE がレンダリングを終える (アイテムごとの通知が届く)
    s.host.renderAll("DONE");
    await s.clock.advance(500);
    expect(calls(s)).toBe(n); // 最後の通知から 0.8 秒待つ
    await s.clock.advance(500);
    expect(calls(s)).toBeGreaterThan(n);
    expect(s.ctrl.getState().project.rendering).toBe(false);
    expect(s.host.comps.map((c) => c.comment)).toEqual(["[rbm v01 last=v00@" + s.host.comps[0].comment.slice(-9), "[rbm v01 last=v00@" + s.host.comps[1].comment.slice(-9)]);
    s.poller.stop();
  });

  it("途中で止めた (残りがあるのに次が始まらない) ときは 5 秒後に読む", async () => {
    const s = await setupWith();
    s.poller.start();
    await tick(s);
    s.poller.onRenderEvent({ compId: 1, status: "RENDERING", remaining: 2 });
    const n = calls(s);
    s.poller.onRenderEvent({ compId: 1, status: "USER_STOPPED", remaining: 1 });
    await s.clock.advance(4000);
    expect(calls(s)).toBe(n);
    await s.clock.advance(1100);
    expect(calls(s)).toBeGreaterThan(n);
    s.poller.stop();
  });

  it("stop で通知・マウスの購読と待ちのタイマーを解除する", async () => {
    const s = await setupWith();
    s.poller.start();
    await tick(s);
    s.poller.onRenderEvent({ compId: 1, status: "DONE", remaining: 1 });
    expect(s.clock.pending).toBe(1);
    s.poller.stop();
    expect(s.clock.pending).toBe(0);
    expect(s.clock.activityListenerCount).toBe(0);
    expect(s.clock.listenerCount).toBe(0);
    const n = calls(s);
    s.host.renderAll("DONE");
    await s.clock.advance(10000);
    expect(calls(s)).toBe(n);
  });
});

describe("選択コンポを追加 (ワンボタン)", () => {
  it("プロジェクトパネルで選んだコンポをキューに入れて、そのまま設定する", async () => {
    const s = await setupWith();
    const a = s.host.addComp({ name: "SC01_C010", folders: ["01_Shots", "SC01"] });
    const b = s.host.addComp({ name: "SC01_C020", folders: ["01_Shots", "SC01"] });
    s.host.selection = [a.id, b.id];
    await s.ctrl.addSelected();
    expect(s.host.items.map((i) => i.oms[0].path.split("\\").pop())).toEqual(["SC01_C010_v00.mov", "SC01_C020_v00.mov"]);
    expect(s.ctrl.getState().rows.map((r) => r.state)).toEqual(["applied", "applied"]);
  });

  it("何も選んでいなければ何もしない", async () => {
    const s = await setupWith();
    await s.ctrl.addSelected();
    expect(s.host.items).toHaveLength(0);
    expect(s.ctrl.log.list().some((e) => e.message.includes("選んでから"))).toBe(true);
  });
});

describe("同名ファイルの確認 (conflict = ask)", () => {
  const DIR = "D:\\Works\\ProjectA\\ae\\Render";
  const prep = async () => {
    const s = await setupWith({ conflict: "ask" });
    s.host.enqueue(s.host.addComp({ name: "A", comment: "[rbm v02]" }));
    await s.files.writeText(`${DIR}\\A_v02.mov`, "");
    await s.ctrl.apply();
    return s;
  };

  it("同名ファイルがあれば保留にして確認を出す", async () => {
    const s = await prep();
    expect(s.ctrl.getState().conflictPrompt?.files).toEqual(["A_v02.mov"]);
    expect(s.host.items[0].render).toBe(false);
  });

  it("「上書きしてレンダリング」でレンダリング対象に戻す", async () => {
    const s = await prep();
    await s.ctrl.resolveConflicts("overwrite");
    expect(s.ctrl.getState().conflictPrompt).toBeNull();
    expect(s.host.items[0].render).toBe(true);
    expect(s.host.items[0].oms[0].path).toBe(`${DIR}\\A_v02.mov`);
    expect(s.ctrl.getState().rows[0].state).toBe("applied");
  });

  it("「番号を上げる」で空いている番号にする", async () => {
    const s = await prep();
    await s.ctrl.resolveConflicts("bump");
    expect(s.host.items[0].oms[0].path).toBe(`${DIR}\\A_v03.mov`);
    expect(s.host.items[0].render).toBe(true);
  });

  it("「保留」はそのまま", async () => {
    const s = await prep();
    await s.ctrl.resolveConflicts("hold");
    expect(s.host.items[0].render).toBe(false);
    expect(s.ctrl.getState().conflictPrompt).toBeNull();
  });
});
