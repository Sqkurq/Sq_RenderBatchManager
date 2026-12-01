// コンポのコメント欄の読み書き (DESIGN.md 7章・12章 #14)
// タグの解析と差し替えはパネル側 (core/commentTag.ts) で行い、ここは「読み直して同じなら書く」だけ。
import { run } from "./result";

const findComp = (compId: number): CompItem | null => {
  // @ts-ignore Project.itemByID
  const item = app.project.itemByID(compId);
  return item && item instanceof CompItem ? item : null;
};

/** コメント欄を読む */
export const rbmGetCompComments = (compIds: number[]): string =>
  run(() => {
    const out: { compId: number; comment: string | null }[] = [];
    for (let i = 0; i < compIds.length; i++) {
      const c = findComp(compIds[i]);
      out.push({ compId: compIds[i], comment: c ? c.comment : null });
    }
    return out;
  });

/**
 * コメント欄を書き換える。書き込み直前に読み直し、expected と違えば書かない (ユーザーが同時に編集した場合)。
 * まとめて 1 つの取り消し単位にする。
 */
export const rbmSetCompComments = (changes: { compId: number; expected: string; next: string }[], undoName: string): string =>
  run(() => {
    if (app.project.renderQueue.rendering) throw new Error("レンダリング中は変更できません");
    const out: { compId: number; ok: boolean; current: string | null }[] = [];
    app.beginUndoGroup(undoName || "RBM: バージョンを変更");
    try {
      for (let i = 0; i < changes.length; i++) {
        const ch = changes[i];
        const c = findComp(ch.compId);
        if (!c) {
          out.push({ compId: ch.compId, ok: false, current: null });
          continue;
        }
        if (c.comment !== ch.expected) {
          out.push({ compId: ch.compId, ok: false, current: c.comment });
          continue;
        }
        if (ch.next !== ch.expected) c.comment = ch.next;
        out.push({ compId: ch.compId, ok: true, current: ch.next });
      }
    } finally {
      app.endUndoGroup();
    }
    return out;
  });
