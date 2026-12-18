import { createHash } from "node:crypto";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { Effect } from "effect";
import { build } from "vite";

const web = fileURLToPath(new URL("./web", import.meta.url));
const worker = fileURLToPath(new URL("./cache-worker.js", import.meta.url));

// Run after the site build so cache entries use Vite's final asset names.
await Effect.runPromise(Effect.gen(function* () {
  // Keep the bundled layout engine's notice available in the offline build.
  const license = yield* Effect.tryPromise(() => readFile(new URL(import.meta.resolve("elkjs/LICENSE.md")), "utf8"));
  yield* Effect.tryPromise(() => writeFile(join(web, "elkjs-license.txt"),
    "elkjs · Copyright TypeFox and others\nSource: https://github.com/kieler/elkjs\n\n" + license));
  const entries = yield* Effect.tryPromise(() => readdir(web, { recursive: true, withFileTypes: true }));
  const files = entries.filter(entry => entry.isFile())
    .map(entry => relative(web, join(entry.parentPath, entry.name)))
    .filter(file => file !== "sw.js").sort();
  const assets: Record<string, string> = {};
  for (const file of files) {
    const bytes = yield* Effect.tryPromise(() => readFile(join(web, file)));
    const path = "/" + file.split(sep).map(encodeURIComponent).join("/");
    assets[path] = "sha256-" + createHash("sha256").update(bytes).digest("base64");
  }
  const manifest = JSON.stringify(assets);
  const version = createHash("sha256").update(manifest).digest("hex");
  yield* Effect.tryPromise(() => build({
    configFile: false,
    publicDir: false,
    define: { __ASSETS__: manifest, __VERSION__: JSON.stringify(version) },
    build: {
      outDir: web, emptyOutDir: false,
      lib: { entry: worker, name: "BreadedWorker", formats: ["iife"], fileName: () => "sw.js" },
    },
  }));
}));
