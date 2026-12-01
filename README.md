# AE Render Batch Manager (RBM)

After Effects 2025 (v25) / Windows 専用の CEP パネル拡張。レンダーキューに入れたコンポの
出力先・ファイル名・コーデック・バージョン番号を、プロジェクトのルールに従って自動で設定します。
仕様は [docs/DESIGN.md](docs/DESIGN.md)、実装中の判断は [docs/DECISIONS.md](docs/DECISIONS.md)。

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
`%APPDATA%\Adobe\CEP\extensions\com.rbm.renderbatchmanager` へシンボリックリンクを張ります。
(リンク作成に失敗する場合は Windows の「開発者モード」をオンにするか、`dist\cep` フォルダを
上記の場所へコピーしてください)

AE を起動し、**ウィンドウ > エクステンション (レガシー) > Render Batch Manager** を開きます。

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
2. 表示された "Render Batch Manager" をクリックすると DevTools が開く
3. Console でエラーを確認、Memory タブでヒープのスナップショットを取得できる

## コマンド

| コマンド | 内容 |
| --- | --- |
| `npm run dev` | 開発ビルド (AE にホットリロード) |
| `npm run build` | 本番ビルド (dist/cep) |
| `npm test` | ユニットテスト (Vitest, AE 不要) |
| `npm run typecheck` | パネル側と ExtendScript 側の型チェック |
| `npm run check` | 型チェック + テスト + ビルド |
| `npm run zxp` | 配布用 ZXP 作成 (P6) |

## フォルダ構成

```
src/js/main/      React 画面 (キュー / プリセット / 設定 / ログ)
src/js/core/      AE 非依存のロジック (テスト対象)
src/js/host/      HostAdapter と ExtendScript 版の実装
src/js/services/  ポーリング、設定保存、フォルダ走査 (Node.js)
src/jsx/          ExtendScript (ES3 へトランスパイル)
```

## トラブルシューティング

- **メニューにパネルが出ない**: PlayerDebugMode が `CSXS.12` に文字列 `1` で入っているか、
  `%APPDATA%\Adobe\CEP\extensions\com.rbm.renderbatchmanager\CSXS\manifest.xml` があるかを確認
- **パネルが真っ白**: `npm run dev` を止めたまま dev ビルドのパネルを開いている。`npm run build` を実行
- **ExtendScript の関数が見つからない**: パネルを Reload。それでも出る場合は `dist/cep/jsx/index.js` があるか確認

## フォント

UI の欧文は Mona Sans (SIL OFL 1.1, `src/js/main/assets/fonts/MonaSans-OFL.txt`) を使用。
和文は Windows 標準の Yu Gothic UI / Meiryo UI を使います。
