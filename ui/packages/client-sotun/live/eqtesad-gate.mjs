// Eqtesad regression gate: replays the exercise on a FRESH tenant of the live test backend, then prints pass/fail per family.
// Usage: node live/eqtesad-gate.mjs [--verbose]   env: SARBAST_ORIGIN (default http://127.0.0.1:8731), SARBAST_TEST_PASSWORD, EQ_SLUG (tenant prefix)
// Exit 0 only when every family is green. Families with no API surface are covered by e2e specs and listed as "e2e".
import { spawnSync } from "node:child_process";
import { readFileSync, mkdtempSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const verbose = process.argv.includes("--verbose");
const dir = mkdtempSync(join(tmpdir(), "eqgate-"));
const slug = process.env.EQ_SLUG ?? `eqfix-${Date.now().toString(36)}`;
const run = spawnSync(
  process.execPath,
  [new URL("./eqtesad-replay.ts", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")],
  {
    env: { ...process.env, EQ_LOGDIR: dir, EQ_SLUG: slug },
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  },
);
const out = join(dir, "eqtesad-assertions.json");
if (run.status !== 0 || !existsSync(out)) {
  console.log(
    `GATE ERROR: replay did not finish (exit ${run.status}). ${String(run.stderr).split("\n").slice(-3).join(" | ").slice(0, 300)}`,
  );
  process.exit(2);
}
const { checks } = JSON.parse(readFileSync(out, "utf8"));
const E2E_ONLY = {
  "FAM-10": "keyboard + focus",
  "FAM-12": "settings IA",
  "FAM-16": "workspace continuity",
  "FAM-0": "not code",
};
const fams = {};
for (const c of checks) (fams[c.fam] ??= []).push(c);
let red = 0;
for (const f of Array.from({ length: 17 }, (_, i) => `FAM-${i}`)
  .slice(1)
  .concat([])) {
  const cs = fams[f];
  if (!cs) {
    console.log(`${f.padEnd(7)} ${E2E_ONLY[f] ? "e2e   " : "NONE  "} ${E2E_ONLY[f] ?? "no assertions"}`);
    continue;
  }
  const ok = cs.filter((c) => c.pass).length;
  if (ok < cs.length) red++;
  console.log(`${f.padEnd(7)} ${ok === cs.length ? "PASS" : "FAIL"}  ${ok}/${cs.length}`);
  if (verbose || process.env.EQ_VERBOSE)
    for (const c of cs.filter((x) => !x.pass)) console.log(`          - ${c.name}: ${c.detail}`);
}
console.log(
  `GATE ${red === 0 ? "GREEN" : "RED"}: ${red} family(ies) failing, ${checks.filter((c) => !c.pass).length}/${checks.length} checks red, tenant ${slug}`,
);
process.exit(red === 0 ? 0 : 1);
