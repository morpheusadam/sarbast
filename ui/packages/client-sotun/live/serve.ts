/**
 * Playwright webServer command: `node ui/packages/client-sotun/live/serve.ts`.
 * Runs sarbast-server on SARBAST_E2E_PORT (default 8701) against `sarbast_test_<SARBAST_E2E_SUFFIX>`
 * (default `e2e`) until it is signalled.
 */
import { startServer } from "./server.ts";

const port = Number(process.env.SARBAST_E2E_PORT ?? 8701);
const suffix = process.env.SARBAST_E2E_SUFFIX ?? "e2e";

const server = await startServer({ suffix, port });
console.log(`sarbast-server ready on ${server.origin}`);

const shutdown = (): void => {
  void server.stop().finally(() => process.exit(0));
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
setInterval(() => {}, 1 << 30);
