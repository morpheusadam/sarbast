#!/usr/bin/env node
/**
 * The mock backend must never ship (Frontend-Plan §8). Fails if its marker is
 * found in the web or tauri build output, and checks that the mock build does
 * contain it (so the grep itself is proven to work).
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const app = join(root, "ui/apps/web");
const MARKER = "sarbast-mock-backend-v0";

function filesUnder(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...filesUnder(p));
    else if (/\.(js|mjs|html|css)$/.test(name)) out.push(p);
  }
  return out;
}

function hits(dir) {
  return filesUnder(dir).filter((f) => readFileSync(f, "utf8").includes(MARKER));
}

let failed = false;
for (const [name, mustContain] of [
  ["dist-mock", true],
  ["dist-web", false],
  ["dist", false],
  ["dist-sotun", false],
]) {
  const dir = join(app, name);
  if (!existsSync(dir)) {
    console.error(`check:bundle: ${name} is missing; run pnpm build first`);
    failed = true;
    continue;
  }
  const found = hits(dir);
  if (mustContain && found.length === 0) {
    console.error(`check:bundle: marker not found in ${name}; the check would not catch a leak`);
    failed = true;
  } else if (!mustContain && found.length > 0) {
    console.error(`check:bundle: mock backend leaked into ${name}: ${found.join(", ")}`);
    failed = true;
  } else {
    console.log(
      `check:bundle: ${name} ${mustContain ? "contains" : "is free of"} the mock backend (${found.length} file(s) with marker)`,
    );
  }
}
process.exit(failed ? 1 : 0);
