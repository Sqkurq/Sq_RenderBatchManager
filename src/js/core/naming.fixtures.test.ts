// 命名: RBMトークンとAE標準プロパティを混ぜたテンプレートが、AE の実際のファイル名と一致するかを確認するためのケース (14章)
//
// expectedAE は AE 2025 で実際に書き出したときのファイル名を書く欄。
// verifiedInAE が false のケースは、AE の表記を推定で書いてある。AE で確認したら値を直して true にする。
// (手順: RBM で適用 → キュー一覧に表示される実際のファイル名 (om.file) をここへ写す)
import { describe, expect, it } from "vitest";
import { buildOutput } from "./pathBuilder";
import { makeConfig, makeCtx } from "./testUtils";
import { expandRbmTokens } from "./tokens";

interface NamingCase {
  name: string;
  template: string;
  ctx?: Parameters<typeof makeCtx>[0];
  /** 1 段目 (RBM が展開し、AE に渡す File Template) */
  stage1: string;
  /** AE が実際に付けたファイル名 */
  expectedAE: string;
  verifiedInAE: boolean;
}

const CASES: NamingCase[] = [
  {
    name: "設計書6章の例",
    template: "{comp}_{version}_[frameRate]fps_[compressor].[fileExtension]",
    stage1: "SC01_C010_v004_[frameRate]fps_[compressor].[fileExtension]",
    expectedAE: "SC01_C010_v004_23.976fps_Apple ProRes 422 HQ.mov",
    verifiedInAE: false,
  },
  {
    name: "コンポ名を AE に任せる",
    template: "[compName]_{version}",
    stage1: "[compName]_v004",
    expectedAE: "SC01_C010_v004.mov",
    verifiedInAE: false,
  },
  {
    name: "サイズ",
    template: "{comp}_[width]x[height]",
    stage1: "SC01_C010_[width]x[height]",
    expectedAE: "SC01_C010_1920x1080.mov",
    verifiedInAE: false,
  },
  {
    name: "日付 (RBM と AE)",
    template: "{comp}_{date}_[dateYear][dateMonth][dateDay]",
    stage1: "SC01_C010_20261201_[dateYear][dateMonth][dateDay]",
    expectedAE: "SC01_C010_20261201_20261201.mov",
    verifiedInAE: false,
  },
  {
    name: "連番 (PNG)",
    template: "{comp}_{version}",
    ctx: { ext: "png", format: "PNG Sequence" },
    stage1: "SC01_C010_v004_[####]",
    expectedAE: "SC01_C010_v004_0000.png",
    verifiedInAE: false,
  },
];

describe("命名フィクスチャ (AE の実際のファイル名との照合用)", () => {
  const config = makeConfig({ version: { ...makeConfig().version, format: "v{num:3}" } });
  for (const c of CASES) {
    it(`${c.name}${c.verifiedInAE ? "" : " (AE未確認)"}`, () => {
      const ctx = makeCtx(c.ctx);
      const sequence = ctx.ext === "png";
      const plan = buildOutput({ output: config.output, naming: config.naming, ctx, fileNameTemplate: c.template, sequence });
      expect(plan.errors).toEqual([]);
      expect(plan.fileName).toBe(c.stage1);
      // プレビュー (近似) が AE の結果と一致すること
      const previewName = plan.preview.split("\\").pop();
      expect(previewName).toBe(c.expectedAE);
    });
  }
  it("1 段目は AE標準プロパティを残す", () => {
    const r = expandRbmTokens("[compName]_{comp}", makeCtx());
    expect(r.text).toBe("[compName]_SC01_C010");
  });
});
