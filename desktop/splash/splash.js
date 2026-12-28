// The first page of the desktop app: waits for the local server, or says why it did not start.
import { messages } from "./messages.js";

const locale = Object.keys(messages).find((l) => navigator.language.toLowerCase().startsWith(l)) ?? "en";
const text = messages[locale];
document.documentElement.lang = locale;
document.documentElement.dir = ["fa", "ckb", "ar"].includes(locale) ? "rtl" : "ltr";
const line = document.getElementById("text");
line.textContent = text.starting;

const timer = setInterval(async () => {
  const failure = await window.__TAURI__.core.invoke("local_failure");
  if (!failure) return;
  clearInterval(timer);
  line.textContent = text[failure.code] ?? text.other;
  const detail = document.getElementById("detail");
  detail.textContent = failure.detail;
  detail.hidden = false;
}, 500);
