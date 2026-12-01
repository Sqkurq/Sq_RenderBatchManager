import type { CEP_Config } from "vite-cep-plugin";
import { version } from "./package.json";

// Sq RenderBatchManager — CEP 12 / AE 2025 (v25) 以降 / Windows 専用 (DESIGN.md 2章・12章 #13)
const config: CEP_Config = {
  version,
  id: "com.rbm.renderbatchmanager",
  displayName: "Sq RenderBatchManager",
  symlink: "local",
  port: 3000,
  servePort: 5000,
  startingDebugPort: 8860,
  extensionManifestVersion: 6.0,
  requiredRuntimeVersion: 12.0,
  hosts: [{ name: "AEFT", version: "[25.0,99.9]" }],

  type: "Panel",
  iconDarkNormal: "./src/assets/light-icon.png",
  iconNormal: "./src/assets/dark-icon.png",
  iconDarkNormalRollOver: "./src/assets/light-icon.png",
  iconNormalRollOver: "./src/assets/dark-icon.png",
  parameters: ["--v=0", "--enable-nodejs", "--mixed-context"],
  width: 360,
  height: 560,

  panels: [
    {
      mainPath: "./main/index.html",
      name: "main",
      panelDisplayName: "Sq RenderBatchManager",
      autoVisible: true,
      width: 360,
      height: 560,
      minWidth: 320,
      minHeight: 240,
    },
  ],
  build: {
    jsxBin: "off",
    sourceMap: true,
  },
  zxp: {
    country: "JP",
    province: "Tokyo",
    org: "RBM",
    password: "password",
    tsa: ["http://timestamp.digicert.com/"],
    allowSkipTSA: false,
    sourceMap: false,
    jsxBin: "off",
  },
  installModules: [],
  copyAssets: ["./assets"],
  copyZipAssets: [],
};
export default config;
