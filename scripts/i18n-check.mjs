#!/usr/bin/env node
/**
 * Fails when the message catalogs drift (Frontend-Plan §9):
 * - every locale has exactly the keys of en.json (the source),
 * - keys use an allowed namespace (shell, kit, core, gold),
 * - en and fa have no empty values (ckb may be empty: falls back to English),
 * - a non-empty translation uses exactly the placeholders of the English text,
 * - the compiled Paraglide output has a function for every key.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dir = join(root, "ui/packages/i18n/messages");
const compiled = join(root, "ui/packages/i18n/src/paraglide/messages");
const LOCALES = ["en", "fa", "ckb", "ar", "tr", "fr"];
const MUST_BE_COMPLETE = new Set(["en", "fa", "ar", "tr", "fr"]);
const NAMESPACES = /^(shell|kit|core|gold)\.[a-z0-9_]+(\.[a-z0-9_]+)*$/;

const load = (l) => {
  const data = JSON.parse(readFileSync(join(dir, `${l}.json`), "utf8"));
  delete data.$schema;
  return data;
};
const placeholders = (text) => [...text.matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map((m) => m[1]).sort();

const errors = [];
const catalogs = Object.fromEntries(LOCALES.map((l) => [l, load(l)]));
const source = catalogs.en;
const keys = Object.keys(source);

for (const key of keys) {
  if (!NAMESPACES.test(key)) errors.push(`en: key "${key}" is outside the shell/kit/core/gold namespaces`);
}
// every wire error code of the posting engine has a user message (error resolver chain, FAM-9)
const errorsRs = join(root, "server/crates/sarbast-posting/src/errors.rs");
if (existsSync(errorsRs)) {
  const wire = [...readFileSync(errorsRs, "utf8").matchAll(/=>\s*"([a-z_]+)"/g)].map((m) => m[1]);
  for (const code of [...wire, "money.rate_missing", "money.rate_stale", "ledger.period_locked"]) {
    if (!(`core.error.${code}` in source)) errors.push(`en: no message for error code "core.error.${code}"`);
  }
}
for (const locale of LOCALES) {
  const cat = catalogs[locale];
  for (const key of keys) {
    if (!(key in cat)) {
      errors.push(`${locale}: missing key "${key}"`);
      continue;
    }
    const value = cat[key];
    if (typeof value !== "string") {
      errors.push(`${locale}: "${key}" is not a string`);
      continue;
    }
    if (value === "") {
      if (MUST_BE_COMPLETE.has(locale)) errors.push(`${locale}: "${key}" is empty`);
      continue;
    }
    const want = placeholders(source[key]).join(",");
    const got = placeholders(value).join(",");
    if (want !== got) errors.push(`${locale}: "${key}" placeholders {${got}} differ from en {${want}}`);
  }
  for (const key of Object.keys(cat)) {
    if (!(key in source)) errors.push(`${locale}: extra key "${key}" not in en.json`);
  }
}
for (const key of keys) {
  if (!existsSync(join(compiled, `${key.replaceAll(".", "_")}.js`))) {
    errors.push(`compiled: no Paraglide function for "${key}" (run pnpm i18n:compile)`);
  }
}

const ckbFilled = Object.values(catalogs.ckb).filter((v) => v !== "").length;
if (errors.length) {
  console.error(`i18n:check failed with ${errors.length} problem(s):`);
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}
console.log(
  `i18n:check ok: ${keys.length} keys x ${LOCALES.length} locales; en, fa, ar, tr and fr complete; ckb ${ckbFilled}/${keys.length} filled (rest falls back to en).`,
);
