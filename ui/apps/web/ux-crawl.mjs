// Headless crawl of every route: console errors, overflow, untranslated text, nameless controls.
import { chromium } from "@playwright/test";
import { readFileSync, writeFileSync } from "node:fs";
const routes = readFileSync("/tmp/routes.txt", "utf8").split("\n").filter(Boolean);
const base = "http://localhost:5174";
const combos = [
  ["fa", 1440, 900],
  ["fa", 390, 844],
  ["en", 1440, 900],
  ["ckb", 1440, 900],
  ["ckb", 390, 844],
];
const out = [];
const browser = await chromium.launch();
for (const [loc, w, h] of combos) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h } });
  await ctx.addInitScript((l) => {
    try {
      if (!sessionStorage.getItem("i")) {
        localStorage.clear();
        localStorage.setItem("sarbast.locale", l);
        sessionStorage.setItem("i", "1");
      }
    } catch {
      /* storage blocked: ignore */
    }
  }, loc);
  const page = await ctx.newPage();
  let errs = [];
  page.on("console", (m) => {
    if (m.type() === "error") errs.push("console: " + m.text().slice(0, 140));
  });
  page.on("pageerror", (e) => errs.push("pageerror: " + String(e).slice(0, 140)));
  for (const r of routes) {
    errs = [];
    try {
      await page.goto(base + r, { waitUntil: "networkidle", timeout: 20000 });
      await page.waitForTimeout(400);
    } catch (e) {
      out.push({ loc, w, r, issue: "load failed " + String(e).slice(0, 80) });
      continue;
    }
    const res = await page.evaluate((loc) => {
      const issues = [];
      const de = document.documentElement;
      if (de.scrollWidth > de.clientWidth + 2) issues.push(`h-overflow ${de.scrollWidth}>${de.clientWidth}`);
      const txt = document.body.innerText || "";
      if (txt.trim().length < 40) issues.push("near-empty page");
      const keys = txt.match(/\b(?:gold|core|shell|ui)\.[a-z0-9_]+(?:\.[a-z0-9_]+)+\b/g);
      if (keys) issues.push("raw keys: " + [...new Set(keys)].slice(0, 4).join(","));
      if (loc !== "en") {
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        const lat = new Set();
        let n;
        while ((n = walker.nextNode())) {
          const p = n.parentElement;
          if (!p || ["SCRIPT", "STYLE", "CODE"].includes(p.tagName) || p.closest("[dir=ltr],[data-ltr]")) continue;
          const m = n.textContent.match(/\b[A-Za-z]{4,}(?: [A-Za-z]{2,})*/g);
          if (m) m.forEach((x) => lat.add(x));
        }
        if (lat.size) issues.push("latin text: " + [...lat].slice(0, 6).join(" | "));
      }
      const nameless = [...document.querySelectorAll("button,a[href],input,select")].filter((el) => {
        const s = getComputedStyle(el);
        if (s.visibility === "hidden" || s.display === "none") return false;
        return !(
          el.getAttribute("aria-label") ||
          el.getAttribute("aria-labelledby") ||
          el.textContent.trim() ||
          el.getAttribute("title") ||
          el.labels?.length ||
          el.getAttribute("placeholder")
        );
      });
      if (nameless.length) issues.push(`nameless controls: ${nameless.length}`);
      const small = [...document.querySelectorAll("button,a[href]")].filter((el) => {
        const b = el.getBoundingClientRect();
        return b.width > 0 && (b.width < 24 || b.height < 24) && el.textContent.trim() === "";
      });
      if (small.length && innerWidth < 500) issues.push(`tiny tap targets: ${small.length}`);
      return issues;
    }, loc);
    for (const i of [...res, ...errs]) out.push({ loc, w, r, issue: i });
  }
  await ctx.close();
}
await browser.close();
writeFileSync("/tmp/ux-crawl.json", JSON.stringify(out, null, 1));
console.log("issues:", out.length);
