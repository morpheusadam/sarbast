// node cmp.mjs <baseUrl> <nowUrl> <outDir> : every gold screen, before and now, text and pixels
import { createRequire } from "node:module"; import fs from "node:fs";
const { chromium } = createRequire(process.cwd() + "/ui/apps/web/package.json")("@playwright/test");
const [, , A, B, OUT] = process.argv; fs.mkdirSync(OUT, { recursive: true });
const now = new Date("2026-12-29T09:00:00Z");
const extra = ["/dashboard", "/sales/new", "/purchases/new", "/contacts/new", "/items/new", "/money/new", "/settings/market", "/settings/print"];
const b = await chromium.launch();
async function open(base, w, theme = "light") {
  const c = await b.newContext({ viewport: { width: w, height: w < 500 ? 844 : 900 }, isMobile: w < 500, hasTouch: w < 500, reducedMotion: "reduce", timezoneId: "Asia/Baghdad" });
  await c.route((u) => !u.href.startsWith(base), (r) => r.abort());
  const p = await c.newPage(); await p.clock.setFixedTime(now);
  await p.addInitScript((t) => { let s = 7; Math.random = () => (s = (s * 16807) % 2147483647) / 2147483647; if (!sessionStorage.getItem("i")) { localStorage.clear(); localStorage.setItem("sarbast.locale", "fa"); localStorage.setItem("sarbast.mock.edition", "gold"); localStorage.setItem("sarbast.prefs", JSON.stringify({ state: { theme: t }, version: 0 })); sessionStorage.setItem("i", "1"); } }, theme);
  return p;
}
async function see(p, url) {
  await p.goto(url); await p.waitForLoadState("networkidle").catch(() => {}); await p.evaluate(() => document.fonts.ready);
  await p.waitForFunction(() => !document.querySelector('[data-slot="skeleton"]'), null, { timeout: 8000 }).catch(() => {}); await p.waitForTimeout(500);
  return { text: await p.evaluate(() => document.body.innerText), png: await p.screenshot({ animations: "disabled" }) };
}
const links = (p) => p.evaluate(() => [...document.querySelectorAll("a[href^='/']")].map((a) => a.getAttribute("href").split("#")[0]));
const lab = await (await b.newContext()).newPage();
const diff = (x, y) => lab.evaluate(async ([x, y]) => { const im = async (s) => { const i = new Image(); i.src = "data:image/png;base64," + s; await i.decode(); const c = new OffscreenCanvas(i.width, i.height), g = c.getContext("2d"); g.drawImage(i, 0, 0); return g.getImageData(0, 0, i.width, i.height).data; }; const a = await im(x), b = await im(y); let n = 0; for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 40) n++; return n; }, [x.toString("base64"), y.toString("base64")]);
// routes: crawl two levels from home on the old build
const pa = await open(A, 1360), pb = await open(B, 1360); const seen = new Set(["/", ...extra]); 
for (const r of [...seen]) { await see(pa, A + r); for (const l of await links(pa)) if (seen.size < 160) seen.add(l); }
await see(pb, B + "/"); const nowLinks = new Set(await links(pb)); await see(pa, A + "/"); const oldLinks = new Set(await links(pa));
console.log("home links only before:", [...oldLinks].filter((l) => !nowLinks.has(l)).join(" ") || "-", "| only now:", [...nowLinks].filter((l) => !oldLinks.has(l)).join(" ") || "-");
let same = 0; const bad = [];
for (const w of [1360, 390]) { const qa = w === 1360 ? pa : await open(A, w), qb = w === 1360 ? pb : await open(B, w);
  for (const r of seen) { let x, y; try { [x, y] = await Promise.all([see(qa, A + r), see(qb, B + r)]); } catch (e) { bad.push(`${w} ${r} ERROR ${e.message.slice(0, 80)}`); continue; }
    const n = await diff(x.png, y.png); if (n < 30 && x.text === y.text) { same++; continue; }
    const f = `${OUT}/${w}${r.replace(/[^a-z0-9]+/gi, "-")}`; fs.writeFileSync(f + ".old.png", x.png); fs.writeFileSync(f + ".now.png", y.png);
    const ta = x.text.split("\n"), tb = y.text.split("\n"), sa = new Set(ta), sb = new Set(tb);
    bad.push(`${w} ${r} px=${n} -[${ta.filter((t) => !sb.has(t)).slice(0, 4).join(" ¦ ").slice(0, 120)}] +[${tb.filter((t) => !sa.has(t)).slice(0, 4).join(" ¦ ").slice(0, 120)}]`); } }
fs.writeFileSync(OUT + "/report.txt", `${seen.size} routes, ${same} views the same, ${bad.length} differ\n` + bad.join("\n")); console.log(`${seen.size} routes, ${same} same, ${bad.length} differ`); await b.close();
