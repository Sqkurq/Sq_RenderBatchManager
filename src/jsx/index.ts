// @include './lib/json2.js'
// ExtendScript の入口。パネルから呼ぶ関数を 1 つの名前空間 (拡張ID) にまとめて登録する。
// 再読み込みしても同じキーへ上書きされるだけなので二重登録にならない (DESIGN.md 12-2章 #6)
// 注意: `import * as` は __proto__:null のオブジェクトになり ExtendScript で扱いにくいので、名前を明示して登録する
import { ns } from "../shared/shared";
import {
  rbmApplyItems,
  rbmGetFingerprint,
  rbmGetProjectInfo,
  rbmGetQueueSnapshot,
  rbmGetSelectedComp,
  rbmListTemplates,
  rbmPing,
  rbmSetRenderFlags,
  rbmAddSelectedComps,
} from "./aeft/queue";
import { rbmGetCompComments, rbmSetCompComments } from "./aeft/comment";

//@ts-ignore
const host = typeof $ !== "undefined" ? $ : window;

const api = {
  rbmPing: rbmPing,
  rbmGetProjectInfo: rbmGetProjectInfo,
  rbmGetFingerprint: rbmGetFingerprint,
  rbmGetQueueSnapshot: rbmGetQueueSnapshot,
  rbmListTemplates: rbmListTemplates,
  rbmApplyItems: rbmApplyItems,
  rbmSetRenderFlags: rbmSetRenderFlags,
  rbmGetSelectedComp: rbmGetSelectedComp,
  rbmAddSelectedComps: rbmAddSelectedComps,
  rbmGetCompComments: rbmGetCompComments,
  rbmSetCompComments: rbmSetCompComments,
};
host[ns] = api;

export type Scripts = typeof api;
