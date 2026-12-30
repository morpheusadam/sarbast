// Waits until the app window shows the page of the local server, then asks the native bridge for
// the watcher status, lets a phone in through the encrypted door and saves a picture. Needs the webview's debugging port (windows-smoke.ps1).
import { writeFileSync } from "node:fs";
import { request } from "node:https";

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

const native = (command, args = {}) =>
  run(
    `window.__SARBAST_DESKTOP__.invoke(${JSON.stringify(command)}, ${JSON.stringify(args)}).then((r) => JSON.stringify(r))`,
  ).then(JSON.parse);
const visit = (url, headers = {}) =>
  new Promise((ok, no) => {
    const req = request(url, { rejectUnauthorized: false, headers }, (res) => {
      let body = "";
      res.on("data", (d) => (body += d));
      res.on("end", () => ok({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on("error", no).end();
  });
const must = (yes, what) => {
  if (!yes) throw new Error(`phones: ${what}`);
};
must(!(await native("phones_status")).on, "open before anybody asked");
const door = await native("phones_set", { on: true });
const address = door.addresses[0] ?? "127.0.0.1";
const base = `https://${address}:${door.port}`;
must((await visit(base)).status === 403, "a stranger got in");
const { url } = await native("phones_link", { address });
const paired = await visit(url);
must(paired.status === 303, `the code did not work: ${paired.status}`);
const cookie = paired.headers["set-cookie"][0].split(";")[0];
const seen = await visit(base, { cookie });
must(seen.status === 200 && seen.body.includes('id="root"'), `no app behind the door: ${seen.status}`);
const { phones } = await native("phones_status");
await native("phones_forget", { id: phones[0].id });
must((await visit(base, { cookie })).status === 403, "a removed phone got in");
await native("phones_set", { on: false });
must(
  await visit(base).then(
    () => false,
    () => true,
  ),
  "still open after switching off",
);
await sleep(1500);
const shot = await call("Page.captureScreenshot");
writeFileSync(`${process.argv[2]}/${Date.now()}.png`, Buffer.from(shot.data, "base64"));
console.log(
  `open at ${page.url}; ${text.length} characters on the page; watcher ${status}; phones at ${base} let in, removed and shut out`,
);
ws.close();
