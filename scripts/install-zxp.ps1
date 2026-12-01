# Sq RenderBatchManager を ZXP からインストールする (Windows / 現在のユーザー)
# 使い方: powershell -ExecutionPolicy Bypass -File scripts\install-zxp.ps1 [-Zxp <path>]
# ZXP は署名済みなので PlayerDebugMode は不要。中身を %APPDATA%\Adobe\CEP\extensions に展開する。
param(
  [string]$Zxp = (Join-Path $PSScriptRoot "..\dist\zxp\com.rbm.renderbatchmanager.zxp")
)
$ErrorActionPreference = "Stop"
$id = "com.rbm.renderbatchmanager"

if (-not (Test-Path $Zxp)) { throw "ZXP が見つかりません: $Zxp  (先に npm run zxp を実行してください)" }
if (Get-Process -Name "AfterFX" -ErrorAction SilentlyContinue) {
  Write-Warning "After Effects が起動中です。インストール後に AE を再起動してください。"
}

$root = Join-Path $env:APPDATA "Adobe\CEP\extensions"
$dest = Join-Path $root $id
New-Item -ItemType Directory -Force $root | Out-Null

if (Test-Path $dest) {
  $item = Get-Item $dest -Force
  if ($item.LinkType) {
    # 開発用 (npm run build / dev) のシンボリックリンク。リンクだけ外し、リンク先 (dist\cep) は消さない
    Write-Host "開発用リンクを外します: $dest -> $($item.Target)"
    $item.Delete()
  } else {
    Write-Host "以前のバージョンを削除します: $dest"
    Remove-Item -Recurse -Force $dest -Confirm:$false
  }
}

# Expand-Archive は拡張子 .zip しか受け付けないので一時コピーして展開する
$tmp = Join-Path $env:TEMP "$id-install.zip"
Copy-Item $Zxp $tmp -Force
try { Expand-Archive -Path $tmp -DestinationPath $dest -Force } finally { Remove-Item $tmp -Force -ErrorAction SilentlyContinue }

$manifest = Join-Path $dest "CSXS\manifest.xml"
if (-not (Test-Path $manifest)) { throw "展開に失敗しました: $manifest がありません" }
$ver = ([xml](Get-Content $manifest -Raw -Encoding UTF8)).ExtensionManifest.ExtensionBundleVersion
Write-Host "インストールしました: $dest (v$ver)"
Write-Host "AE を再起動し、ウィンドウ > エクステンション (レガシー) > Sq RenderBatchManager を開いてください。"
