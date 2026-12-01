// レンダーキューの取得と適用 (DESIGN.md 4章・8章・12章)
// ExtendScript 側は薄く保つ: 判断・計算はすべてパネル側で行い、ここは AE の読み書きだけ。
// グローバル変数に AE オブジェクトや増え続ける配列を置かない (12-2章 #6)。
// ES3 相当なので Array.prototype.indexOf / map / forEach、for...of、スプレッドは使わない。
import { run } from "./result";

const STATUS_NAMES: [number, string][] = [];
const statusName = (s: number): string => {
  if (STATUS_NAMES.length === 0) {
    STATUS_NAMES.push([RQItemStatus.QUEUED, "QUEUED"]);
    STATUS_NAMES.push([RQItemStatus.NEEDS_OUTPUT, "NEEDS_OUTPUT"]);
    STATUS_NAMES.push([RQItemStatus.UNQUEUED, "UNQUEUED"]);
    STATUS_NAMES.push([RQItemStatus.RENDERING, "RENDERING"]);
    STATUS_NAMES.push([RQItemStatus.USER_STOPPED, "USER_STOPPED"]);
    STATUS_NAMES.push([RQItemStatus.ERR_STOPPED, "ERR_STOPPED"]);
    STATUS_NAMES.push([RQItemStatus.DONE, "DONE"]);
    STATUS_NAMES.push([RQItemStatus.WILL_CONTINUE, "WILL_CONTINUE"]);
  }
  for (let i = 0; i < STATUS_NAMES.length; i++) if (STATUS_NAMES[i][0] === s) return STATUS_NAMES[i][1];
  return "UNKNOWN";
};

const SEQ_EXTS = ",png,exr,tif,tiff,tga,dpx,jpg,jpeg,psd,bmp,cin,sgi,rla,rpf,hdr,iff,pxr,";

const contains = (arr: string[], s: string): boolean => {
  for (let i = 0; i < arr.length; i++) if (arr[i] === s) return true;
  return false;
};

const aepPath = (): string | null => (app.project && app.project.file ? app.project.file.fsName : null);

const omPath = (om: OutputModule): string => {
  try {
    return om.file ? om.file.fsName : "";
  } catch (e) {
    return "";
  }
};

const omName = (om: OutputModule): string => {
  try {
    // @ts-ignore OutputModule.name (出力モジュールの名前 = 最後に適用したテンプレート名)
    return om.name ? String(om.name) : "";
  } catch (e) {
    return "";
  }
};

/** P0: 接続確認。レンダーキューのアイテム数と AE のバージョン */
export const rbmPing = (): string =>
  run(() => ({ numItems: app.project ? app.project.renderQueue.numItems : 0, aeVersion: app.version }));

/** プロジェクトの状態 (.aep パス、レンダリング中か) */
export const rbmGetProjectInfo = (): string =>
  run(() => {
    const open = !!app.project;
    return {
      aepPath: aepPath(),
      rendering: open ? app.project.renderQueue.rendering : false,
      open: open,
    };
  });

/**
 * ポーリング用の指紋 (12-2章 #1)。キューの数 ＋ 各アイテムのコンポID・状態・OM数・レンダリング対象 だけをつなげる。
 * getSettings やフォルダ走査はしない。何も書き換えない。
 */
export const rbmGetFingerprint = (): string =>
  run(() => {
    if (!app.project) return { fp: "", aepPath: null, rendering: false, open: false, numItems: 0 };
    const rq = app.project.renderQueue;
    const rendering = rq.rendering;
    const n = rq.numItems;
    let fp = String(n);
    if (!rendering) {
      for (let i = 1; i <= n; i++) {
        const it = rq.item(i);
        fp += "|" + it.comp.id + ":" + it.status + ":" + it.numOutputModules + ":" + (it.render ? 1 : 0);
      }
    }
    return { fp: fp, aepPath: aepPath(), rendering: rendering, open: true, numItems: n };
  });

