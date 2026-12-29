// node shot.mjs name path [theme] [w] [js-or-actions...]  actions: click:<testid|text=..>, fill:<label>=<v>, wait:ms, eval:<js>
import { chromium } from "@playwright/test";
import fs from "node:fs";
const jobs = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const b = await chromium.launch();
for (const j of jobs) {
  const ctx = await b.newContext({ viewport: { width: j.w ?? 1360, height: j.h ?? (j.w && j.w < 500 ? 844 : 800) }, isMobile: !!(j.w && j.w < 500), hasTouch: !!(j.w && j.w < 500) });
  const p = await ctx.newPage();
  const errs = [];
  p.on("pageerror", (e) => errs.push(e.message)); p.on("console", (m) => m.type() === "error" && errs.push(m.text().slice(0, 200)));
  await p.addInitScript(({ l, t, e }) => { if (!sessionStorage.getItem("i")) { localStorage.clear(); localStorage.setItem("sarbast.locale", l); localStorage.setItem("sarbast.mock.edition", e); localStorage.setItem("sarbast.prefs", JSON.stringify({ state: { theme: t }, version: 0 })); sessionStorage.setItem("i", "1"); } }, { l: j.l ?? "fa", t: j.t ?? "light", e: j.e ?? "inventory" });
  try {
    await p.goto((process.env.BASE ?? "http://127.0.0.1:5325") + j.path); await p.waitForLoadState("networkidle"); await p.waitForTimeout(800);
    let n = 0;
    for (const a of j.do ?? []) {
      const [k, ...r] = a.split(":"); const v = r.join(":");
      if (k === "click") await (v.startsWith("text=") || v.startsWith("css=") ? p.locator(v).first() : p.getByTestId(v).first()).click({ timeout: 8000 });
      if (k === "fill") { const [q, x] = v.split("=>"); await p.locator(q).first().fill(x, { timeout: 8000 }); }
      if (k === "key") await p.keyboard.press(v);
      if (k === "type") await p.keyboard.type(v);
      if (k === "wait") await p.waitForTimeout(+v);
      if (k === "pic") {
        const [id, shape] = v.split("=>");
        const url = await p.evaluate((shape) => { const c = document.createElement("canvas"); c.width = 240; c.height = 200; const x = c.getContext("2d");
          if (shape === "logo") { x.fillStyle = "#0f766e"; x.beginPath(); x.roundRect(30, 10, 180, 180, 40); x.fill(); x.fillStyle = "#fff"; x.font = "bold 90px sans-serif"; x.textAlign = "center"; x.fillText("AB", 120, 132); }
          if (shape === "stamp") { x.strokeStyle = "rgba(30,64,175,.75)"; x.lineWidth = 8; x.beginPath(); x.arc(120, 100, 88, 0, 7); x.stroke(); x.fillStyle = x.strokeStyle; x.font = "bold 34px sans-serif"; x.textAlign = "center"; x.fillText("SAMPLE", 120, 112); }
          if (shape === "signature") { x.strokeStyle = "#111"; x.lineWidth = 5; x.beginPath(); x.moveTo(15, 140); x.bezierCurveTo(60, 20, 90, 200, 130, 90); x.bezierCurveTo(150, 60, 160, 160, 230, 80); x.stroke(); }
          return c.toDataURL("image/png"); }, shape);
        await p.getByTestId(id).locator("input[type=file]").setInputFiles({ name: "p.png", mimeType: "image/png", buffer: Buffer.from(url.split(",")[1], "base64") });
      }
      if (k === "scroll") await p.getByTestId(v).scrollIntoViewIfNeeded();
      if (k === "select") { const [q, x] = v.split("=>"); await p.locator(q).first().selectOption(x); }
      if (k === "file") await p.locator("input[type=file]").first().setInputFiles({ name: "a.sql", mimeType: "text/plain", buffer: Buffer.from("-- demo") });
      if (k === "shot") await p.screenshot({ path: `/tmp/si-shots-company/${j.n}-${++n}.png` });
      await p.waitForTimeout(250);
    }
  } catch (e) { errs.push("STEP " + e.message.slice(0, 300)); }
  await p.waitForTimeout(400);
  const over = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth).catch(() => "?");
  await p.screenshot({ path: `/tmp/si-shots-company/${j.n}.png`, fullPage: !!j.full });
  console.log(j.n, "overflow", over, errs.slice(0, 4).join(" || "));
  await ctx.close();
}
await b.close();
