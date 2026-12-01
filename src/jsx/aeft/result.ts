// パネルへ返す値は必ず {ok, data, error, ms} の JSON 文字列 (DESIGN.md 12章 #5)
// ms は AE 側の処理時間 ($.hiresTimer) で、性能ログに使う (12-2章)

export const run = (fn: () => any): string => {
  // $.hiresTimer は読むたびにリセットされるマイクロ秒カウンタ
  $.hiresTimer;
  try {
    const data = fn();
    const ms = $.hiresTimer / 1000;
    return JSON.stringify({ ok: true, data: data, error: null, ms: ms });
  } catch (e: any) {
    const ms = $.hiresTimer / 1000;
    const msg = e && e.message ? String(e.message) + (e.line ? " (line " + e.line + ")" : "") : String(e);
    return JSON.stringify({ ok: false, data: null, error: msg, ms: ms });
  }
};
