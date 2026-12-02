// ルールの適用 (F-02 手動一括適用 / F-01 自動適用の実処理)
// 判断はすべてここ (パネル側) で行い、ホストには「何をどこへ書くか」だけを渡す (DESIGN.md 11章)。
import { parseComment, tagDigits, writeTag } from "../core/commentTag";
import { isAbsoluteWinPath } from "../core/pathBuilder";
import { formatVersion } from "../core/tokens";
import { buildItemPlan, existenceProbe, expectedPaths, scanSpecsForItem, type ItemPlan, type PlanEnv } from "../core/plan";
import type { ItemState } from "../core/queueDiff";
import type { QueueItemSnapshot, RbmTag } from "../core/types";
import { bumpOnApply, decideVersion, findQueueCollisions, maxVersionFromPaths, resolveConflictAsync } from "../core/versioning";
import type { HostAdapter, ItemApplyPlan, ItemApplyResult, VariantPlan } from "../host/HostAdapter";
import type { FileStore } from "./fileStore";
import type { Logger } from "./logger";

export interface ApplyDeps {
  host: HostAdapter;
  files: FileStore;
  log: Logger;
  env: PlanEnv;
  /** キュー全体 (同じパスに出すアイテムの検出用) */
  queue: QueueItemSnapshot[];
  /** 20 件ごとに区切る (12-2章 #5) */
  chunkSize?: number;
  chunkPauseMs?: number;
  sleep?: (ms: number) => Promise<void>;
  /** 性能ログ */
  onTiming?: (label: string, hostMs: number, roundTripMs: number) => void;
}

export interface ApplyOutcome {
  item: QueueItemSnapshot;
  state: ItemState;
  version: number;
  presetId: string;
  /** 適用後の実際の出力パス */
  paths: string[];
  message?: string;
}

