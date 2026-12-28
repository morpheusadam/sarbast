// Waits until the app window shows the page of the local server, then asks the native bridge for
// the watcher status and saves a picture. Needs the webview's debugging port (windows-smoke.ps1).
import { writeFileSync } from "node:fs";

const end = Date.now() + 120_000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let page;
while (!page) {
  const pages = await fetch("http://127.0.0.1:9333/json").then(
    (r) => r.json(),
    () => [],
  );
  page = pages.find((p) => p.type === "page" && p.url.startsWith("http://127.0.0.1:87"));
  if (page) break;
  if (Date.now() > end) throw new Error(`still at ${JSON.stringify(pages.map((p) => p.url))}`);
  await sleep(500);
}
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((ok, no) => ((ws.onopen = ok), (ws.onerror = no)));
let id = 0;
const call = (method, params = {}) =>
  new Promise((ok) => {
    const mine = ++id;
    const hear = (e) => {
      const m = JSON.parse(e.data);
      if (m.id !== mine) return;
      ws.removeEventListener("message", hear);
      ok(m.result);
    };
    ws.addEventListener("message", hear);
    ws.send(JSON.stringify({ id: mine, method, params }));
  });
const run = async (expression) => {
  const r = await call("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
  return r.result.value;
};
let text = "";
while (!text) {
  text = await run("document.querySelector('#root')?.innerText.trim() ?? ''");
  if (Date.now() > end) throw new Error("the page stayed empty");
  await sleep(500);
}
const status = await run("window.__SARBAST_DESKTOP__.invoke('excel_watch_status').then((s) => JSON.stringify(s))");
await sleep(1500);
const shot = await call("Page.captureScreenshot");
writeFileSync(`${process.argv[2]}/${Date.now()}.png`, Buffer.from(shot.data, "base64"));
console.log(`open at ${page.url}; ${text.length} characters on the page; watcher ${status}`);
ws.close();
