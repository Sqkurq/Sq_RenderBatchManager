// evalScript を Promise 化し、{ok, data, error, ms} の JSON 文字列を型付きで受け取る (DESIGN.md 12章 #5)
import { csi } from "../lib/utils/bolt";
import { ns } from "../../shared/shared";

export interface HostResponse<T> {
  ok: boolean;
  data: T;
  error: string | null;
  /** AE 側の処理時間 (ミリ秒, $.hiresTimer) */
  ms: number;
}

export class HostError extends Error {
  constructor(message: string, public readonly ms = 0) {
    super(message);
  }
}

export const isCEP = (): boolean => typeof window !== "undefined" && !!window.cep;

/** ホスト関数を呼ぶ。引数は JSON にして渡す */
export const callHost = <T>(fn: string, ...args: unknown[]): Promise<HostResponse<T>> =>
  new Promise((resolve, reject) => {
    if (!isCEP()) {
      reject(new HostError("CEP 環境ではありません"));
      return;
    }
    const argStr = args.map((a) => JSON.stringify(a)).join(",");
    const script =
      `(function(){try{var h=typeof $!=='undefined'?$:window;var n=h["${ns}"];` +
      `if(!n||!n.${fn})return '{"ok":false,"data":null,"error":"host function not loaded: ${fn}","ms":0}';` +
      `return n.${fn}(${argStr});}catch(e){return '{"ok":false,"data":null,"error":"'+String(e).replace(/["\\\\\\n\\r]/g,' ')+'","ms":0}';}})()`;
    csi.evalScript(script, (res: string) => {
      try {
        const parsed = JSON.parse(res) as HostResponse<T>;
        resolve(parsed);
      } catch {
        reject(new HostError(`ホストの応答を解釈できません: ${String(res).slice(0, 200)}`));
      }
    });
  });

/** ok=false なら例外にする版 */
export const callHostData = async <T>(fn: string, ...args: unknown[]): Promise<{ data: T; ms: number }> => {
  const r = await callHost<T>(fn, ...args);
  if (!r.ok) throw new HostError(r.error || "unknown host error", r.ms);
  return { data: r.data, ms: r.ms };
};
