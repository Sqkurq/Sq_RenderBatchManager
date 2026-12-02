// HostAdapter のモック。AE なしで画面を確認するときとテストで使う。
// AE の挙動のうち RBM に関係する部分 (テンプレートで拡張子が決まる、連番は [#] が付く 等) だけをまねる。
import type { ProjectInfo, RQStatus } from "../core/types";
import type {
  CommentChange,
  CommentChangeResult,
  CompInfo,
  Fingerprint,
  HostAdapter,
  ItemApplyPlan,
  ItemApplyResult,
  RawQueueItem,
  RawQueueSnapshot,
  RenderFlagChange,
  RenderStatusEvent,
  Timed,
} from "./HostAdapter";

export interface MockComp {
  id: number;
  name: string;
  folders: string[];
  comment: string;
  width: number;
  height: number;
  frameRate: number;
  duration: number;
}

interface MockItem {
  comp: MockComp;
  status: RQStatus;
  render: boolean;
  oms: { path: string; template: string }[];
  rsTemplate: string;
}

export const MOCK_TEMPLATES: Record<string, { ext: string; format: string }> = {
  RBM_ProRes422HQ: { ext: "mov", format: "QuickTime" },
  RBM_H264_Preview: { ext: "mp4", format: "H.264" },
  RBM_PNG_Seq: { ext: "png", format: "PNG Sequence" },
  "Lossless": { ext: "avi", format: "AVI" },
};

const t = <T>(data: T): Timed<T> => ({ data, hostMs: 0.3, roundTripMs: 1 });

export class MockAdapter implements HostAdapter {
  readonly kind = "mock" as const;
  aepPath: string | null = "D:\\Works\\ProjectA\\ae\\ProjectA_v003.aep";
  rendering = false;
  comps: MockComp[] = [];
  items: MockItem[] = [];
  rsTemplates = ["Best Settings", "Draft Settings"];
  calls: string[] = [];
  /** applyItems の 1 回の呼び出し = 1 つの取り消し単位 */
  undoGroups = 0;
  private folderIds = new Map<string, number>();
  private nextFolderId = 1000;

  addComp(c: Partial<MockComp> & { name: string }): MockComp {
    const comp: MockComp = {
      id: c.id ?? this.comps.length + 1,
      folders: [],
      comment: "",
      width: 1920,
      height: 1080,
      frameRate: 23.976,
      duration: 10,
      ...c,
    };
    this.comps.push(comp);
    return comp;
  }
  /** コンポをキューに入れる (AE のドラッグ&ドロップ相当)。出力先は未設定 */
  enqueue(comp: MockComp): void {
    this.items.push({ comp, status: "NEEDS_OUTPUT", render: true, oms: [{ path: "", template: "Lossless" }], rsTemplate: "Best Settings" });
  }
  /** レンダリングをまねる。対象のアイテムを DONE (または中止) にし、AE と同じようにアイテムごとに通知する */
  renderAll(result: "DONE" | "USER_STOPPED" = "DONE"): void {
    const targets = this.items.filter((it) => it.render && it.status === "QUEUED");
    targets.forEach((it, i) => {
      it.status = "RENDERING";
      this.emit({ compId: it.comp.id, status: "RENDERING", remaining: targets.length - i });
      it.status = result;
      this.emit({ compId: it.comp.id, status: result, remaining: targets.length - i - 1 });
    });
  }
  /** プロジェクトパネルで選んでいるコンポ (ID) */
  selection: number[] = [];
  private renderListeners = new Set<(e: RenderStatusEvent) => void>();
  private emit(e: RenderStatusEvent): void {
    for (const l of this.renderListeners) l(e);
  }
  subscribeRenderStatus(cb: (e: RenderStatusEvent) => void): () => void {
    this.renderListeners.add(cb);
    return () => this.renderListeners.delete(cb);
  }

  private folderId(path: string[]): number {
    if (!path.length) return 0;
    const key = path.join("\u0000");
    let id = this.folderIds.get(key);
    if (!id) {
      id = this.nextFolderId++;
      this.folderIds.set(key, id);
    }
    return id;
  }

