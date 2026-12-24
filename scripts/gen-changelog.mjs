#!/usr/bin/env node
/**
 * Builds the in-app "what changed" feed (D22) from docs/STATUS.md.
 * Each `## ` section becomes one entry: title, first paragraph, and its bullet list.
 *   node scripts/gen-changelog.mjs          writes ui/packages/shell/src/changelog.generated.json
 *   node scripts/gen-changelog.mjs --check  fails when the committed file is out of date
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const source = join(root, "docs/STATUS.md");
const target = join(root, "ui/packages/shell/src/changelog.generated.json");

const plain = (s) =>
  s
    .replace(/`([^`]*)`/g, "$1")
    .replace(/\*\*([^*]*)\*\*/g, "$1")
    .trim();
const slug = (s) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

function parseStatus(markdown) {
  const entries = [];
  for (const block of markdown.split(/^## /m).slice(1)) {
    const [head, ...rest] = block.split("\n");
    const title = plain(head);
    let summary = "";
    const items = [];
    let para = [];
    const flush = () => {
      if (!summary && para.length) summary = plain(para.join(" "));
      para = [];
    };
    for (const raw of rest) {
      const line = raw.trim();
      if (line.startsWith("|")) {
        flush();
        continue;
      }
      if (!line) flush();
      else if (/^\s+\S/.test(raw) && items.length && !para.length) items[items.length - 1] += ` ${plain(line)}`;
      else if (line.startsWith("- ")) {
        flush();
        items.push(plain(line.slice(2)));
      } else if (!line.endsWith(":")) para.push(line);
      else flush();
    }
    flush();
    entries.push({ id: slug(title), title, summary, items: items.slice(0, 8) });
  }
  return entries;
}

const output = `${JSON.stringify(parseStatus(readFileSync(source, "utf8")), null, 2)}\n`;
if (process.argv.includes("--check")) {
  let current = "";
  try {
    current = readFileSync(target, "utf8");
  } catch {
    /* missing */
  }
  if (current !== output) {
    console.error("changelog.generated.json is out of date: run `node scripts/gen-changelog.mjs`");
    process.exit(1);
  }
  console.log("changelog: in sync");
} else {
  writeFileSync(target, output);
  console.log(`changelog: ${JSON.parse(output).length} entries`);
}
