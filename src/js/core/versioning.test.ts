import { describe, expect, it } from "vitest";
import { parseComment } from "./commentTag";
import { buildScanSpec } from "./pathBuilder";
import { makeConfig, makeCtx } from "./testUtils";
import {
  adjustVersion,
  bumpAfterRender,
  bumpOnApply,
  decideVersion,
  findQueueCollisions,
  initialVersion,
  maxVersionFromPaths,
  planRenderBumps,
  resolveConflict,
  resolveConflictAsync,
  versionFromProjectFile,
  type DecideInput,
} from "./versioning";

const cfg = makeConfig();
const dir = "D:\\Works\\ProjectA\\ae\\Render\\01_Shots\\SC01";

describe("フォルダ走査での最大値", () => {
  const spec = buildScanSpec({ output: cfg.output, naming: cfg.naming, ctx: makeCtx(), fileNameTemplate: "", sequence: false })!;
  it("同じ命名パターンの最大を探す", () => {
    const files = [
      `${dir}\\SC01_C010_v001.mov`,
      `${dir}\\SC01_C010_v012.mov`,
      `${dir}\\SC01_C010_v003.mov`,
      `${dir}\\SC01_C020_v099.mov`,
      `${dir}\\SC01_C010_v050_old.mov`,
      `${dir}\\notes.txt`,
    ];
    expect(maxVersionFromPaths(files, spec.pattern)).toBe(12);
  });
  it("見つからなければ null", () => expect(maxVersionFromPaths([`${dir}\\x.mov`], spec.pattern)).toBeNull());
  it("初期値: 最大 +1、なければ開始番号", () => {
    expect(initialVersion(12, 0)).toBe(13);
    expect(initialVersion(null, 0)).toBe(0);
    expect(initialVersion(null, 1)).toBe(1);
  });
});

describe("decideVersion", () => {
  const base = (o: Partial<DecideInput> = {}): DecideInput => ({
    mode: "comment",
    parsed: parseComment(""),
    scanMax: null,
    start: 0,
    aepPath: "D:\\a\\ProjectA_v012.aep",
    compId: 42,
    resetOnDuplicate: false,
    ...o,
  });
  it("タグがあればその値 (増やさない・書かない)", () => {
    const r = decideVersion(base({ parsed: parseComment("メモ [rbm v010]") }));
    expect(r.version).toBe(10);
    expect(r.tagToWrite).toBeNull();
  });
  it("タグがなければ v00 で書き込む", () => {
    const r = decideVersion(base());
    expect(r.version).toBe(0);
    expect(r.tagToWrite).toEqual({ version: 0, entries: [] });
  });
  it("タグがなく走査で見つかれば +1", () => expect(decideVersion(base({ scanMax: 5 })).version).toBe(6));
  it("壊れたタグはエラーで書かない", () => {
    const r = decideVersion(base({ parsed: parseComment("[rbm vX]") }));
    expect(r.error).toBeDefined();
    expect(r.tagToWrite).toBeNull();
  });
  it("folderScan はコメントを使わない", () => {
    const r = decideVersion(base({ mode: "folderScan", parsed: parseComment("[rbm v9]"), scanMax: 2 }));
    expect(r.version).toBe(3);
    expect(r.tagToWrite).toBeNull();
  });
  it("projectFile は .aep のバージョン", () => expect(decideVersion(base({ mode: "projectFile" })).version).toBe(12));
  it("projectFile でバージョンがなければ開始番号と警告", () => {
    const r = decideVersion(base({ mode: "projectFile", aepPath: "D:\\a\\ProjectA.aep", start: 1 }));
    expect(r.version).toBe(1);
    expect(r.warnings).toHaveLength(1);
  });
  it("複製コンポ: id が違えば開始番号に戻す", () => {
    const r = decideVersion(base({ resetOnDuplicate: true, parsed: parseComment("[rbm v7 id=41]") }));
    expect(r.version).toBe(0);
    expect(r.tagToWrite?.entries).toEqual([{ key: "id", value: "42" }]);
  });
  it("複製コンポ: id が同じならそのまま", () => {
    const r = decideVersion(base({ resetOnDuplicate: true, parsed: parseComment("[rbm v7 id=42]") }));
    expect(r.version).toBe(7);
    expect(r.tagToWrite).toBeNull();
  });
  it("複製コンポ: id がなければ書き足す", () => {
    const r = decideVersion(base({ resetOnDuplicate: true, parsed: parseComment("[rbm v7]") }));
    expect(r.version).toBe(7);
    expect(r.tagToWrite?.entries).toEqual([{ key: "id", value: "42" }]);
  });
  it("versionFromProjectFile", () => {
    expect(versionFromProjectFile("D:\\x\\ProjectA_v012.aep")).toBe(12);
    expect(versionFromProjectFile("D:\\x\\ProjectA-V3.aep")).toBe(3);
    expect(versionFromProjectFile("D:\\x\\ProjectA.aep")).toBeNull();
    expect(versionFromProjectFile(null)).toBeNull();
  });
});

