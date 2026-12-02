#!/usr/bin/env node
/**
 * Bans CSS features outside the browser floor (UX-15): light-dark(), subgrid,
 * anchor positioning. Scans owned CSS and component sources.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const BANNED = [
  [/light-dark\(/, "light-dark()"],
  [/\bsubgrid\b/, "subgrid"],
  [/anchor-name|position-anchor|anchor\(/, "anchor positioning"],
];
const SKIP = new Set(["node_modules", "dist", "paraglide", "storybook-static", "test-results"]);

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name) || name.startsWith("dist-")) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(css|tsx?)$/.test(name)) out.push(p);
  }
  return out;
}

const problems = [];
for (const file of walk(join(root, "ui"))) {
  const lines = readFileSync(file, "utf8").split("\n");
  lines.forEach((line, i) => {
    if (/^\s*(\/\/|\*|\/\*)/.test(line)) return; // comments may name the banned features
    for (const [re, name] of BANNED) {
      if (re.test(line)) problems.push(`${relative(root, file)}:${i + 1} uses ${name}`);
    }
  });
}
if (problems.length) {
  console.error("check:css failed:");
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log("check:css ok: no light-dark(), subgrid or anchor positioning.");
