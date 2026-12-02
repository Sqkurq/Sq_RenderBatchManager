# Sq RenderBatchManager (RBM)

[![AI Slop](https://narusenia.github.io/ai-slop-badge/badges/ai-slop.svg)](https://narusenia.github.io/ai-slop-badge/)

After Effects 2025 (v25) / Windows 専用の CEP パネル拡張。レンダーキューに入れたコンポの
出力先・ファイル名・コーデック・バージョン番号を、プロジェクトのルールに従って自動で設定します。
仕様は [docs/DESIGN.md](docs/DESIGN.md)、実装中の判断は [docs/DECISIONS.md](docs/DECISIONS.md)。

## 画面

<p>
  <img src="docs/images/queue.png" width="240" alt="キュー: 状態アイコン・コンポ名・バージョンの一覧。行を開くと出力先とバージョン操作">
  <img src="docs/images/settings-basic.png" width="240" alt="設定の基本: 出力ルート、AE の階層、ファイル名、同名ファイル">
  <img src="docs/images/presets.png" width="240" alt="プリセット: レンダリング設定と複数の出力モジュール、ライブプレビュー">
</p>
<p>
  <img src="docs/images/settings-1.png" width="240" alt="設定の詳細 (前半): 保存先、出力先、バージョン、命名">
  <img src="docs/images/settings-2.png" width="240" alt="設定の詳細 (後半): 変換表、カスタムトークン、動作">
  <img src="docs/images/log.png" width="240" alt="ログ: 適用・バージョン変更・警告・エラーの履歴">
</p>

- **キュー**: プロジェクトパネルでコンポを選んで「＋ 選択コンポを追加」を押すと、レンダーキューに入れて出力先・ファイル名・テンプレート・バージョンを設定する。状態はアイコンで表示 (✓ 完了 / ● 適用済 / ⚠ 同名ファイル / ✕ エラー / ○ 未適用)。行の右端でバージョンを −/+ (番号をクリックで直接入力)。行をクリックすると出力先などの詳細が開く (複数同時に開ける)
- **まとめて操作**: 行の左のチェックで複数選び (Shift + クリックで範囲)、上部の「選択に適用」でプルダウンのプリセットを適用。一覧の上の帯で、選んだ行のバージョンをまとめて −/+ したり「V02 に揃える」ことができる
- **上部**: ↻ で AE のキューを読み直す、⚙ で設定、プルダウンでプリセットを切り替え、「選択に適用」でチェックした行に適用。レンダーキューに新しく入ったアイテムには、プルダウンのプリセットを自動で適用する (開く前からあったアイテムは書き換えない)
- **設定**: よく使う項目だけの「基本」、レンダリング設定と出力モジュールの「プリセット」、すべての項目の「詳細」
- **ログ**: 右下のアイコンから。適用・書き出し完了・バージョン変更・警告・エラーの履歴

スクリーンショットは架空のプロジェクトで撮っています。撮り直すときは `npm run dev` を起動した状態で `npm run screenshots` を実行します (docs/images に保存)。

## ZXP でインストールして使う (開発環境なし)

ZXP は自己署名で署名済みなので、PlayerDebugMode の設定は要りません。

1. ZXP を作る (開発する PC で 1 回): `npm install` → `npm run zxp` → `dist\zxp\com.sq.renderbatchmanager.zxp` ができる
2. 使う PC で AE を終了し、次のどちらかでインストールする
   - 付属スクリプト: `powershell -ExecutionPolicy Bypass -File scripts\install-zxp.ps1 -Zxp <ZXPのパス>`  
     (`%APPDATA%\Adobe\CEP\extensions\com.sq.renderbatchmanager` に展開。開発用リンクがあれば外す)
   - ZXP インストーラー (aescripts ZXP Installer など) に ZXP をドラッグ
3. AE を起動し、ウィンドウ > エクステンション (レガシー) > Sq RenderBatchManager
4. 更新するときは新しい ZXP で 2 をやり直す。設定 (`%APPDATA%\SqRenderBatchManager\config.json` と `*.rbm.json`) は残る

開発に戻るときは `npm run build` で開発用リンクを作り直します (インストール済みのフォルダは先に削除)。

## 必要なもの (Windows 10 / 11)

- After Effects 2025 (25.0 以降)
- Node.js **20 LTS 以上** (22 LTS 推奨。24 でもビルド確認済み)  
  `node -v` で確認。入っていなければ https://nodejs.org/ から LTS をインストール
- Git (任意)

## 1. PlayerDebugMode を有効にする (署名なし拡張を読み込むため)

開発中のパネルは署名されていないため、CSXS 12 のデバッグモードを有効にします。
PowerShell で次を実行してください (管理者権限は不要)。

```powershell
New-Item -Path "HKCU:\Software\Adobe\CSXS.12" -Force | Out-Null
Set-ItemProperty -Path "HKCU:\Software\Adobe\CSXS.12" -Name "PlayerDebugMode" -Value "1" -Type String
```

確認:

```powershell
Get-ItemProperty -Path "HKCU:\Software\Adobe\CSXS.12" -Name PlayerDebugMode
```

設定後、AE を再起動します。

## 2. インストールとビルド

```powershell
npm install
```

```powershell
npm run build
```

`npm run build` は `dist/cep` に拡張を作り、
`%APPDATA%\Adobe\CEP\extensions\com.sq.renderbatchmanager` へシンボリックリンクを張ります。
(リンク作成に失敗する場合は Windows の「開発者モード」をオンにするか、`dist\cep` フォルダを
上記の場所へコピーしてください)

AE を起動し、**ウィンドウ > エクステンション (レガシー) > Sq RenderBatchManager** を開きます。

## 3. 開発 (ホットリロード)

```powershell
npm run dev
```

Vite の開発サーバー (http://localhost:3000) が起動し、パネルはそこから読み込まれます。
パネル側 (src/js) の変更は即座に反映されます。ExtendScript (src/jsx) を変更した場合も
自動で再ビルドされ、パネルが再読み込みされます。

- パネルを右クリック > Reload で手動再読み込み
- 終わったら `npm run build` を実行して、開発サーバーなしで動く状態に戻しておく

## 4. リモートデバッグ

`dist/cep/.debug` によって、パネルは **ポート 8860** でデバッグ接続を待ちます。

1. AE でパネルを開いた状態で、Chrome で `http://localhost:8860` を開く
2. 表示された "Sq RenderBatchManager" をクリックすると DevTools が開く
3. Console でエラーを確認、Memory タブでヒープのスナップショットを取得できる

## コマンド

| コマンド | 内容 |
| --- | --- |
| `npm run dev` | 開発ビルド (AE にホットリロード) |
| `npm run build` | 本番ビルド (dist/cep) |
| `npm test` | ユニットテスト (Vitest, AE 不要) |
| `npm run typecheck` | パネル側と ExtendScript 側の型チェック |
| `npm run check` | 型チェック + テスト + ビルド |
| `npm run zxp` | 配布用 ZXP 作成 (dist/zxp, 自己署名) |
| `npm run install-zxp` | 作った ZXP をこの PC にインストール |

## フォルダ構成

```
src/js/main/      React 画面 (キュー / プリセット / 設定 / ログ)
src/js/core/      AE 非依存のロジック (テスト対象)
src/js/host/      HostAdapter と ExtendScript 版の実装
src/js/services/  AE の確認 (更新・レンダリング通知)、設定保存、フォルダ走査 (Node.js)
src/jsx/          ExtendScript (ES3 へトランスパイル)
```

## トラブルシューティング

- **メニューにパネルが出ない**: PlayerDebugMode が `CSXS.12` に文字列 `1` で入っているか、
  `%APPDATA%\Adobe\CEP\extensions\com.sq.renderbatchmanager\CSXS\manifest.xml` があるかを確認
- **パネルが真っ白**: `npm run dev` を止めたまま dev ビルドのパネルを開いている。`npm run build` を実行
- **ExtendScript の関数が見つからない**: パネルを Reload。それでも出る場合は `dist/cep/jsx/index.js` があるか確認

## フォント

UI の欧文は Mona Sans (SIL OFL 1.1, `src/js/main/assets/fonts/MonaSans-OFL.txt`) を使用。
和文は Windows 標準の Yu Gothic UI / Meiryo UI を使います。

## 使い方 (概要)

1. AE の「編集 > テンプレート > 出力モジュール」で、使うコーデックのテンプレートを作る (例: `RBM_ProRes422HQ`、`RBM_PNG_Seq`)
2. パネルの「プリセット」タブで、OM テンプレート・レンダリング設定・ファイル名テンプレートを選ぶ (1 つのプリセットに複数の出力モジュールを持てる)
3. プロジェクトパネルでコンポを選んで「＋ 選択コンポを追加」を押すと、レンダーキューに入れて出力先・ファイル名・コーデック・バージョンを設定する。AE 側で直接キューに入れたものも、パネルに戻ったとき (または更新ボタン ↻) に新しいアイテムとして見つけ、プルダウンのプリセットで設定する
4. 出力先に同名ファイルがあると確認が出る。「上書きしてレンダリング」「番号を上げる」「保留」から選ぶ
5. AE のレンダリングボタンで書き出す。成功すると、コンポのコメント欄の `[rbm v00]` が `[rbm v01 last=v00@日付]` に進む

- パネルは一定間隔で AE を確認しない。更新ボタン・パネルにマウスを乗せたとき・レンダリングが終わったとき (AE からの通知) だけ読む。レンダリング中は AE を呼ばない

- 設定タブの変更は 0.5 秒後に自動保存 (読み込み元へ)。「このプロジェクトだけに保存」で `.aep と同じフォルダの <基本名>.rbm.json` を作る
- 特定のコンポだけ別のプリセット・名前にするには、コメント欄に `[rbm v00 preset=preview name="{comp}_check_{version}"]` のように書く

## 画面だけをブラウザで確認する (AE なし)

```powershell
npm run dev
```

ブラウザで http://localhost:3000/main/index.html を開くと、サンプルのキューを持つモック (MockAdapter) で動く。

## 性能ログ

設定タブ >「動作」>「性能ログ」をオンにすると、AE を読むたび・適用ごとの AE 側の処理時間 (`$.hiresTimer`) と往復時間がログタブに出る。
開発者ツールのコンソールでは `rbmPoller.ticks` (AE を読んだ回数) と `rbmPoller.detailFetches` (詳細取得の回数) も確認できる。
