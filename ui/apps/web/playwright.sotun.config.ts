import { defineConfig, devices } from "@playwright/test";

const WEB_PORT = Number(process.env.SARBAST_E2E_WEB_PORT ?? 5174);
const API_PORT = Number(process.env.SARBAST_E2E_PORT ?? 8701);
const API = `http://127.0.0.1:${API_PORT}`;
const WEB = `http://127.0.0.1:${WEB_PORT}`;

/**
 * E2E of the `sotun` mode: a real sarbast-server (own database `sarbast_test_e2e`, never dropped)
 * behind the vite dev proxy, driven in Chromium. Run with `pnpm e2e:sotun`; needs the Postgres of
 * `server/tools/test_db.sh` and a Rust toolchain, so it is not part of the mock `pnpm e2e`; CI runs it in `real.yml`.
 */
export default defineConfig({
  testDir: "./e2e/sotun",
  globalSetup: "./e2e/sotun/global-setup.ts",
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  // the first visit to a screen waits for the dev server to compile it
  timeout: 60_000,
  reporter: "list",
  use: { baseURL: WEB, trace: "retain-on-failure" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 } } }],
  webServer: [
    {
      command: "node ../../packages/client-sotun/live/serve.ts",
      url: `${API}/healthz`,
      reuseExistingServer: !process.env.CI,
      timeout: 600_000,
      env: { SARBAST_E2E_PORT: String(API_PORT) },
    },
    {
      command: `pnpm exec vite --mode sotun --host 127.0.0.1 --port ${WEB_PORT} --strictPort`,
      url: WEB,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      env: { SARBAST_API_ORIGIN: API },
    },
  ],
});
