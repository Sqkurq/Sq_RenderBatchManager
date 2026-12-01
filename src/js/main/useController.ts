import { createContext, useContext, useSyncExternalStore } from "react";
import type { Controller, ControllerState } from "../services/controller";
import type { LogEntry } from "../services/logger";

export const ControllerContext = createContext<Controller | null>(null);

export const useController = (): Controller => {
  const c = useContext(ControllerContext);
  if (!c) throw new Error("Controller がありません");
  return c;
};

export const useControllerState = (): ControllerState => {
  const c = useController();
  return useSyncExternalStore(c.subscribe, c.getState);
};

export const useLogEntries = (): readonly LogEntry[] => {
  const c = useController();
  // ログは配列をその場で更新するので、件数と最後の id で変化を見る
  const sig = useSyncExternalStore(
    (fn) => c.log.subscribe(fn),
    () => {
      const l = c.log.list();
      return `${l.length}:${l.length ? l[l.length - 1].id : 0}`;
    },
  );
  void sig;
  return c.log.list();
};
