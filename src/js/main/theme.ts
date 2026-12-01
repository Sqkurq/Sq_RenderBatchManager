// AE のテーマ色に合わせる (DESIGN.md 9章「UIの決まり」)。
// 配色の構成 (背景・文字・線・アクセント) は Sq Baton の panel.css に合わせ、背景色だけ AE のパネル色を使う。
import { csi } from "../lib/utils/bolt";

const THEME_EVENT = "com.adobe.csxs.events.ThemeColorChanged";

const applyColors = () => {
  try {
    const env = JSON.parse(window.__adobe_cep__.getHostEnvironment() as unknown as string);
    const c = env.appSkinInfo.panelBackgroundColor.color as { red: number; green: number; blue: number };
    const r = Math.round(c.red);
    const g = Math.round(c.green);
    const b = Math.round(c.blue);
    const light = (r * 299 + g * 587 + b * 114) / 1000 > 140;
    const root = document.documentElement.style;
    root.setProperty("--bg", `rgb(${r}, ${g}, ${b})`);
    const fg = light ? "17,17,17" : "238,238,238";
    root.setProperty("--text", `rgb(${fg})`);
    root.setProperty("--line", `rgba(${fg},.17)`);
    root.setProperty("--line-strong", `rgba(${fg},.35)`);
    root.setProperty("--muted", `rgba(${fg},.58)`);
    root.setProperty("--hover", `rgba(${fg},.065)`);
    root.setProperty("--field", `rgba(${fg},.065)`);
    document.documentElement.style.colorScheme = light ? "light" : "dark";
  } catch {
    /* ブラウザでのプレビューなど: 既定の暗色のまま */
  }
};

/** テーマを適用し、変更イベントを購読する。戻り値で解除する */
export const subscribeTheme = (): (() => void) => {
  if (!window.cep) return () => undefined;
  applyColors();
  const handler = () => applyColors();
  csi.addEventListener(THEME_EVENT, handler, undefined);
  return () => csi.removeEventListener(THEME_EVENT, handler, undefined);
};
