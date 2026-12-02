#!/usr/bin/env node
/**
 * The project's former name must appear nowhere. Scans every tracked and
 * untracked (not ignored) file for the Latin pattern and its Persian spelling.
 * The Persian word is built from code points so this file never contains it.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const latin = new RegExp(["h", "o", "s", "h", ".?", "y", "a", "r"].join(""), "i");
const persian = String.fromCodePoint(0x0647, 0x0648, 0x0634, 0x06cc, 0x0627, 0x0631);

const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "-z"], {
  cwd: root,
  encoding: "utf8",
})
  .split("\0")
  .filter(Boolean)
  .filter((f) => !/(^|\/)(node_modules|target)\//.test(f));

const offenders = [];
for (const f of files) {
  if (latin.test(f) || f.includes(persian)) offenders.push(`${f} (path)`);
  let text;
  try {
    text = readFileSync(join(root, f), "utf8");
  } catch {
    continue;
  }
  const lines = text.split("\n");
  lines.forEach((line, i) => {
    if (latin.test(line) || line.includes(persian)) offenders.push(`${f}:${i + 1}`);
  });
}
if (offenders.length) {
  console.error(`check:names: former project name found in ${offenders.length} place(s):`);
  for (const o of offenders) console.error(`  - ${o}`);
  process.exit(1);
}
console.log(`check:names ok: 0 hits in ${files.length} files.`);
