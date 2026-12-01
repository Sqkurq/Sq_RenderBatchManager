import { describe, expect, it } from "vitest";
import { formatTag, getEntry, parseComment, setEntry, tagDigits, tagValues, updateTag, writeTag } from "./commentTag";
import type { RbmTag } from "./types";

const ok = (c: string) => {
  const r = parseComment(c);
  if (r.kind !== "ok") throw new Error(`expected ok: ${JSON.stringify(r)}`);
  return r;
};

describe("parseComment", () => {
  it("タグなし", () => {
    expect(parseComment("")).toEqual({ kind: "none" });
    expect(parseComment("修正指示の反映済み")).toEqual({ kind: "none" });
  });
  it("前後にメモあり", () => {
    const r = ok("修正指示の反映済み [rbm v004 last=v003@20261130] 確認待ち");
    expect(r.tag.version).toBe(4);
    expect(r.tag.last).toEqual({ version: 3, date: "20261130" });
    expect(r.start).toBe("修正指示の反映済み ".length);
  });
  it("キー=値", () => {
    const r = ok("クライアント確認用 [rbm v002 preset=Preview client=ABC]");
    expect(r.tag.entries).toEqual([
      { key: "preset", value: "Preview" },
      { key: "client", value: "ABC" },
    ]);
  });
  it("複数行のコメント", () => {
    const r = ok("1行目\n2行目 [rbm v7]\n3行目");
    expect(r.tag.version).toBe(7);
  });
  it.each(["v4", "v004", "V004", "V4"])("表記ゆれ %s は 4", (v) => {
    expect(ok(`[rbm ${v}]`).tag.version).toBe(4);
  });
  it("RBM の大文字小文字", () => expect(ok("[RBM v1]").tag.version).toBe(1));
  it("引用符つきの値 (空白や ] を含む)", () => {
    const r = ok('[rbm v1 name="{comp}_[frameRate] x"]');
    expect(getEntry(r.tag, "name")).toBe("{comp}_[frameRate] x");
  });
  it("[rbmx] や [rbm-] はタグではない", () => {
    expect(parseComment("[rbmx v1]").kind).toBe("none");
  });

  describe("壊れたタグ", () => {
    it.each([
      ["閉じていない", "[rbm v004 last=v3"],
      ["バージョンなし", "[rbm preset=A]"],
      ["不明な要素", "[rbm v004 hello]"],
      ["バージョン2つ", "[rbm v1 v2]"],
      ["last の形式", "[rbm v1 last=abc]"],
      ["タグが2つ", "[rbm v1] [rbm v2]"],
      ["引用符が閉じない", '[rbm v1 name="abc]'],
      ["キーなしの =", "[rbm v1 =x]"],
    ])("%s", (_l, c) => {
      expect(parseComment(c).kind).toBe("broken");
    });
  });
});

describe("formatTag", () => {
  it("桁数をそろえる", () => {
    const tag: RbmTag = { version: 4, last: { version: 3, date: "20261130" }, entries: [{ key: "client", value: "ABC" }] };
    expect(formatTag(tag, 3)).toBe("[rbm v004 last=v003@20261130 client=ABC]");
    expect(formatTag(tag, 2)).toBe("[rbm v04 last=v03@20261130 client=ABC]");
  });
  it("値に空白があれば引用符", () => {
    expect(formatTag({ version: 1, entries: [{ key: "name", value: "a b" }] }, 3)).toBe('[rbm v001 name="a b"]');
  });
  it("tagDigits", () => {
    expect(tagDigits("v{num:2}")).toBe(2);
    expect(tagDigits("V{num:4}")).toBe(4);
    expect(tagDigits("r{num}")).toBe(3);
  });
});

describe("writeTag: タグ以外は1文字も変えない", () => {
  const cases = [
    "修正指示の反映済み [rbm v4 last=v3@20261130]",
    "前 [rbm V004] 後ろ\n次の行　全角空白",
    "[rbm v1]",
    "  先頭空白\t[rbm v001 client=ABC]\r\n末尾  ",
    "絵文字🎬 [rbm v9 x=\"a b\"] 😀",
  ];
  it.each(cases)("%s", (c) => {
    const before = parseComment(c);
    if (before.kind !== "ok") throw new Error("setup");
    const r = writeTag(c, { ...before.tag, version: 123 }, 3);
    if (!r.ok) throw new Error(r.reason);
    const after = parseComment(r.comment);
    if (after.kind !== "ok") throw new Error("after");
    expect(r.comment.slice(0, after.start)).toBe(c.slice(0, before.start));
    expect(r.comment.slice(after.end)).toBe(c.slice(before.end));
    expect(after.tag.version).toBe(123);
  });
  it("タグがなければ末尾に空白1つで追加", () => {
    const r = writeTag("メモ", { version: 0, entries: [] }, 2);
    expect(r).toEqual({ ok: true, comment: "メモ [rbm v00]", changed: true });
  });
  it("空のコメントにはタグだけ", () => {
    const r = writeTag("", { version: 0, entries: [] }, 2);
    expect(r.ok && r.comment).toBe("[rbm v00]");
  });
  it("末尾が改行なら空白を足さない", () => {
    const r = writeTag("メモ\n", { version: 0, entries: [] }, 2);
    expect(r.ok && r.comment).toBe("メモ\n[rbm v00]");
  });
  it("壊れたタグは書き換えない", () => {
    expect(writeTag("[rbm v1 bad]", { version: 2, entries: [] }, 3).ok).toBe(false);
  });
  it("同じ内容なら changed=false", () => {
    const r = writeTag("a [rbm v004]", { version: 4, entries: [] }, 3);
    expect(r.ok && r.changed).toBe(false);
  });
  it("表記ゆれは設定の桁数にそろえて書き戻す", () => {
    const r = updateTag("x [rbm V4] y", 3, (t) => t, () => ({ version: 0, entries: [] }));
    expect(r.ok && r.comment).toBe("x [rbm v004] y");
  });
});

describe("updateTag / entries", () => {
  it("タグがなければ base から作る", () => {
    const r = updateTag("memo", 2, (t) => ({ ...t, version: t.version + 1 }), () => ({ version: 5, entries: [] }));
    expect(r.ok && r.comment).toBe("memo [rbm v06]");
  });
  it("setEntry / getEntry / tagValues", () => {
    let t: RbmTag = { version: 1, entries: [{ key: "Client", value: "A" }] };
    t = setEntry(t, "client", "B");
    expect(getEntry(t, "CLIENT")).toBe("B");
    t = setEntry(t, "id", "42");
    expect(tagValues(t)).toEqual({ Client: "B", id: "42" });
    t = setEntry(t, "id", null);
    expect(t.entries).toHaveLength(1);
  });
});