interface FolderInfo {
  id: number;
  name: string;
  parentId: number;
}

/**
 * キューの詳細 (4章「取得する情報」)。フォルダ階層はパネル側でフォルダIDごとにキャッシュするので、
 * knownFolderIds にないフォルダだけ返す (12-2章 #3)。
 */
export const rbmGetQueueSnapshot = (knownFolderIds: number[]): string =>
  run(() => {
    if (!app.project) return { project: { aepPath: null, rendering: false, open: false }, items: [], folders: [] };
    const rq = app.project.renderQueue;
    const rootId = app.project.rootFolder.id;
    const known: { [id: string]: boolean } = {};
    for (let k = 0; k < knownFolderIds.length; k++) known[String(knownFolderIds[k])] = true;
    const folders: FolderInfo[] = [];
    const items: any[] = [];
    const rendering = rq.rendering;
    for (let i = 1; i <= rq.numItems; i++) {
      const it = rq.item(i);
      const comp = it.comp;
      // 未知のフォルダだけ親へさかのぼって集める
      let f: FolderItem | null = comp.parentFolder;
      while (f && f.id !== rootId && !known[String(f.id)]) {
        known[String(f.id)] = true;
        folders.push({ id: f.id, name: f.name, parentId: f.parentFolder ? f.parentFolder.id : rootId });
        f = f.parentFolder;
      }
      const oms: any[] = [];
      for (let j = 1; j <= it.numOutputModules; j++) {
        const om = it.outputModule(j);
        oms.push({ path: omPath(om), template: omName(om) });
      }
      items.push({
        index: i,
        status: statusName(it.status),
        render: it.render,
        compId: comp.id,
        compName: comp.name,
        parentFolderId: comp.parentFolder ? comp.parentFolder.id : rootId,
        comment: comp.comment,
        width: comp.width,
        height: comp.height,
        frameRate: comp.frameRate,
        pixelAspect: comp.pixelAspect,
        duration: comp.duration,
        timeSpanStart: it.timeSpanStart,
        timeSpanDuration: it.timeSpanDuration,
        oms: oms,
      });
    }
    return { project: { aepPath: aepPath(), rendering: rendering, open: true }, items: items, folders: folders, rootId: rootId };
  });

/**
 * OM テンプレートとレンダリング設定テンプレートの一覧 (8章)。キューにアイテムがないと AE から取れないので、
 * その場合は null を返し、パネル側が AE の環境設定ファイルから読む。
 */
export const rbmListTemplates = (): string =>
  run(() => {
    if (!app.project || app.project.renderQueue.numItems === 0) return null;
    const it = app.project.renderQueue.item(1);
    const om: string[] = [];
    const rs: string[] = [];
    const omT = it.outputModule(1).templates;
    for (let i = 0; i < omT.length; i++) if (omT[i].indexOf("_HIDDEN") !== 0) om.push(omT[i]);
    const rsT = it.templates;
    for (let i = 0; i < rsT.length; i++) if (rsT[i].indexOf("_HIDDEN") !== 0) rs.push(rsT[i]);
    return { om: om, rs: rs };
  });

// ---------- 適用 (8章「1アイテムへの適用手順」) ----------

interface VariantPlan {
  dir: string;
  file: string;
  hasExtToken: boolean;
  hasAeProps: boolean;
}

interface OMApplyPlan {
  template: string;
  movie: VariantPlan;
  sequence: VariantPlan;
}

interface ItemApplyPlan {
  index: number;
  compId: number;
  /** 照合用: 計画を立てたときの出力パス (並べ替え対策) */
  expectPaths: string[];
  rsTemplate: string;
  rsOverrides: { [k: string]: any } | null;
  oms: OMApplyPlan[];
  /** 「保留」にする (レンダリング対象のチェックを外す) */
  hold: boolean;
  /** コメント欄の書き換え。expected と今の値が違えば書かない */
  comment: { expected: string; next: string } | null;
}

