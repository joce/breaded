import { defineConfig } from "vite";
import { DevToolsVite } from "@effect/ui-devtools/node";

export default defineConfig({
  plugins: [DevToolsVite.plugin({ dispatch: process.env.BREADED_DISPATCH === "1" })],
  build: { outDir: "dist/web" },
  server: { host: "127.0.0.1", strictPort: true },
});
