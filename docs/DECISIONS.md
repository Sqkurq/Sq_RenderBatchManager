# 実装時の判断記録

設計書 (DESIGN.md) に書かれていない細かい点について、設計書の方針に沿って判断した内容を1行ずつ記録する。

## P0
- 雛形は create-bolt-cep (React / AEFT) で生成し、サンプルコード・未使用アセット・Premiere 用ユーティリティを削除した
- パッケージ名は ae-render-batch-manager、拡張IDは com.rbm.renderbatchmanager、パネルIDは com.rbm.renderbatchmanager.main
- manifest は RequiredRuntime CSXS 12.0、Host AEFT [25.0,99.9]。パネル既定サイズ 360x560、最小幅 320 (9章の 320px 要件)
- ExtendScript の戻り値は {ok, data, error, ms} とし、12-2章の性能ログ用に AE 側処理時間 ms を加えた
- Bolt の evalTS は戻り値を再 JSON 化するため使わず、JSON 文字列をそのまま返す callHost を自作した
- ホスト関数は `import * as` ではなく名前を明示して登録する (`__proto__:null` オブジェクトが ExtendScript で hasOwnProperty を持たないため)
- ExtendScript の型チェックは types-for-adobe の AfterEffects/25.4 を使い、target es5 で型チェックのみ行う (変換は babel)
- Vitest は vite.config.ts (CEP ビルドが走る) を避けるため vitest.config.ts を別に用意した
- フォントは Sq Baton と同じ Mona Sans のみ同梱し、Noto Sans JP (9.5MB) は同梱せず Yu Gothic UI / Meiryo UI にフォールバックする (Windows 専用のため)
- 開発中の確認は AE を使わず、ビルド・型チェック・ユニットテストで行う (AE での確認はユーザーが行う)
