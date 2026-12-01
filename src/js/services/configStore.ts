// 設定の 3 層保存 (DESIGN.md 10章)
//   共通:       %APPDATA%\SqRenderBatchManager\config.json
//   プロジェクト: .aep と同じフォルダの <プロジェクト基本名>.rbm.json
// 保存は入力が止まってから 0.5 秒後にまとめて行う (12-2章)
import {
  DEFAULT_VERSION_STRIP_PATTERNS,
  aepsSharingConfig,
  commonConfigPath,
  mergeConfig,
  parseConfigLayer,
  projectConfigPath,
  serializeConfig,
  type ConfigLayer,
} from "../core/config";
import type { RbmConfig } from "../core/types";
import type { FileStore } from "./fileStore";
import type { Logger } from "./logger";

export type ConfigSource = "project" | "common";

export interface LoadedConfig {
  config: RbmConfig;
  source: ConfigSource;
  commonLayer: ConfigLayer;
  projectLayer: ConfigLayer | null;
  projectPath: string | null;
  /** この設定ファイルを使っている .aep (10章) */
  sharingAeps: string[];
  errors: string[];
}

export const SAVE_DEBOUNCE_MS = 500;

export class ConfigStore {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private pending: (() => Promise<void>) | null = null;

  constructor(
    private readonly files: FileStore,
    private readonly log: Logger,
  ) {}

  commonPath(): string {
    return commonConfigPath(this.files.appDataDir());
  }

  private async readLayer(path: string, label: string, errors: string[]): Promise<ConfigLayer | null> {
    const text = await this.files.readText(path);
    if (text === null) return null;
    const r = parseConfigLayer(text);
    if (!r.ok) {
      errors.push(`${label} (${path}) を読めません: ${r.error}`);
      return null;
    }
    if (r.migratedFrom !== null) this.log.info(`${label} を schemaVersion ${r.migratedFrom} から移行しました`);
    return r.layer;
  }

  /** 開いているプロジェクトの設定を読む。未保存なら共通設定だけ */
  async load(aepPath: string | null): Promise<LoadedConfig> {
    const errors: string[] = [];
    const commonLayer = (await this.readLayer(this.commonPath(), "共通設定", errors)) ?? {};
    let projectLayer: ConfigLayer | null = null;
    let projectPath: string | null = null;
    let sharingAeps: string[] = [];
    if (aepPath) {
      const patterns = commonLayer.naming?.versionStripPatterns ?? DEFAULT_VERSION_STRIP_PATTERNS;
      projectPath = projectConfigPath(aepPath, patterns);
      projectLayer = await this.readLayer(projectPath, "プロジェクト設定", errors);
      if (projectLayer) {
        const dir = aepPath.replace(/\\[^\\]*$/, "");
        sharingAeps = aepsSharingConfig(aepPath, await this.files.listDir(dir), patterns);
      }
    }
    const merged = mergeConfig(commonLayer, projectLayer ?? undefined);
    errors.push(...merged.errors.map((e) => `設定の値が不正なため既定値を使います: ${e}`));
    return { config: merged.config, source: projectLayer ? "project" : "common", commonLayer, projectLayer, projectPath, sharingAeps, errors };
  }

  /** 0.5 秒後にまとめて保存する。同じ間に何度呼んでも最後の 1 回だけ */
  scheduleSave(target: ConfigSource, layer: ConfigLayer, aepPath: string | null, patterns: string[], onSaved?: () => void): void {
    this.pendingTarget = target;
    this.pending = async () => {
      try {
        await this.saveNow(target, layer, aepPath, patterns);
        onSaved?.();
      } catch {
        /* ログ済み */
      }
    };
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, SAVE_DEBOUNCE_MS);
  }

  /** 保存待ちの対象 (なければ null) */
  pendingTarget: ConfigSource | null = null;

  /** 保存待ちを捨てる */
  cancel(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.pending = null;
    this.pendingTarget = null;
  }

  async flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const p = this.pending;
    this.pending = null;
    this.pendingTarget = null;
    if (p) await p();
  }

  /** 層 (差分) を保存する */
  async saveNow(target: ConfigSource, layer: ConfigLayer, aepPath: string | null, patterns: string[] = DEFAULT_VERSION_STRIP_PATTERNS): Promise<string> {
    let path: string;
    if (target === "project") {
      if (!aepPath) throw new Error("プロジェクトが未保存のため、プロジェクト設定は保存できません (保存後に作られます)");
      path = projectConfigPath(aepPath, patterns);
    } else path = this.commonPath();
    try {
      await this.files.writeText(path, serializeConfig(layer));
    } catch (e) {
      this.log.error(`設定を保存できません: ${path} — ${(e as Error).message}`);
      throw e;
    }
    return path;
  }

  /** 設定 JSON の書き出し (他の PC への移行・共有) */
  async exportTo(path: string, config: RbmConfig): Promise<void> {
    await this.files.writeText(path, serializeConfig(config));
  }

  /** 設定 JSON の読み込み。不正ならエラー */
  async importFrom(path: string): Promise<ConfigLayer> {
    const text = await this.files.readText(path);
    if (text === null) throw new Error(`ファイルを読めません: ${path}`);
    const r = parseConfigLayer(text);
    if (!r.ok) throw new Error(r.error);
    return r.layer;
  }

  dispose(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}
