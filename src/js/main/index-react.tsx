import React from "react";
import ReactDOM from "react-dom/client";
import { initBolt } from "../lib/utils/bolt";
import { ExtendScriptAdapter } from "../host/ExtendScriptAdapter";
import { isCEP } from "../host/evalHost";
import { MockAdapter } from "../host/MockAdapter";
import { Controller } from "../services/controller";
import { MemoryFileStore, NodeFileStore } from "../services/fileStore";
import { Poller, browserPollerEnv } from "../services/poller";
import "../index.scss";
import { App } from "./main";
import { ControllerContext } from "./useController";
import { isShowcase, runShowcase, ShowcaseFileStore, showcaseMock } from "./showcase";

initBolt();

/** AE なしのブラウザ表示用のサンプルキュー */
const demoMock = (): MockAdapter => {
  const m = new MockAdapter();
  const a = m.addComp({ name: "SC01_C010", folders: ["01_Shots", "SC01"], comment: "修正指示の反映済み [rbm v04 last=v03@20261130]" });
  const b = m.addComp({ name: "SC01_C020", folders: ["01_Shots", "SC01"] });
  const c = m.addComp({ name: "SC02_C010_長いコンポ名のテスト", folders: ["01_Shots", "SC02", "Final"] });
  m.addComp({ name: "Title", folders: ["02_Titles"] });
  m.enqueue(a);
  m.enqueue(b);
  m.enqueue(c);
  return m;
};

// ブラウザ表示: ?showcase なら紹介用スクリーンショットの場面 (showcase.ts)、それ以外は簡単なサンプル
const showcase = !isCEP() && isShowcase();
const browserHost = showcase ? showcaseMock() : demoMock();
const browserFiles = showcase ? new ShowcaseFileStore() : new MemoryFileStore();
const controller = isCEP() ? new Controller(new ExtendScriptAdapter(), new NodeFileStore()) : new Controller(browserHost, browserFiles);
// 開発中に画面から触れるように
(window as unknown as { rbm: Controller }).rbm = controller;
const poller = new Poller(controller, browserPollerEnv());
controller.refreshHandler = () => poller.refreshNow();
void controller
  .start()
  .then(() => (showcase ? runShowcase(controller, browserHost, browserFiles) : undefined))
  .then(() => poller.start());

// パネルを閉じるとき・再読み込みのときに、タイマーとイベントを必ず解除する (12-2章)
window.addEventListener("beforeunload", () => {
  poller.stop();
  controller.dispose();
});
// 開発サーバーのホットリロードで古いタイマーが残らないように
if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    poller.stop();
    controller.dispose();
  });
}
(window as unknown as { rbmPoller: Poller }).rbmPoller = poller;

ReactDOM.createRoot(document.getElementById("app") as HTMLElement).render(
  <React.StrictMode>
    <ControllerContext.Provider value={controller}>
      <App />
    </ControllerContext.Provider>
  </React.StrictMode>,
);