  async getProjectInfo(): Promise<ProjectInfo> {
    return { aepPath: this.aepPath, rendering: this.rendering, open: true };
  }
  async getFingerprint(): Promise<Timed<Fingerprint>> {
    this.calls.push("fingerprint");
    const fp = [this.items.length, ...this.items.map((i) => `${i.comp.id}:${i.status}:${i.oms.length}:${i.render ? 1 : 0}`)].join("|");
    return t({ fp, aepPath: this.aepPath, rendering: this.rendering, open: true, numItems: this.items.length });
  }
  async getQueueSnapshot(knownFolderIds: number[]): Promise<Timed<RawQueueSnapshot>> {
    this.calls.push("snapshot");
    const known = new Set(knownFolderIds);
    const folders: RawQueueSnapshot["folders"] = [];
    const items: RawQueueItem[] = this.items.map((it, i) => {
      for (let d = 1; d <= it.comp.folders.length; d++) {
        const id = this.folderId(it.comp.folders.slice(0, d));
        if (!known.has(id)) {
          known.add(id);
          folders.push({ id, name: it.comp.folders[d - 1], parentId: this.folderId(it.comp.folders.slice(0, d - 1)) });
        }
      }
      return {
        index: i + 1,
        status: it.status,
        render: it.render,
        compId: it.comp.id,
        compName: it.comp.name,
        parentFolderId: this.folderId(it.comp.folders),
        comment: it.comp.comment,
        width: it.comp.width,
        height: it.comp.height,
        frameRate: it.comp.frameRate,
        duration: it.comp.duration,
        timeSpanStart: 0,
        timeSpanDuration: it.comp.duration,
        oms: it.oms.map((o) => ({ path: o.path, template: o.template })),
      };
    });
    return t({ project: { aepPath: this.aepPath, rendering: this.rendering, open: true }, items, folders, rootId: 0 });
  }
  async listTemplates() {
    return { om: Object.keys(MOCK_TEMPLATES), rs: this.rsTemplates };
  }
  async applyItems(plans: ItemApplyPlan[]): Promise<Timed<ItemApplyResult[]>> {
    this.calls.push(`apply:${plans.length}`);
    this.undoGroups++;
    const out: ItemApplyResult[] = plans.map((plan) => {
      const it =
        this.items[plan.index - 1]?.comp.id === plan.compId ? this.items[plan.index - 1] : this.items.find((i) => i.comp.id === plan.compId);
      if (!it) return { ok: false, compId: plan.compId, error: "キューのアイテムが見つかりません", warnings: [] };
      if (plan.rsTemplate && !this.rsTemplates.includes(plan.rsTemplate))
        return { ok: false, compId: plan.compId, error: "レンダリング設定テンプレートが見つかりません: " + plan.rsTemplate, warnings: [] };
      const outputs: import("./HostAdapter").OMApplyOutput[] = [];
      for (const p of plan.oms) {
        if (p.template && !MOCK_TEMPLATES[p.template])
          return { ok: false, compId: plan.compId, error: "出力モジュールテンプレートが見つかりません: " + p.template, warnings: [] };
      }
      it.oms = plan.oms.map((p) => {
        const tpl = MOCK_TEMPLATES[p.template] ?? MOCK_TEMPLATES.Lossless;
        const isSeq = /sequence/i.test(tpl.format);
        const v = isSeq ? p.sequence : p.movie;
        let file = v.file + (v.hasAeProps && !v.hasExtToken ? ".[fileExtension]" : v.hasAeProps ? "" : "." + tpl.ext);
        // AE 自身が展開する部分 (連番の [#] はそのまま残る)
        file = file
          .replace(/\[fileExtension\]/g, tpl.ext)
          .replace(/\[compName\]/g, it.comp.name)
          .replace(/\[width\]/g, String(it.comp.width))
          .replace(/\[height\]/g, String(it.comp.height));
        const path = `${v.dir}\\${file}`;
        outputs.push({ path, ext: tpl.ext, format: tpl.format, isSequence: isSeq, template: p.template });
        return { path, template: p.template || "Lossless" };
      });
      if (it.status === "NEEDS_OUTPUT" || it.status === "UNQUEUED") it.status = "QUEUED";
      if (plan.hold) {
        it.render = false;
        it.status = "UNQUEUED";
      }
      let commentWritten = false;
      const warnings: string[] = [];
      if (plan.comment) {
        if (it.comp.comment === plan.comment.expected) {
          it.comp.comment = plan.comment.next;
          commentWritten = true;
        } else warnings.push("コメント欄が変更されていたため、バージョンタグを書きませんでした");
      }
      return { ok: true, compId: plan.compId, outputs, commentWritten, warnings };
    });
    return t(out);
  }
  async getCompComments(compIds: number[]) {
    return compIds.map((id) => ({ compId: id, comment: this.comps.find((c) => c.id === id)?.comment ?? null }));
  }
  async setCompComments(changes: CommentChange[]): Promise<CommentChangeResult[]> {
    this.undoGroups++;
    return changes.map((ch) => {
      const c = this.comps.find((x) => x.id === ch.compId);
      if (!c || c.comment !== ch.expected) return { compId: ch.compId, ok: false, current: c?.comment ?? null };
      c.comment = ch.next;
      return { compId: ch.compId, ok: true, current: ch.next };
    });
  }
  async setRenderFlags(changes: RenderFlagChange[]): Promise<boolean[]> {
    return changes.map((c) => {
      const same = (i: MockItem) => i.comp.id === c.compId && i.oms.map((o) => o.path.toLowerCase()).join(";") === c.expectPaths.map((p) => p.toLowerCase()).join(";");
      const byIndex = this.items[c.index - 1];
      const it = byIndex && same(byIndex) ? byIndex : this.items.find(same);
      if (!it) return false;
      it.render = c.render;
      it.status = c.render ? "QUEUED" : "UNQUEUED";
      return true;
    });
  }
  async getSelectedComp(): Promise<CompInfo | null> {
    const c = this.comps[0];
    if (!c) return null;
    return { compId: c.id, compName: c.name, folders: c.folders, comment: c.comment, width: c.width, height: c.height, frameRate: c.frameRate, duration: c.duration, timeSpanStart: 0, timeSpanDuration: c.duration };
  }
  async addSelectedComps(): Promise<{ index: number; compId: number; name: string }[]> {
    this.undoGroups++;
    const out: { index: number; compId: number; name: string }[] = [];
    for (const id of this.selection) {
      const c = this.comps.find((x) => x.id === id);
      if (!c) continue;
      this.enqueue(c);
      out.push({ index: this.items.length, compId: c.id, name: c.name });
    }
    return out;
  }
  async revealInExplorer(): Promise<void> {}
}
