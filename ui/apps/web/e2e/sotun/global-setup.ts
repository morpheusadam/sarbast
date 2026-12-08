import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { request } from "@playwright/test";

export const STATE_DIR = join(dirname(fileURLToPath(import.meta.url)), ".state");
export const STORAGE_STATE = join(STATE_DIR, "storage.json");
export const ACCOUNT_FILE = join(STATE_DIR, "account.json");

/**
 * Runs once after both web servers are up: sign a fresh user up and create a company through the
 * vite proxy (so the cookie belongs to the page's own origin), then save the browser state for the specs.
 */
export default async function globalSetup(): Promise<void> {
  const baseURL = `http://127.0.0.1:${process.env.SARBAST_E2E_WEB_PORT ?? 5174}`;
  const tag = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const account = {
    email: `e2e-${tag}@example.test`,
    password: `Pw-${tag}-${Math.random().toString(36).slice(2, 10)}`,
    name: "E2E User",
    slug: `e2e-${tag}`,
    company: `E2E Company ${tag}`,
  };
  const api = await request.newContext({ baseURL, extraHTTPHeaders: { "x-sotun": "1" } });
  try {
    const signup = await api.post("/api/v1/auth/signup", {
      data: { email: account.email, password: account.password, display_name: account.name },
    });
    if (!signup.ok()) throw new Error(`e2e signup failed: ${signup.status()}`);
    const tenant = await api.post("/api/v1/tenants", { data: { slug: account.slug, name: account.company } });
    if (!tenant.ok()) throw new Error(`e2e workspace failed: ${tenant.status()}`);
    const state = await api.storageState();
    state.origins = [
      {
        origin: baseURL,
        localStorage: [
          { name: "sarbast.sotun.workspace", value: account.slug },
          { name: "sarbast.locale", value: "en" },
        ],
      },
    ];
    mkdirSync(STATE_DIR, { recursive: true });
    writeFileSync(STORAGE_STATE, JSON.stringify(state));
    writeFileSync(ACCOUNT_FILE, JSON.stringify(account));
  } finally {
    await api.dispose();
  }
}