const findItem = (plan: ItemApplyPlan): RenderQueueItem | null => {
  const rq = app.project.renderQueue;
  const matches = (it: RenderQueueItem): boolean => {
    if (it.comp.id !== plan.compId) return false;
    if (it.numOutputModules !== plan.expectPaths.length) return false;
    for (let j = 1; j <= it.numOutputModules; j++) {
      if (omPath(it.outputModule(j)).toLowerCase() !== plan.expectPaths[j - 1].toLowerCase()) return false;
    }
    return true;
  };
  if (plan.index >= 1 && plan.index <= rq.numItems && matches(rq.item(plan.index))) return rq.item(plan.index);
  for (let i = 1; i <= rq.numItems; i++) if (matches(rq.item(i))) return rq.item(i);
  return null;
};

const extOf = (name: string): string => {
  const dot = name.lastIndexOf(".");
  return dot >= 0 ? name.substring(dot + 1) : "";
};

const applyOne = (plan: ItemApplyPlan): any => {
  const warnings: string[] = [];
  const it = findItem(plan);
  if (!it) return { ok: false, compId: plan.compId, error: "キューのアイテムが見つかりません (並べ替え・削除された可能性があります)", warnings: warnings };
  if (it.status === RQItemStatus.RENDERING || it.status === RQItemStatus.DONE) {
    return { ok: false, compId: plan.compId, error: "レンダリング中・完了済みのアイテムは変更しません", warnings: warnings };
  }
  // 1. レンダリング設定
  if (plan.rsTemplate) {
    if (!contains(it.templates, plan.rsTemplate)) {
      return { ok: false, compId: plan.compId, error: "レンダリング設定テンプレートが見つかりません: " + plan.rsTemplate, warnings: warnings };
    }
    it.applyTemplate(plan.rsTemplate);
  }
  // 2. 上書き
  if (plan.rsOverrides) {
    try {
      it.setSettings(plan.rsOverrides);
    } catch (e: any) {
      warnings.push("レンダリング設定の上書きに失敗: " + e.message);
    }
  }
  // 3. OM の数をそろえる
  // @ts-ignore OMCollection.add() (型定義にないが AE にはある)
  while (it.numOutputModules < plan.oms.length) it.outputModules.add();
  while (it.numOutputModules > plan.oms.length) it.outputModule(it.numOutputModules).remove();

  const results: any[] = [];
  for (let i = 1; i <= plan.oms.length; i++) {
    const p = plan.oms[i - 1];
    let om = it.outputModule(i);
    // 4a. コーデック
    if (p.template) {
      if (!contains(om.templates, p.template)) {
        return { ok: false, compId: plan.compId, error: "出力モジュールテンプレートが見つかりません: " + p.template, warnings: warnings };
      }
      om.applyTemplate(p.template);
      om = it.outputModule(i); // 4b. 取り直し (12章 #3)
    }
    // 4c. 拡張子を調べる (未設定なら仮のパスを入れる)
    if (!om.file) {
      om.file = new File(Folder.temp.fsName + "\\rbm_probe");
      om = it.outputModule(i);
    }
    const ext = om.file ? extOf(om.file.name) : "";
    let format = "";
    try {
      const s: any = om.getSettings(GetSettingsFormat.STRING);
      format = s && s["Format"] ? String(s["Format"]) : "";
    } catch (e) {
      format = "";
    }
    const isSeq = SEQ_EXTS.indexOf("," + ext.toLowerCase() + ",") >= 0 || /sequence/i.test(format);
    const v = isSeq ? p.sequence : p.movie;
    // 4d. パスを入れる
    if (v.hasAeProps) {
      // AE標準プロパティは AE に展開させる (6章 2段階展開)
      om.setSettings({
        "Output File Info": {
          "Base Path": v.dir,
          "Subfolder Path": "",
          "File Template": v.file + (v.hasExtToken ? "" : ".[fileExtension]"),
        },
      });
    } else {
      om.file = new File(v.dir + "\\" + v.file + (ext ? "." + ext : ""));
    }
    om = it.outputModule(i);
    results.push({ path: omPath(om), ext: ext, format: format, isSequence: isSeq, template: p.template });
  }
  // 保留
  if (plan.hold) it.render = false;
  // 5. コメント欄 (書き込み直前に読み直し、計画時と同じときだけ書く: 12章 #14)
  let commentWritten = false;
  if (plan.comment) {
    if (it.comp.comment === plan.comment.expected) {
      it.comp.comment = plan.comment.next;
      commentWritten = true;
    } else {
      warnings.push("コメント欄が変更されていたため、バージョンタグを書きませんでした");
    }
  }
  return { ok: true, compId: plan.compId, outputs: results, commentWritten: commentWritten, warnings: warnings };
};

