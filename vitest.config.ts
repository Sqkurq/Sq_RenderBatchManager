import { defineConfig } from "vitest/config";

// vite.config.ts は CEP ビルド用 (ExtendScript の rollup も走る) なので、テストは専用設定を使う
export default defineConfig({
  test: {
    include: ["src/js/core/**/*.test.ts", "src/js/services/**/*.test.ts"],
    environment: "node",
  },
});
