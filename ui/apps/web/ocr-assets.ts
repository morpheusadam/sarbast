import type { ServerResponse } from "node:http";
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import type { PluginOption } from "vite";

/**
 * Serves the slip-OCR engine from this app's own origin at fixed paths, so reading a slip never touches a CDN:
 *   ocr/worker.min.js, ocr/tesseract-core-*-lstm.wasm.js, ocr/lang/{fas,eng}.traineddata.gz
 * Files come from the core-ui dependencies (tesseract.js, tesseract.js-core, @tesseract.js-data/*). Nothing loads
 * until the first slip is read.
 */
const nm = (pkg: string) => realpathSync(join(import.meta.dirname, "../../packages/core-ui/node_modules", pkg));

function assets(): Map<string, string> {
  const out = new Map<string, string>();
  out.set("ocr/worker.min.js", join(nm("tesseract.js"), "dist/worker.min.js"));
  const core = nm("tesseract.js-core");
  for (const f of readdirSync(core)) {
    if (/^tesseract-core.*lstm\.wasm\.js$/.test(f)) out.set(`ocr/${f}`, join(core, f));
  }
  for (const lang of ["fas", "eng"]) {
    const dir = join(nm(`@tesseract.js-data/${lang}`), "4.0.0_best_int");
    out.set(`ocr/lang/${lang}.traineddata.gz`, join(dir, `${lang}.traineddata.gz`));
  }
  return out;
}

export function ocrAssets(): PluginOption {
  let files: Map<string, string> | null = null;
  const all = () => (files ??= assets());
  const serve = (base: string) => (req: { url?: string }, res: ServerResponse, next: () => void) => {
    const url = (req.url ?? "").split("?")[0] ?? "";
    const rel = url.startsWith(base) ? url.slice(base.length) : "";
    const file = rel.startsWith("ocr/") ? all().get(rel) : undefined;
    if (!file || !existsSync(file)) return next();
    res.setHeader("Content-Type", rel.endsWith(".gz") ? "application/gzip" : "text/javascript");
    res.end(readFileSync(file));
  };
  return {
    name: "sarbast:ocr-assets",
    configureServer(server) {
      server.middlewares.use(serve(server.config.base));
    },
    configurePreviewServer(server) {
      server.middlewares.use(serve(server.config.base));
    },
    generateBundle() {
      for (const [name, file] of all()) {
        this.emitFile({ type: "asset", fileName: name, source: readFileSync(file) });
      }
    },
  };
}
