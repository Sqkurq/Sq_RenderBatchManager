// ファイル操作 (CEP の Node.js)。設定 JSON の読み書き、出力先の走査、フォルダ作成。
// フォルダ走査は AE ではなくここで非同期に行い、結果をフォルダごとにキャッシュする (12-2章 #7)。
// フォルダ全体の常時監視 (fs.watch) は使わない。

export interface FileStore {
  readText(path: string): Promise<string | null>;
  /** 親フォルダがなければ作る */
  writeText(path: string, text: string): Promise<void>;
  exists(path: string): Promise<boolean>;
  mkdirp(path: string): Promise<void>;
  /** フォルダ直下の名前 (なければ空) */
  listDir(path: string): Promise<string[]>;
  /** baseDir から depth 階層下までのファイルのフルパス (キャッシュあり) */
  scanFiles(baseDir: string, depth: number): Promise<string[]>;
  /** 走査キャッシュを捨てる (dir を指定すればそのフォルダを含むものだけ) */
  invalidate(dir?: string): void;
  /** 連番の出力先に、同じ名前の連番ファイルがあるか */
  sequenceExists(dir: string, prefix: string, suffix: string): Promise<boolean>;
  appDataDir(): string;
  userName(): string;
}

/** 走査キャッシュ。上限を超えたら古いものから捨てる (12-2章: 例 200 フォルダ) */
export class ScanCache {
  private map = new Map<string, { files: string[]; at: number }>();
  constructor(
    private readonly limit = 200,
    private readonly ttlMs = 30000,
  ) {}
  get(key: string, now = Date.now()): string[] | undefined {
    const e = this.map.get(key);
    if (!e) return undefined;
    if (now - e.at > this.ttlMs) {
      this.map.delete(key);
      return undefined;
    }
    // 使ったものを最新にする
    this.map.delete(key);
    this.map.set(key, e);
    return e.files;
  }
  set(key: string, files: string[], now = Date.now()): void {
    this.map.delete(key);
    this.map.set(key, { files, at: now });
    while (this.map.size > this.limit) {
      const oldest = this.map.keys().next().value as string;
      this.map.delete(oldest);
    }
  }
  invalidate(dir?: string): void {
    if (!dir) {
      this.map.clear();
      return;
    }
    const d = dir.toLowerCase();
    for (const k of [...this.map.keys()]) {
      const base = k.split("|")[0].toLowerCase();
      if (d.startsWith(base) || base.startsWith(d)) this.map.delete(k);
    }
  }
  get size() {
    return this.map.size;
  }
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Node.js (CEP) 版 */
export class NodeFileStore implements FileStore {
  private cache = new ScanCache();
  private fs: typeof import("fs");
  private path: typeof import("path");
  private os: typeof import("os");

  constructor() {
    const req = window.cep_node.require;
    this.fs = req("fs");
    this.path = req("path");
    this.os = req("os");
  }

  async readText(p: string): Promise<string | null> {
    try {
      return await this.fs.promises.readFile(p, "utf8");
    } catch {
      return null;
    }
  }
  async writeText(p: string, text: string): Promise<void> {
    await this.fs.promises.mkdir(this.path.dirname(p), { recursive: true });
    // 一時ファイルに書いてから置き換える (途中で落ちても壊れた JSON を残さない)
    const tmp = p + ".tmp";
    await this.fs.promises.writeFile(tmp, text, "utf8");
    await this.fs.promises.rename(tmp, p);
  }
  async exists(p: string): Promise<boolean> {
    try {
      await this.fs.promises.access(p);
      return true;
    } catch {
      return false;
    }
  }
  async mkdirp(p: string): Promise<void> {
    await this.fs.promises.mkdir(p, { recursive: true });
    this.cache.invalidate(p);
  }
  async listDir(p: string): Promise<string[]> {
    try {
      return await this.fs.promises.readdir(p);
    } catch {
      return [];
    }
  }
  async scanFiles(baseDir: string, depth: number): Promise<string[]> {
    const key = `${baseDir}|${depth}`;
    const hit = this.cache.get(key);
    if (hit) return hit;
    const out: string[] = [];
    const walk = async (dir: string, d: number) => {
      let ents: import("fs").Dirent[];
      try {
        ents = await this.fs.promises.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of ents) {
        const full = dir.replace(/\\$/, "") + "\\" + e.name;
        if (e.isDirectory()) {
          if (d > 0) await walk(full, d - 1);
          // 連番はコンポ名フォルダの中にあるので、フォルダ名も候補に入れる
          out.push(full + "\\");
        } else out.push(full);
      }
    };
    await walk(baseDir, depth);
    this.cache.set(key, out);
    return out;
  }
  invalidate(dir?: string): void {
    this.cache.invalidate(dir);
  }
  async sequenceExists(dir: string, prefix: string, suffix: string): Promise<boolean> {
    const re = new RegExp(`^${escapeRe(prefix)}\\d+${escapeRe(suffix)}$`, "i");
    const names = await this.listDir(dir);
    return names.some((n) => re.test(n));
  }
  appDataDir(): string {
    return window.cep_node.process.env.APPDATA || this.path.join(this.os.homedir(), "AppData", "Roaming");
  }
  userName(): string {
    try {
      return this.os.userInfo().username;
    } catch {
      return window.cep_node.process.env.USERNAME || "";
    }
  }
}

/** メモリ上の版 (テストとブラウザでの画面確認用) */
export class MemoryFileStore implements FileStore {
  files = new Map<string, string>();
  dirs = new Set<string>();
  private k = (p: string) => p.replace(/\//g, "\\").replace(/\\$/, "").toLowerCase();

  async readText(p: string) {
    return this.files.get(this.k(p)) ?? null;
  }
  async writeText(p: string, text: string) {
    this.files.set(this.k(p), text);
  }
  async exists(p: string) {
    const key = this.k(p);
    return this.files.has(key) || this.dirs.has(key);
  }
  async mkdirp(p: string) {
    const segs = this.k(p).split("\\");
    for (let i = 1; i <= segs.length; i++) this.dirs.add(segs.slice(0, i).join("\\"));
  }
  async listDir(p: string) {
    const base = this.k(p) + "\\";
    const names = new Set<string>();
    for (const f of [...this.files.keys(), ...this.dirs]) if (f.startsWith(base)) names.add(f.slice(base.length).split("\\")[0]);
    return [...names];
  }
  /** テスト用: 原文の大文字小文字を保つため、追加したパスをそのまま返す */
  added: string[] = [];
  addFile(p: string, text = "") {
    this.files.set(this.k(p), text);
    this.added.push(p);
  }
  async scanFiles(baseDir: string, depth: number) {
    const base = this.k(baseDir) + "\\";
    return this.added.filter((f) => {
      const k = this.k(f);
      return k.startsWith(base) && k.slice(base.length).split("\\").length <= depth + 1;
    });
  }
  invalidate() {}
  async sequenceExists(dir: string, prefix: string, suffix: string) {
    const re = new RegExp(`^${escapeRe(prefix)}\\d+${escapeRe(suffix)}$`, "i");
    return (await this.listDir(dir)).some((n) => re.test(n));
  }
  appDataDir() {
    return "C:\\Users\\mock\\AppData\\Roaming";
  }
  userName() {
    return "mock";
  }
}
