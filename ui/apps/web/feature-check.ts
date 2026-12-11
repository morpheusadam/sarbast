/**
 * Vite plugin that serves /feature-check.js: a tiny classic script that runs
 * before the app and shows a clear message on browsers or WebViews below the
 * floor (UXR-O5). Text comes from the message catalogs, so it stays in sync
 * and needs no inline script (CSP-safe).
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

const messagesDir = fileURLToPath(new URL("../../packages/i18n/messages/", import.meta.url));
const KEYS = ["shell.feature_check.title", "shell.feature_check.body"] as const;

function buildScript(): string {
  const text: Record<string, Record<string, string>> = {};
  for (const locale of ["en", "fa", "ckb", "ar", "tr", "fr"]) {
    const catalog = JSON.parse(readFileSync(`${messagesDir}${locale}.json`, "utf8")) as Record<string, string>;
    text[locale] = Object.fromEntries(KEYS.map((k) => [k, catalog[k] ?? ""]));
  }
  // ES5 on purpose: it must parse on the very browsers it rejects.
  return `(function () {
  var T = ${JSON.stringify(text)};
  var ok = false;
  try {
    ok = !!(window.CSS && CSS.supports &&
      CSS.supports("color", "oklch(0.5 0.1 200)") &&
      CSS.supports("color", "color-mix(in oklch, red, blue)") &&
      CSS.supports("width", "1dvh") &&
      typeof Array.prototype.at === "function" &&
      typeof structuredClone === "function");
  } catch (e) { ok = false; }
  if (/[?&]feature-check=fail(&|$)/.test(location.search)) ok = false;
  if (ok) return;
  window.__sarbastUnsupported = true;
  var loc = "fa";
  try { var s = localStorage.getItem("sarbast.locale"); if (s && T[s]) loc = s; } catch (e) {}
  function msg(k) { return T[loc][k] || T.en[k]; }
  function show() {
    var html = document.documentElement;
    html.lang = loc; html.dir = loc === "en" ? "ltr" : "rtl";
    var root = document.getElementById("root");
    if (root) root.parentNode.removeChild(root);
    var box = document.createElement("main");
    box.setAttribute("role", "alert");
    box.style.cssText = "max-width:36em;margin:15vh auto;padding:24px;font:16px/1.7 system-ui,Tahoma,sans-serif;color:#1d2a44;background:#fff;border:2px solid #1d2a44;border-radius:8px";
    var h = document.createElement("h1"); h.style.cssText = "font-size:22px;margin:0 0 12px";
    h.appendChild(document.createTextNode(msg("shell.feature_check.title")));
    var p = document.createElement("p"); p.style.margin = "0";
    p.appendChild(document.createTextNode(msg("shell.feature_check.body")));
    box.appendChild(h); box.appendChild(p); document.body.appendChild(box);
  }
  if (document.body) show(); else document.addEventListener("DOMContentLoaded", show);
})();
`;
}

export function featureCheck(): Plugin {
  return {
    name: "sarbast-feature-check",
    configureServer(server) {
      server.middlewares.use("/feature-check.js", (_req, res) => {
        res.setHeader("content-type", "text/javascript; charset=utf-8");
        res.end(buildScript());
      });
    },
    generateBundle() {
      this.emitFile({ type: "asset", fileName: "feature-check.js", source: buildScript() });
    },
  };
}
