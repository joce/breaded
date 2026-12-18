import { defineConfig } from "vite";
import { DevToolsVite } from "@effect/ui-devtools/node";

export default defineConfig({
  plugins: [DevToolsVite.plugin({ dispatch: process.env.BREADED_DISPATCH === "1" })],
  // Discover the worker and devtools dependencies before the first copy.
  // A late optimization triggers a page reload and interrupts the command.
  optimizeDeps: { include: ["elkjs/lib/elk.bundled.js", "@effect/ui-devtools"] },
  build: {
    outDir: "dist/web",
    // The workbench and its growing example library can change without
    // invalidating the cached Effect runtime.
    rolldownOptions: { output: { codeSplitting: { groups: [{ name: "effect", test: /node_modules/ }] } } },
  },
  server: { host: "127.0.0.1", strictPort: true },
});
