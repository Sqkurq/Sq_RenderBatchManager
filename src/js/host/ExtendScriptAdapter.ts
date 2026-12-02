// HostAdapter の ExtendScript (CEP) 版
import type { ProjectInfo } from "../core/types";
import { csi } from "../lib/utils/bolt";
import { callHostData } from "./evalHost";
import type {
  CommentChange,
  CommentChangeResult,
  CompInfo,
  Fingerprint,
  HostAdapter,
  ItemApplyPlan,
  ItemApplyResult,
  RawQueueSnapshot,
  RenderFlagChange,
  RenderStatusEvent,
  Timed,
} from "./HostAdapter";
import { RENDER_STATUS_EVENT } from "./HostAdapter";

const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

const timed = async <T>(fn: string, ...args: unknown[]): Promise<Timed<T>> => {
  const t0 = now();
  const { data, ms } = await callHostData<T>(fn, ...args);
  return { data, hostMs: ms, roundTripMs: now() - t0 };
};

export class ExtendScriptAdapter implements HostAdapter {
  readonly kind = "extendscript" as const;

  async getProjectInfo(): Promise<ProjectInfo> {
    return (await callHostData<ProjectInfo>("rbmGetProjectInfo")).data;
  }
  getFingerprint(): Promise<Timed<Fingerprint>> {
    return timed<Fingerprint>("rbmGetFingerprint");
  }
  getQueueSnapshot(knownFolderIds: number[]): Promise<Timed<RawQueueSnapshot>> {
    return timed<RawQueueSnapshot>("rbmGetQueueSnapshot", knownFolderIds);
  }
  async listTemplates(): Promise<{ om: string[]; rs: string[] } | null> {
    return (await callHostData<{ om: string[]; rs: string[] } | null>("rbmListTemplates")).data;
  }
  applyItems(plans: ItemApplyPlan[]): Promise<Timed<ItemApplyResult[]>> {
    return timed<ItemApplyResult[]>("rbmApplyItems", plans);
  }
  async getCompComments(compIds: number[]) {
    return (await callHostData<{ compId: number; comment: string | null }[]>("rbmGetCompComments", compIds)).data;
  }
  async setCompComments(changes: CommentChange[], undoName: string): Promise<CommentChangeResult[]> {
    return (await callHostData<CommentChangeResult[]>("rbmSetCompComments", changes, undoName)).data;
  }
  async setRenderFlags(changes: RenderFlagChange[]): Promise<boolean[]> {
    return (await callHostData<boolean[]>("rbmSetRenderFlags", changes)).data;
  }
  async getSelectedComp(): Promise<CompInfo | null> {
    return (await callHostData<CompInfo | null>("rbmGetSelectedComp")).data;
  }
  async addSelectedComps(): Promise<{ index: number; compId: number; name: string }[]> {
    return (await callHostData<{ index: number; compId: number; name: string }[]>("rbmAddSelectedComps")).data;
  }
  /** ExtendScript の onStatusChanged が送る CSXSEvent を受け取る (AE を呼ばない) */
  subscribeRenderStatus(cb: (e: RenderStatusEvent) => void): () => void {
    const handler = (ev: { data?: unknown }) => {
      try {
        const d = typeof ev.data === "string" ? JSON.parse(ev.data) : ev.data;
        if (d && typeof d.compId === "number") cb({ compId: d.compId, status: String(d.status), remaining: Number(d.remaining) || 0 });
      } catch {
        /* 壊れた通知は無視する */
      }
    };
    csi.addEventListener(RENDER_STATUS_EVENT, handler as never, undefined);
    return () => csi.removeEventListener(RENDER_STATUS_EVENT, handler as never, undefined);
  }
  async revealInExplorer(path: string): Promise<void> {
    // エクスプローラーの起動は Node で行う (AE のスレッドを使わない)
    const cp = window.cep_node.require("child_process") as typeof import("child_process");
    const fs = window.cep_node.require("fs") as typeof import("fs");
    let target = path;
    // 存在する最も深いフォルダを開く
    while (target && !fs.existsSync(target)) {
      const i = target.lastIndexOf("\\");
      if (i <= 2) break;
      target = target.slice(0, i);
    }
    cp.spawn("explorer.exe", [target], { detached: true, stdio: "ignore" }).unref();
  }
}
