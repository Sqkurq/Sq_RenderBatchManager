import { describe, expect, it } from "vitest";
import { diffQueue, itemKey, keyedItems, nextPollDelay, snapshotKey, type ManagedEntry, type PollPolicyInput } from "./queueDiff";
import { makeItem } from "./testUtils";

const managedOf = (...entries: Partial<ManagedEntry>[]) =>
  new Map(entries.map((e) => [e.key!, { compId: 1, outputPaths: [], version: 0, state: "applied", presetId: "master", ...e } as ManagedEntry]));

const RBM = "D:\\R\\a_v001.mov";
const rule = (item: { oms: { path: string }[] }) => item.oms.some((o) => o.path.startsWith("D:\\R\\"));

describe("キー", () => {
  it("コンポID + 出力パス (大文字小文字・区切りを無視)", () => {
    expect(itemKey(1, ["D:/R/A.mov"])).toBe(itemKey(1, ["d:\\r\\a.mov"]));
    expect(snapshotKey(makeItem({ compId: 5, oms: [{ path: "X" }, { path: "Y" }] }))).toBe("5|x;y");
  });
  it("同じキーが複数なら出現順の番号を付ける", () => {
    const ks = keyedItems([makeItem(), makeItem(), makeItem({ compId: 2 })]).map((k) => k.key);
    expect(ks).toEqual(["42|", "42|#1", "2|"]);
  });
});

describe("diffQueue", () => {
  it("初回は基準を作るだけ (added にしない)", () => {
    const d = diffQueue({ prev: null, next: [makeItem()], managed: new Map(), matchesRule: rule });
    expect(d.added).toEqual([]);
  });
  it("前回になかったアイテムは added", () => {
    const a = makeItem({ compId: 1 });
    const b = makeItem({ compId: 2, index: 2 });
    const d = diffQueue({ prev: [a], next: [a, b], managed: new Map(), matchesRule: rule });
    expect(d.added.map((i) => i.compId)).toEqual([2]);
  });
  it("10 個まとめて入れても取り漏らしも二重もない", () => {
    const prev = [makeItem({ compId: 100 })];
    const next = [...prev, ...Array.from({ length: 10 }, (_, i) => makeItem({ compId: i + 1, index: i + 2 }))];
    const d = diffQueue({ prev, next, managed: new Map(), matchesRule: rule });
    expect(d.added.map((i) => i.compId)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    // 適用後 (管理対象になった) の次のポーリングでは何も追加されない
    const managed = managedOf(...keyedItems(next.slice(1)).map(({ key, item }) => ({ key, compId: item.compId })));
    expect(diffQueue({ prev: next, next, managed, matchesRule: rule }).added).toEqual([]);
  });
  it("同じコンポを2つ入れても両方 added", () => {
    const a = makeItem();
    const d = diffQueue({ prev: [], next: [a, { ...a, index: 2 }], managed: new Map(), matchesRule: rule });
    expect(d.added).toHaveLength(2);
  });
  it("ルールに一致するものは restored", () => {
    const a = makeItem({ oms: [{ path: RBM }] });
    const d = diffQueue({ prev: null, next: [a], managed: new Map(), matchesRule: rule });
    expect(d.restored).toHaveLength(1);
    expect(d.added).toEqual([]);
  });
  it("並べ替え・削除後も管理状態がずれない", () => {
    const a = makeItem({ compId: 1, index: 1, oms: [{ path: "D:\\R\\a.mov" }] });
    const b = makeItem({ compId: 2, index: 2, oms: [{ path: "D:\\R\\b.mov" }] });
    const c = makeItem({ compId: 3, index: 3, oms: [{ path: "D:\\R\\c.mov" }] });
    const managed = managedOf({ key: snapshotKey(a), compId: 1 }, { key: snapshotKey(b), compId: 2 }, { key: snapshotKey(c), compId: 3 });
    const next = [{ ...c, index: 1 }, { ...a, index: 2 }];
    const d = diffQueue({ prev: [a, b, c], next, managed, matchesRule: () => false });
    expect(d.added).toEqual([]);
    expect(d.removedKeys).toEqual([snapshotKey(b)]);
  });
  it("管理対象が DONE になったら completed", () => {
    const a = makeItem({ oms: [{ path: RBM }] });
    const managed = managedOf({ key: snapshotKey(a), compId: 42 });
    const d = diffQueue({ prev: [a], next: [{ ...a, status: "DONE" }], managed, matchesRule: rule });
    expect(d.completed).toHaveLength(1);
  });
  it("前から DONE / 未管理 / 中止 / +1済みは completed にしない", () => {
    const a = makeItem({ oms: [{ path: RBM }], status: "DONE" });
    const key = snapshotKey(a);
    expect(diffQueue({ prev: [a], next: [a], managed: managedOf({ key }), matchesRule: rule }).completed).toEqual([]);
    const q = { ...a, status: "QUEUED" as const };
    expect(diffQueue({ prev: [q], next: [a], managed: new Map(), matchesRule: rule }).completed).toEqual([]);
    expect(diffQueue({ prev: [q], next: [{ ...a, status: "USER_STOPPED" }], managed: managedOf({ key }), matchesRule: rule }).completed).toEqual(
      [],
    );
    expect(diffQueue({ prev: [q], next: [a], managed: managedOf({ key, bumped: true }), matchesRule: rule }).completed).toEqual([]);
  });
});

describe("nextPollDelay", () => {
  const base = (o: Partial<PollPolicyInput> = {}): PollPolicyInput => ({
    baseMs: 1500,
    prevDelayMs: 1500,
    hidden: false,
    autoApply: true,
    idleMs: 0,
    lastCallMs: 5,
    projectOpen: true,
    ...o,
  });
  it("通常は設定の間隔", () => expect(nextPollDelay(base())).toBe(1500));
  it("非表示なら 5 秒", () => expect(nextPollDelay(base({ hidden: true }))).toBe(5000));
  it("非表示で自動適用オフなら止める", () => expect(nextPollDelay(base({ hidden: true, autoApply: false }))).toBeNull());
  it("1 分変化がなければ 3 秒", () => expect(nextPollDelay(base({ idleMs: 60000 }))).toBe(3000));
  it("200ms を超えたら 2 倍 (上限 5 秒)", () => {
    expect(nextPollDelay(base({ lastCallMs: 250 }))).toBe(3000);
    expect(nextPollDelay(base({ lastCallMs: 250, prevDelayMs: 4000 }))).toBe(5000);
  });
  it("プロジェクトが開いていなければ最長間隔", () => expect(nextPollDelay(base({ projectOpen: false }))).toBe(5000));
});
