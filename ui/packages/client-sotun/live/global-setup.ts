/**
 * vitest globalSetup for `*.live.test.ts`: build and start `sarbast-server serve` on a free port
 * against `sarbast_test_live_<suffix>` (env SARBAST_LIVE_SUFFIX, default `glue`), then sign up a
 * user and create a workspace. Tests get the origin and the credentials through `inject()`.
 */
import type { TestProject } from "vitest/node";
import { SotunTransport } from "../src/transport";
import { cookieFetch } from "./jar.ts";
import { freshAccount, startServer } from "./server.ts";

export interface LiveContext {
  origin: string;
  email: string;
  password: string;
  slug: string;
}

declare module "vitest" {
  export interface ProvidedContext {
    sotunLive: LiveContext;
  }
}

export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const suffix = `live_${process.env.SARBAST_LIVE_SUFFIX ?? "glue"}`;
  const server = await startServer({ suffix });
  try {
    const acct = freshAccount("live");
    const t = new SotunTransport({ base: `${server.origin}/api`, fetch: cookieFetch(server.origin) });
    const signup = await t.session.signup(acct.email, acct.password, acct.name);
    if (!signup.ok) throw new Error(`live signup failed: ${signup.error.code} ${JSON.stringify(signup.error.params)}`);
    const ws = await t.session.createWorkspace(acct.slug, acct.workspace);
    if (!ws.ok) throw new Error(`live workspace failed: ${ws.error.code} ${JSON.stringify(ws.error.params)}`);
    project.provide("sotunLive", {
      origin: server.origin,
      email: acct.email,
      password: acct.password,
      slug: acct.slug,
    });
  } catch (e) {
    await server.stop();
    throw e;
  }
  return () => server.stop();
}