/** 複数アイテムへの適用を 1 回の呼び出し・1 つの取り消し単位で行う (8章・12章 #10・12-2章 #5) */
export const rbmApplyItems = (plans: ItemApplyPlan[]): string =>
  run(() => {
    if (!app.project) throw new Error("プロジェクトが開いていません");
    if (app.project.renderQueue.rendering) throw new Error("レンダリング中は変更できません");
    const out: any[] = [];
    app.beginUndoGroup("RBM: レンダー設定を適用");
    try {
      for (let i = 0; i < plans.length; i++) {
        try {
          out.push(applyOne(plans[i]));
        } catch (e: any) {
          out.push({ ok: false, compId: plans[i].compId, error: String(e.message || e), warnings: [] });
        }
      }
    } finally {
      app.endUndoGroup();
    }
    return out;
  });

/** レンダリング対象のチェック (保留の解除・設定に使う) */
export const rbmSetRenderFlags = (changes: { index: number; compId: number; expectPaths: string[]; render: boolean }[]): string =>
  run(() => {
    if (app.project.renderQueue.rendering) throw new Error("レンダリング中は変更できません");
    const out: boolean[] = [];
    app.beginUndoGroup("RBM: レンダリング対象を変更");
    try {
      for (let i = 0; i < changes.length; i++) {
        const c = changes[i];
        const it = findItem({ index: c.index, compId: c.compId, expectPaths: c.expectPaths } as ItemApplyPlan);
        if (it && it.status !== RQItemStatus.RENDERING && it.status !== RQItemStatus.DONE) {
          it.render = c.render;
          out.push(true);
        } else out.push(false);
      }
    } finally {
      app.endUndoGroup();
    }
    return out;
  });

/** 選択中のコンポ (プリセットのライブプレビュー用)。何も書き換えない */
export const rbmGetSelectedComp = (): string =>
  run(() => {
    if (!app.project) return null;
    let comp: CompItem | null = null;
    const active = app.project.activeItem;
    if (active && active instanceof CompItem) comp = active;
    else {
      const sel = app.project.selection;
      for (let i = 0; i < sel.length; i++) {
        if (sel[i] instanceof CompItem) {
          comp = sel[i] as CompItem;
          break;
        }
      }
    }
    if (!comp) return null;
    const rootId = app.project.rootFolder.id;
    const folders: string[] = [];
    let f: FolderItem | null = comp.parentFolder;
    while (f && f.id !== rootId) {
      folders.unshift(f.name);
      f = f.parentFolder;
    }
    return {
      compId: comp.id,
      compName: comp.name,
      folders: folders,
      comment: comp.comment,
      width: comp.width,
      height: comp.height,
      frameRate: comp.frameRate,
      pixelAspect: comp.pixelAspect,
      duration: comp.duration,
      timeSpanStart: comp.workAreaStart,
      timeSpanDuration: comp.workAreaDuration,
    };
  });

/** レンダリング開始 (「レンダリング直前にフォルダを作る」設定のとき、フォルダを作ってから呼ぶ) */
export const rbmStartRender = (): string =>
  run(() => {
    if (app.project.renderQueue.rendering) throw new Error("すでにレンダリング中です");
    app.project.renderQueue.render();
    return true;
  });
