import { defineConfig, devices } from "@playwright/test";

const PORT = Number(process.env.E2E_PORT ?? 4173);

/**
 * E2E against the production mock build (`vite preview`), in Chromium, Firefox
 * and WebKit. The web server step builds the mock app first.
 */
export default defineConfig({
  testDir: "./e2e",
  testIgnore: "**/sotun/**", // those run against a real backend: `pnpm e2e:sotun`
  fullyParallel: true,
  // the mock answers in ~150 ms; the margin is for shared, CPU-starved hosts
  timeout: 60_000,
  expect: { timeout: 15_000 },
  forbidOnly: !!process.env.CI,
  retries: 2, // shared CI box under load: a timing flake gets two more tries and is reported as flaky
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "retain-on-failure",
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 } } },
    { name: "firefox", use: { ...devices["Desktop Firefox"], viewport: { width: 1280, height: 800 } } },
    { name: "webkit", use: { ...devices["Desktop Safari"], viewport: { width: 1280, height: 800 } } },
  ],
  webServer: {
    command: `pnpm run build:mock && pnpm exec vite preview --mode mock --outDir dist-mock --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 420_000,
  },
});
