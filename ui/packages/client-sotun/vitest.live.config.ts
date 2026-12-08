import { defineConfig } from "vitest/config";

/** Live tests: a real sarbast-server and database (see live/global-setup.ts). Not part of `pnpm test`. */
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.live.test.ts"],
    globalSetup: ["./live/global-setup.ts"],
    testTimeout: 30_000,
    hookTimeout: 600_000,
    fileParallelism: false,
  },
});
