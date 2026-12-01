// ログ (F-13)。メモリ上は最新 1,000 件まで (12-2章「メモリリークを防ぐ」)
export type LogLevel = "info" | "warn" | "error" | "version" | "perf";

export interface LogEntry {
  id: number;
  time: Date;
  level: LogLevel;
  message: string;
}

export const LOG_LIMIT = 1000;

export class Logger {
  private entries: LogEntry[] = [];
  private seq = 0;
  private listeners = new Set<() => void>();

  constructor(private readonly limit = LOG_LIMIT) {}

  add(level: LogLevel, message: string): void {
    this.entries.push({ id: ++this.seq, time: new Date(), level, message });
    if (this.entries.length > this.limit) this.entries.splice(0, this.entries.length - this.limit);
    this.emit();
  }
  info(m: string) {
    this.add("info", m);
  }
  warn(m: string) {
    this.add("warn", m);
  }
  error(m: string) {
    this.add("error", m);
  }
  version(m: string) {
    this.add("version", m);
  }
  perf(m: string) {
    this.add("perf", m);
  }

  list(): readonly LogEntry[] {
    return this.entries;
  }
  clear(): void {
    this.entries = [];
    this.emit();
  }
  /** テキスト保存用 */
  toText(): string {
    const pad = (n: number, w = 2) => String(n).padStart(w, "0");
    return this.entries
      .map((e) => {
        const t = e.time;
        const ts = `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())} ${pad(t.getHours())}:${pad(t.getMinutes())}:${pad(t.getSeconds())}`;
        return `${ts}\t${e.level.toUpperCase()}\t${e.message}`;
      })
      .join("\r\n");
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private emit() {
    for (const l of this.listeners) l();
  }
}
