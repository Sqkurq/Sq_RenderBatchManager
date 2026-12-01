import { run } from "./result";

/** P0: 接続確認。レンダーキューのアイテム数と AE のバージョンを返す */
export const rbmPing = (): string =>
  run(() => {
    return {
      numItems: app.project ? app.project.renderQueue.numItems : 0,
      aeVersion: app.version,
    };
  });
