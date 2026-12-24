import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "jsdom",
    include: ["ui/**/src/**/*.test.{ts,tsx}"],
    exclude: ["**/node_modules/**", "**/dist*/**", "**/*.live.test.ts"],
    restoreMocks: true,
    testTimeout: 20_000,
    setupFiles: ["./vitest.setup.ts"],
  },
});
