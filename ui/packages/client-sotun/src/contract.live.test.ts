import { inject, it, expect } from "vitest";
import { cookieFetch } from "../live/jar.ts";
import { compareContract } from "../live/schema-contract.ts";

it("the server knows every field a screen may send", async () => {
  const { origin } = inject("sotunLive");
  const openapi = await (await cookieFetch(origin)(`${origin}/api/openapi.json`)).json();
  const report = await compareContract(openapi);
  expect(report.compared).toBeGreaterThan(200);
  expect(report.refused).toEqual([]);
}, 60_000);
