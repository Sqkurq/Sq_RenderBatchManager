// ビルドした ExtendScript (dist/cep/jsx/index.js) を確かめる。npm run check / zxp の最後に実行する。
// 1) ASCII だけか: AE は BOM なしのファイルを OS の文字コードで読むので、日本語があると "Cannot convert" で読み込めない
// 2) 実行するとホスト関数がすべて登録されるか ($ を用意して評価し、$["<拡張ID>"] を見る。AE の API は呼ばない)
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const file = path.join(root, "dist", "cep", "jsx", "index.js");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 本番ビルドの ExtendScript は vite の終了後に書かれることがあるので少し待つ
let code = "";
for (let i = 0; i < 50; i++) {
  if (existsSync(file)) {
    code = readFileSync(file, "utf8");
    if (code.includes("host[ns] = api") || code.includes("host[ns]=api")) break;
  }
  await sleep(200);
}
if (!code) {
  console.error(`verify-jsx: ${file} がありません`);
  process.exit(1);
}

const errors = [];
const bad = [...code].map((c, i) => [c, i]).filter(([c]) => c.charCodeAt(0) > 0x7f);
if (bad.length) {
  const [c, i] = bad[0];
  const line = code.slice(0, i).split(/\r\n|\r|\n/).length;
  errors.push(`ASCII 以外の文字が ${bad.length} 個あります (最初: ${JSON.stringify(c)} ${line} 行目)`);
}
if (code.charCodeAt(0) === 0xfeff) errors.push("BOM が付いています");

const expected = [
  "rbmPing",
  "rbmGetProjectInfo",
  "rbmGetFingerprint",
  "rbmGetQueueSnapshot",
  "rbmListTemplates",
  "rbmApplyItems",
  "rbmSetRenderFlags",
  "rbmGetSelectedComp",
  "rbmAddSelectedComps",
  "rbmGetCompComments",
  "rbmSetCompComments",
];
const id = /id:\s*"([^"]+)"/.exec(code)?.[1];
try {
  const $ = {};
  vm.runInNewContext(code, { $ }, { filename: "index.js" });
  const api = id ? $[id] : undefined;
  if (!api) errors.push(`$["${id}"] が登録されていません`);
  else for (const name of expected) if (typeof api[name] !== "function") errors.push(`ホスト関数 ${name} がありません`);
} catch (e) {
  errors.push(`評価に失敗しました: ${e.message}`);
}

if (errors.length) {
  console.error("verify-jsx: NG\n- " + errors.join("\n- "));
  process.exit(1);
}
console.log(`verify-jsx: OK (${id}, ASCII のみ, ホスト関数 ${expected.length} 個)`);
