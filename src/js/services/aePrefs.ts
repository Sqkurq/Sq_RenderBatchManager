// キューが空で AE からテンプレート一覧を取れないとき、AE の環境設定ファイルから読む。
// 出典: Bolt CEP の src/js/lib/utils/aeft.ts (getPrefsDir / getOutputModules / getRenderSettingsList) を必要な部分だけ取り込み、
// Windows 専用・例外処理つきに書き換えたもの。

const getLatestFile = (fs: typeof import("fs"), path: typeof import("path"), dir: string, suffix: string): string | null => {
  let latest: string | null = null;
  let latestTime = -1;
  for (const f of fs.readdirSync(dir)) {
    if (!f.includes(suffix)) continue;
    const t = fs.statSync(path.join(dir, f)).mtime.valueOf();
    if (t > latestTime) {
      latest = f;
      latestTime = t;
    }
  }
  return latest;
};

export const readTemplatesFromPrefs = (): { om: string[]; rs: string[] } | null => {
  if (typeof window === "undefined" || !window.cep_node) return null;
  try {
    const req = window.cep_node.require;
    const fs = req("fs") as typeof import("fs");
    const path = req("path") as typeof import("path");
    const appVersion: string = JSON.parse(window.__adobe_cep__.getHostEnvironment()).appVersion;
    const dir = path.join(window.cep_node.process.env.APPDATA || "", "Adobe", "After Effects", parseFloat(appVersion).toFixed(1));
    const om: string[] = [];
    const rs: string[] = [];
    const omFile = getLatestFile(fs, path, dir, "indep-output.txt");
    if (omFile) {
      const txt = fs.readFileSync(path.join(dir, omFile), "utf8");
      for (const line of txt.match(/"Output Module Spec Strings Name .* = ".*."/g) ?? []) {
        const s = line.split("=").pop()?.trim().replace(/"/g, "");
        if (s && !s.includes("_HIDDEN X-Factor")) om.push(s);
      }
    }
    const rsFile = getLatestFile(fs, path, dir, "indep-render.txt");
    if (rsFile) {
      const lines = fs.readFileSync(path.join(dir, rsFile), "utf8").match(/[^\r\n]+/g) ?? [];
      const first = lines.findIndex((l) => l.includes("Render Settings List"));
      const last = lines.findIndex((l) => l.includes("Still Frame RS Index"));
      if (first >= 0 && last > first) {
        const block = lines
          .slice(first, last)
          .join("")
          .trim()
          .replace(/^.*=/g, "")
          .replace(/\t/g, "")
          .replace(/\\/g, "")
          .replace(/""/g, "");
        for (const s of block.match(/".*?"/g) ?? []) if (!s.includes("_HIDDEN X-Factor")) rs.push(s.replace(/"/g, ""));
      }
    }
    return { om, rs };
  } catch {
    return null;
  }
};
