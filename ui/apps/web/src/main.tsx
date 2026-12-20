import "@sarbast/ui-kit/styles.css";
import { createVoskEngine, registerOfflineStt, setDecimalMark } from "@sarbast/client-core";
import { decimalMarkOf, getAppLocale, subscribeLocale } from "@sarbast/i18n";
import { App, applyInitialAttributes, detectPlatform } from "@sarbast/shell";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createTransport, historyKind, loadGate, modules } from "./composition";

// Typed numbers follow the interface language: Turkish writes the decimal mark as a comma.
const applyDecimalMark = () => setDecimalMark(decimalMarkOf(getAppLocale()));
applyDecimalMark();
subscribeLocale(applyDecimalMark);

// Offline voice: inert until the person installs the model in Settings (default off).
registerOfflineStt(createVoskEngine());

declare global {
  interface Window {
    __sarbastUnsupported?: boolean;
  }
}

async function start(): Promise<void> {
  if (window.__sarbastUnsupported) return; // feature-check.js already showed the message
  applyInitialAttributes(document.documentElement, detectPlatform(navigator.userAgent, import.meta.env.MODE));
  const transport = await createTransport();
  const Gate = await loadGate();
  if (import.meta.env.MODE === "web") {
    const { registerSW } = await import("virtual:pwa-register");
    registerSW({ immediate: true });
  }
  const root = document.getElementById("root");
  if (!root) return;
  const app = <App transport={transport} modules={modules} history={historyKind} />;
  createRoot(root).render(<StrictMode>{Gate ? <Gate transport={transport}>{app}</Gate> : app}</StrictMode>);
}

void start();
