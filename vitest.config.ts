import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "jsdom",
    include: ["ui/**/src/**/*.test.{ts,tsx}"],
    exclude: ["**/node_modules/**", "**/dist*/**", "**/*.live.test.ts"],
    restoreMocks: true,
    setupFiles: ["./vitest.setup.ts"],
  },
});