describe("衝突時の繰り上げ", () => {
  const existing = new Set([4, 5, 7]);
  const exists = (v: number) => existing.has(v);
  it("なければ ok", () => expect(resolveConflict("warn", 3, exists)).toEqual({ action: "ok", version: 3 }));
  it("warn は保留", () => expect(resolveConflict("warn", 4, exists)).toEqual({ action: "hold", version: 4 }));
  it("ask も適用時は保留 (パネルで確認する)", () => expect(resolveConflict("ask", 4, exists)).toEqual({ action: "hold", version: 4 }));
  it("overwrite はそのまま", () => expect(resolveConflict("overwrite", 4, exists)).toEqual({ action: "overwrite", version: 4 }));
  it("bump は空いている番号まで", () => expect(resolveConflict("bump", 4, exists)).toEqual({ action: "bump", version: 6 }));
  it("bump で空きがなければ保留", () => expect(resolveConflict("bump", 1, () => true, 3)).toEqual({ action: "hold", version: 1 }));
  it("非同期版も同じ結果", async () => {
    const ex = async (v: number) => existing.has(v);
    expect(await resolveConflictAsync("bump", 4, ex)).toEqual({ action: "bump", version: 6 });
    expect(await resolveConflictAsync("warn", 4, ex)).toEqual({ action: "hold", version: 4 });
    expect(await resolveConflictAsync("overwrite", 4, ex)).toEqual({ action: "overwrite", version: 4 });
    expect(await resolveConflictAsync("warn", 3, ex)).toEqual({ action: "ok", version: 3 });
  });
});

describe("同じコンポ複数アイテム", () => {
  it("完了時の +1 はコンポごとに 1 回", () => {
    expect(
      planRenderBumps([
        { compId: 1, version: 3 },
        { compId: 1, version: 3 },
        { compId: 2, version: 0 },
      ]),
    ).toEqual([
      { compId: 1, version: 3 },
      { compId: 2, version: 0 },
    ]);
  });
  it("キュー内で同じパスに出すものは衝突 (後のもの)", () => {
    const r = findQueueCollisions([
      { key: "a", paths: ["D:\\x\\A.mov"] },
      { key: "b", paths: ["d:\\x\\a.mov"] },
      { key: "c", paths: ["D:\\x\\C.mov", ""] },
    ]);
    expect([...r.keys()]).toEqual(["b"]);
  });
  it("同じアイテムの中の重複は衝突にしない", () => {
    expect(findQueueCollisions([{ key: "a", paths: ["x", "x"] }]).size).toBe(0);
  });
});

describe("+1", () => {
  it("レンダリング成功で +1 し last を更新", () => {
    expect(bumpAfterRender({ version: 3, entries: [] }, 3, "20261201")).toEqual({
      version: 4,
      last: { version: 3, date: "20261201" },
      entries: [],
    });
  });
  it("途中で手で書き換えていたら、その値を残す", () => {
    expect(bumpAfterRender({ version: 10, entries: [] }, 3, "20261201").version).toBe(10);
  });
  it("キュー投入時に増やす設定", () => expect(bumpOnApply({ version: 3, entries: [] }, 3).version).toBe(4));
  it("パネルからの +1 / −1 / 直接入力", () => {
    expect(adjustVersion(3, { delta: 1 })).toBe(4);
    expect(adjustVersion(0, { delta: -1 })).toBe(0);
    expect(adjustVersion(3, { set: 10 })).toBe(10);
  });
});