interface Prepared {
  item: QueueItemSnapshot;
  version: number;
  tag: RbmTag | null;
  plan: ItemPlan | null;
  hold: boolean;
  state: ItemState | null;
  message?: string;
  comment: { expected: string; next: string } | null;
  preChecked: boolean;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

const variant = (p: { dir: string; fileName: string; hasExtToken: boolean; hasAeProps: boolean }): VariantPlan => ({
  dir: p.dir,
  file: p.fileName,
  hasExtToken: p.hasExtToken,
  hasAeProps: p.hasAeProps,
});

export const outputExists = async (files: FileStore, path: string): Promise<boolean> => {
  if (!path) return false;
  const p = existenceProbe(path);
  if (p.kind === "file") return files.exists(p.path);
  return files.sequenceExists(p.dir, p.prefix, p.suffix);
};

const dirOf = (p: string) => p.slice(0, Math.max(0, p.lastIndexOf("\\")));

/**
 * アイテムにルールを適用する。
 * forceVersion: 衝突で繰り上げた後の再適用で使う
 */
export const applyToItems = async (
  items: QueueItemSnapshot[],
  deps: ApplyDeps,
  forceVersion?: Map<number, number>,
): Promise<ApplyOutcome[]> => {
  const { env, files, log, host } = deps;
  const cfg = env.config;
  const digits = tagDigits(cfg.version.format);

  // 未保存のプロジェクトは保留 (5章「例外処理」)
  if (!env.aepPath && !isAbsoluteWinPath(cfg.output.root)) {
    return items.map((item) => ({
      item,
      state: "hold" as const,
      version: 0,
      presetId: env.selectedPresetId,
      paths: item.oms.map((o) => o.path),
      message: "プロジェクトが未保存です。保存してから適用してください",
    }));
  }

  // ---- コンポごとにバージョンを決める (同じコンポは同じバージョン) ----
  const groups = new Map<number, { version: number; tag: RbmTag | null; tagToWrite: RbmTag | null; error?: string; items: QueueItemSnapshot[] }>();
  for (const item of items) {
    const g = groups.get(item.compId);
    if (g) {
      g.items.push(item);
      continue;
    }
    const parsed = parseComment(item.comment);
    const tag = parsed.kind === "ok" ? parsed.tag : null;
    let scanMax: number | null = null;
    const needScan = (cfg.version.mode === "comment" && parsed.kind === "none") || cfg.version.mode === "folderScan";
    if (needScan) {
      for (const spec of scanSpecsForItem(item, env, tag)) {
        const found = maxVersionFromPaths(await files.scanFiles(spec.baseDir, spec.depth), spec.pattern);
        if (found !== null && (scanMax === null || found > scanMax)) scanMax = found;
      }
    }
    const d = decideVersion({
      mode: cfg.version.mode,
      parsed,
      scanMax,
      start: cfg.version.start,
      aepPath: env.aepPath,
      compId: item.compId,
      resetOnDuplicate: cfg.version.resetOnDuplicate,
    });
    for (const w of d.warnings) log.warn(`${item.compName}: ${w}`);
    if (scanMax !== null && parsed.kind === "none") log.version(`${item.compName}: 出力先に v${scanMax} まであるため v${d.version} から始めます`);
    const forced = forceVersion?.get(item.compId);
    groups.set(item.compId, { version: forced ?? d.version, tag: d.tag, tagToWrite: d.tagToWrite, error: d.error, items: [item] });
  }

  // ---- 計画 ----
  const prepared: Prepared[] = items.map((item) => {
    const g = groups.get(item.compId)!;
    const base: Prepared = { item, version: g.version, tag: g.tag, plan: null, hold: false, state: null, comment: null, preChecked: false };
    if (g.error) return { ...base, state: "error", message: g.error };
    const plan = buildItemPlan(item, env, g.version, g.tag);
    for (const w of plan.warnings) log.warn(`${item.compName}: ${w}`);
    if (plan.errors.length) return { ...base, plan, state: "error", message: plan.errors.join(" / ") };
    return { ...base, plan };
  });

  // ---- 出力先に同名ファイルがあるか (F-08)。適用前に分かるものはここで ----
  for (const [compId, g] of groups) {
    const ps = prepared.filter((p) => p.item.compId === compId && p.plan && !p.state);
    if (!ps.length || !ps.every((p) => expectedPaths(p.item, env, g.version, g.tag, false))) continue;
    const pathsFor = (v: number) => ps.flatMap((p) => expectedPaths(p.item, env, v, g.tag, false) ?? []);
    const r = await resolveConflictAsync(cfg.conflict, g.version, async (v) => {
      for (const path of pathsFor(v)) if (await outputExists(files, path)) return true;
      return false;
    });
    for (const p of ps) p.preChecked = true;
    if (r.action === "hold") {
      for (const p of ps) {
        p.hold = true;
        p.state = "conflict";
        p.message = `出力先に同名ファイルがあるため保留しました (v${g.version})`;
      }
    } else if (r.action === "bump") {
      log.version(`${ps[0].item.compName}: 出力先に v${g.version} があるため v${r.version} へ上げました`);
      g.version = r.version;
      for (const p of ps) {
        p.version = r.version;
        p.plan = buildItemPlan(p.item, env, r.version, g.tag);
      }
    } else if (r.action === "overwrite") {
      log.warn(`${ps[0].item.compName}: 出力先の v${g.version} を上書きします`);
    }
  }

  // ---- キュー内で同じパスに出すもの ----
  const inBatch = new Set(items);
  const outputs = [
    ...deps.queue.filter((q) => !inBatch.has(q)).map((q, i) => ({ key: `q${i}`, paths: q.oms.map((o) => o.path) })),
    ...prepared.map((p, i) => ({ key: `p${i}`, paths: p.plan && !p.state ? expectedPaths(p.item, env, p.version, p.tag, false) ?? [] : [] })),
  ];
  const collisions = findQueueCollisions(outputs);
  prepared.forEach((p, i) => {
    const hit = collisions.get(`p${i}`);
    if (hit && !p.state) {
      p.hold = true;
      p.state = "conflict";
      p.message = `キュー内の別のアイテムと同じパスに書き出します: ${hit}`;
    }
  });

  // ---- コメント欄のタグ (コンポごとに最初のアイテムだけが書く) ----
  if (cfg.version.mode === "comment") {
    const done = new Set<number>();
    for (const p of prepared) {
      if (p.state === "error" || done.has(p.item.compId)) continue;
      done.add(p.item.compId);
      const g = groups.get(p.item.compId)!;
      let next: RbmTag | null = g.tagToWrite ?? g.tag;
      if (!next) continue;
      const bumpNow = cfg.version.bumpOn === "apply" && !p.hold;
      // 変える必要がないときは書かない (取り消し履歴を増やさない)
      if (!g.tagToWrite && next.version === p.version && !bumpNow) continue;
      next = { ...next, version: p.version };
      if (bumpNow) next = bumpOnApply(next, p.version);
      const w = writeTag(p.item.comment, next, digits);
      if (!w.ok) {
        p.state = "error";
        p.message = `コメント欄のタグが壊れているため書き換えません: ${w.reason}`;
      } else if (w.changed) p.comment = { expected: p.item.comment, next: w.comment };
    }
  }

  // ---- ホストへ (20 件ごと) ----
  const toApply = prepared.filter((p) => p.plan && p.state !== "error");
  const hostPlans: ItemApplyPlan[] = toApply.map((p) => ({
    index: p.item.index,
    compId: p.item.compId,
    expectPaths: p.item.oms.map((o) => o.path),
    rsTemplate: p.plan!.preset.renderSettingsTemplate,
    rsOverrides: Object.keys(p.plan!.preset.renderSettingsOverrides).length ? p.plan!.preset.renderSettingsOverrides : null,
    oms: p.plan!.oms.map((om) => ({ template: om.template, movie: variant(om.movie), sequence: variant(om.sequence) })),
    hold: p.hold,
    comment: p.comment,
  }));
  const chunk = deps.chunkSize ?? 20;
  const results: ItemApplyResult[] = [];
  for (let i = 0; i < hostPlans.length; i += chunk) {
    if (i > 0) await (deps.sleep ?? defaultSleep)(deps.chunkPauseMs ?? 50);
    const part = hostPlans.slice(i, i + chunk);
    try {
      const r = await host.applyItems(part);
      deps.onTiming?.(`適用 ${part.length} 件`, r.hostMs, r.roundTripMs);
      results.push(...r.data);
    } catch (e) {
      const msg = (e as Error).message || String(e);
      for (const pl of part) results.push({ ok: false, compId: pl.compId, error: msg, warnings: [] });
    }
  }

  // ---- 結果 ----
  const outcomes: ApplyOutcome[] = [];
  const retry = new Map<number, number>();
  const retryItems: QueueItemSnapshot[] = [];
  let ri = 0;
  for (const p of prepared) {
    const presetId = p.plan?.preset.id ?? env.selectedPresetId;
    if (!p.plan || p.state === "error") {
      log.error(`${p.item.compName}: ${p.message ?? "適用できません"}`);
      outcomes.push({ item: p.item, state: "error", version: p.version, presetId, paths: p.item.oms.map((o) => o.path), message: p.message });
      continue;
    }
    const r = results[ri++];
    for (const w of r.warnings) log.warn(`${p.item.compName}: ${w}`);
    if (!r.ok) {
      log.error(`${p.item.compName}: ${r.error ?? "AE 側で適用に失敗しました"}`);
      outcomes.push({ item: p.item, state: "error", version: p.version, presetId, paths: p.item.oms.map((o) => o.path), message: r.error });
      continue;
    }
    for (const o of r.outputs) if (o.template) env.templateInfo[o.template] = { ext: o.ext, format: o.format, isSequence: o.isSequence };
    const paths = r.outputs.map((o) => o.path);
    let state: ItemState = p.state ?? "applied";
    let message = p.message;

    // フォルダ作成 (5章ルール6)。レンダリングは AE のボタンで行うので、常に適用時に作る
    // (旧設定 createFolders = beforeRender も適用時に作る)
    {
      for (const path of paths) {
        try {
          await files.mkdirp(dirOf(path));
        } catch (e) {
          state = "error";
          message = `出力フォルダを作れません (書き込み権限を確認してください): ${dirOf(path)} — ${(e as Error).message}`;
        }
      }
    }

    // 適用前に確かめられなかったものは、実際のパスで確かめる
    if (state === "applied" && !p.preChecked && cfg.conflict !== "overwrite") {
      let hit = "";
      for (const path of paths) if (await outputExists(files, path)) hit = path;
      if (hit) {
        if (cfg.conflict === "bump" && !forceVersion) {
          const g = groups.get(p.item.compId)!;
          const res = await resolveConflictAsync("bump", p.version, async (v) => {
            for (const path of expectedPaths(p.item, env, v, g.tag, true) ?? []) if (await outputExists(files, path)) return true;
            return false;
          });
          if (res.action === "bump") {
            retry.set(p.item.compId, res.version);
            log.version(`${p.item.compName}: 出力先に v${p.version} があるため v${res.version} で設定し直します`);
          }
        } else {
          state = "conflict";
          message = `出力先に同名ファイルがあるため保留しました: ${hit}`;
          await host.setRenderFlags([{ index: p.item.index, compId: p.item.compId, expectPaths: paths, render: false }]).catch(() => undefined);
        }
      }
    }
    if (state === "applied") log.info(`適用: ${p.item.compName} → ${paths.join(" , ")}`);
    else if (state === "conflict") log.warn(`衝突: ${p.item.compName} — ${message}`);
    else if (state === "error") log.error(`${p.item.compName}: ${message}`);
    if (r.commentWritten && p.comment) log.version(`${p.item.compName}: コメント欄のバージョンタグを書きました (${formatVersion(p.version, cfg.version.format)})`);
    outcomes.push({ item: { ...p.item, oms: paths.map((path) => ({ path })) }, state, version: p.version, presetId, paths, message });
  }

  // 適用後のパスがキュー内の別アイテムと同じなら衝突 (拡張子が未知で適用前に確かめられなかった分)
  const after = findQueueCollisions([
    ...deps.queue.filter((q) => !inBatch.has(q)).map((q, i) => ({ key: `q${i}`, paths: q.oms.map((o) => o.path) })),
    ...outcomes.map((o, i) => ({ key: `o${i}`, paths: o.state === "applied" ? o.paths : [] })),
  ]);
  for (let i = 0; i < outcomes.length; i++) {
    const hit = after.get(`o${i}`);
    if (!hit) continue;
    const o = outcomes[i];
    o.state = "conflict";
    o.message = `キュー内の別のアイテムと同じパスに書き出します: ${hit}`;
    log.warn(`衝突: ${o.item.compName} — ${o.message}`);
    await host.setRenderFlags([{ index: o.item.index, compId: o.item.compId, expectPaths: o.paths, render: false }]).catch(() => undefined);
  }

  // 衝突で繰り上げたものをもう一度適用する (1 回だけ)
  if (retry.size) {
    for (const o of outcomes) if (retry.has(o.item.compId)) retryItems.push(o.item);
    const comments: { compId: number; comment: string | null }[] = await host.getCompComments([...retry.keys()]).catch(() => []);
    const cmap = new Map<number, string | null>(comments.map((c) => [c.compId, c.comment]));
    const fresh: QueueItemSnapshot[] = retryItems.map((it) => ({ ...it, comment: cmap.get(it.compId) ?? it.comment }));
    const again = await applyToItems(fresh, { ...deps, queue: deps.queue }, retry);
    return outcomes.map((o) => again.find((a) => a.item.compId === o.item.compId && a.item.index === o.item.index) ?? o);
  }
  for (const o of outcomes) for (const p of o.paths) files.invalidate(dirOf(p));
  return outcomes;
};

