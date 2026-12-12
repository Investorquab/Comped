import { defineConfig } from "vite";

export default defineConfig({
  resolve: { dedupe: ["@gnolang/gno-js-client", "@gnolang/tm2-js-client"] },
  build: { target: "es2022", sourcemap: false },
});
