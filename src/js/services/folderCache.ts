// プロジェクトパネルのフォルダ階層のキャッシュ (12-2章 #3: フォルダIDごとにパネル側でキャッシュ)
import type { QueueItemSnapshot } from "../core/types";
import type { FolderInfo, RawQueueItem } from "../host/HostAdapter";

export class FolderCache {
  private map = new Map<number, { name: string; parentId: number }>();

  knownIds(): number[] {
    return [...this.map.keys()];
  }
  add(folders: FolderInfo[]): void {
    for (const f of folders) this.map.set(f.id, { name: f.name, parentId: f.parentId });
  }
  clear(): void {
    this.map.clear();
  }
  /** フォルダIDからルートまでたどり、ルート→直上の名前の配列にする */
  resolve(folderId: number, rootId: number): string[] {
    const names: string[] = [];
    let id = folderId;
    let guard = 0;
    while (id !== rootId && guard++ < 1000) {
      const f = this.map.get(id);
      if (!f) break;
      names.unshift(f.name);
      id = f.parentId;
    }
    return names;
  }
  toSnapshot(raw: RawQueueItem, rootId: number): QueueItemSnapshot & { pixelAspect?: number } {
    const { parentFolderId, ...rest } = raw;
    return { ...rest, folders: this.resolve(parentFolderId, rootId) };
  }
}
