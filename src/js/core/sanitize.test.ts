import { describe, expect, it } from "vitest";
import { applySpaces, isPathTooLong, sanitizeName, sanitizePath } from "./sanitize";

describe("sanitizeName", () => {
  it("禁止文字を _ に置き換える", () => {
    expect(sanitizeName('a\\b/c:d*e?f"g<h>i|j')).toBe("a_b_c_d_e_f_g_h_i_j");
  });
  it("制御文字も _ にする", () => {
    expect(sanitizeName("a\tb\nc")).toBe("a_b_c");
  });
  it("末尾のドットと空白を削除する", () => {
    expect(sanitizeName("name. . ")).toBe("name");
    expect(sanitizeName("name...")).toBe("name");
  });
  it("先頭の空白は残す (末尾のみ削除)", () => {
    expect(sanitizeName(" name")).toBe(" name");
  });
  it("予約名には末尾に _ を付ける", () => {
    expect(sanitizeName("CON")).toBe("CON_");
    expect(sanitizeName("nul")).toBe("nul_");
    expect(sanitizeName("COM1")).toBe("COM1_");
    expect(sanitizeName("LPT9")).toBe("LPT9_");
    expect(sanitizeName("CON.txt")).toBe("CON_.txt");
  });
  it("予約名を含むだけの名前はそのまま", () => {
    expect(sanitizeName("CONTROL")).toBe("CONTROL");
    expect(sanitizeName("COM10")).toBe("COM10");
  });
  it("日本語はそのまま許可する", () => {
    expect(sanitizeName("ショット_01：修正")).toBe("ショット_01：修正");
  });
  it("絵文字もそのまま", () => {
    expect(sanitizeName("shot🎬01")).toBe("shot🎬01");
  });
  it("空になったら _ を返す", () => {
    expect(sanitizeName("...")).toBe("_");
    expect(sanitizeName("")).toBe("_");
  });
  it("AE標準プロパティの [ ] と # は残す", () => {
    expect(sanitizeName("[compName]_[#####]")).toBe("[compName]_[#####]");
  });
});

describe("applySpaces", () => {
  it("keep / underscore / remove", () => {
    expect(applySpaces("a b  c", "keep")).toBe("a b  c");
    expect(applySpaces("a b  c", "underscore")).toBe("a_b__c");
    expect(applySpaces("a b  c", "remove")).toBe("abc");
  });
  it("全角空白も対象", () => {
    expect(applySpaces("a\u3000b", "underscore")).toBe("a_b");
  });
});

describe("sanitizePath", () => {
  it("各セグメントをサニタイズし、区切りは \ にそろえる", () => {
    expect(sanitizePath("01_Shots/SC01:A\\CON")).toBe("01_Shots\\SC01_A\\CON_");
  });
  it("空のセグメントは詰める", () => {
    expect(sanitizePath("a\\\\b/")).toBe("a\\b");
  });
});

describe("isPathTooLong", () => {
  it("260 文字以上で true", () => {
    expect(isPathTooLong("C:\\" + "a".repeat(250))).toBe(false);
    expect(isPathTooLong("C:\\" + "a".repeat(257))).toBe(true);
  });
});
