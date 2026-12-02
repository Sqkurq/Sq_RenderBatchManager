// README 用のスクリーンショットを撮る (AE 不要)。
// 使い方: npm run dev (別ターミナル) → npm run screenshots
// 開発サーバーのブラウザ表示 (?showcase の架空プロジェクト) を、ヘッドレスの Chrome / Edge で 2 倍解像度で撮り、docs/images に保存する。
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = path.join(root, "docs", "images");
const base = process.env.RBM_URL ?? "http://localhost:3000/main/index.html";
const port = 9333;
const width = 360;
const scale = 2;

const browsers = [
  process.env.CHROME_PATH,
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
].filter(Boolean);
const exe = browsers.find((p) => existsSync(p));
if (!exe) throw new Error("Chrome / Edge が見つかりません。CHROME_PATH で指定してください");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 開発サーバーが動いているか
try {
  await fetch(base);
} catch {
  console.error(`開発サーバーに接続できません: ${base}\n先に npm run dev を実行してください`);
  process.exit(1);
}

const profile = mkdtempSync(path.join(tmpdir(), "rbm-shot-"));
const proc = spawn(exe, [`--remote-debugging-port=${port}`, "--headless=new", "--hide-scrollbars", "--no-first-run", "--disable-extensions", `--user-data-dir=${profile}`, "about:blank"], {
  stdio: "ignore",
});

const cleanup = () => {
  try {
    proc.kill();
  } catch {
    /* 終了済み */
  }
  setTimeout(() => rmSync(profile, { recursive: true, force: true }), 500);
};

try {
  let target;
  for (let i = 0; i < 50 && !target; i++) {
    await sleep(200);
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      target = list.find((t) => t.type === "page");
    } catch {
      /* 起動待ち */
    }
  }
  if (!target) throw new Error("ブラウザのデバッグ接続に失敗しました");

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r, j) => {
    ws.onopen = r;
    ws.onerror = j;
  });
  let id = 0;
  const pending = new Map();
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
    }
  };
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const n = ++id;
      pending.set(n, { resolve, reject });
      ws.send(JSON.stringify({ id: n, method, params }));
    });
  const evaluate = async (expression) => {
    const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
    return r.result.value;
  };

  await send("Page.enable");
  await send("Runtime.enable");

  const open = async (tab, height, extra = "") => {
    await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: scale, mobile: false });
    await send("Page.navigate", { url: `${base}?showcase&tab=${tab}${extra}` });
    // 場面の準備 (showcase.ts) が終わるまで待つ
    for (let i = 0; i < 50; i++) {
      await sleep(200);
      const ready = await evaluate("!!(window.rbm && window.rbm.getState().rows.some(r => r.state === 'done') && document.fonts.status === 'loaded')").catch(() => false);
      if (ready) break;
    }
    await sleep(400);
  };
  const shot = async (name) => {
    const r = await send("Page.captureScreenshot", { format: "png" });
    writeFileSync(path.join(outDir, name), Buffer.from(r.data, "base64"));
    console.log("saved", path.relative(root, path.join(outDir, name)));
  };
  /** タブ内のスクロール領域の高さ (全体を 1 枚に収める高さを求める) */
  const fullHeight = (h) => evaluate(`(() => { const s = document.querySelector('.content .scroll'); return s ? ${h} - s.clientHeight + s.scrollHeight : ${h}; })()`);

  mkdirSync(outDir, { recursive: true });

  // キュー: 連番の行の詳細を開いた状態
  await open("queue", 560, "&open=SC02_C010");
  await shot("queue.png");

  // 設定 > 基本
  await open("settings", 560);
  await shot("settings-basic.png");

  // 設定 > プリセット: 2 出力 (F-09) が見えるプリセット
  await open("presets", 640, "&preset=review");
  await open("presets", await fullHeight(640), "&preset=review");
  await shot("presets.png");

  // 設定 > 詳細 は長いので前半と後半の 2 枚
  const sh = 1100;
  await open("advanced", sh);
  await shot("settings-1.png");
  await evaluate("(() => { const s = document.querySelector('.content .scroll'); s.scrollTop = s.scrollHeight; })()");
  await sleep(300);
  await shot("settings-2.png");

  await open("log", 560);
  await shot("log.png");

  ws.close();
} finally {
  cleanup();
}
