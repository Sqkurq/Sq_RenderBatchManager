\# AE Render Batch Manager (RBM)



After Effects 2025 (v25) / Windows 専用の CEP パネル拡張。出力先・バージョン表記・命名はすべて環境設定から変更可能にし、コードに固定しない。レンダーキューの出力先・命名・コーデック・バージョンを自動設定する。

仕様の正は docs/DESIGN.md。迷ったら実装する前に質問すること。



\## 技術構成

\- 雛形: Bolt CEP (Vite + React + TypeScript)

\- パネル: src/js/   ホスト: src/jsx/ (ExtendScript, ES3 にトランスパイル)

\- コアロジック: src/js/core/ — AE API に依存しない純粋関数のみ

\- テスト: Vitest (src/js/core/\*\*/\*.test.ts)



\## 守ること

\- core/ から CSInterface や ExtendScript を呼ばない。ホスト処理は HostAdapter 経由

\- ExtendScript 側は薄く。戻り値は必ず {ok, data, error} の JSON 文字列

\- レンダーキューを変更する処理は beginUndoGroup / endUndoGroup で囲む

\- OutputModule を変更したら必ず rqItem.outputModule(i) で取り直す

\- コンポの comment は \[rbm ...] 以外を変更しない

\- レンダリング中 (renderQueue.rendering) はポーリングで何も書き換えない

\- core/ を変更したらテストを追加し、npm test が通ることを確認する

\- 軽量化のルールは DESIGN.md 12-2章に従う。ポーリングでは指紋だけ返し、getSettings やフォルダ走査をしない

\- ExtendScript 側に AE オブジェクトや増え続ける配列を保持しない。パネル側のタイマー・イベントは必ず解除処理を書く



\## コマンド

\- npm run dev    開発ビルド (AE にホットリロード)

\- npm test       ユニットテスト

\- npm run zxp    配布用 ZXP 作成

