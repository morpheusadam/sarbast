/**
 * vitest globalSetup for `*.live.test.ts`: build and start `sarbast-server serve` on a free port
 * against `sarbast_test_live_<suffix>` (env SARBAST_LIVE_SUFFIX, default `glue`), then sign up a
 * user, create a workspace and run the setup wizard (IQD, gold edition). Tests get the origin and the credentials through `inject()`.
 */
import type { TestProject } from "vitest/node";
import { SotunTransport } from "../src/transport";
import { company, profile } from "./company.ts";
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
    // the session made before the workspace does not carry its admin role yet
    const login = await t.session.login(acct.email, acct.password);
    if (!login.ok) throw new Error(`live login failed: ${login.error.code}`);
    const list = await t.session.workspaces();
    const entry = list.ok ? list.value.find((w) => w.workspace.slug === acct.slug) : undefined;
    if (!entry) throw new Error("live workspace missing");
    t.session.select(entry.workspace);
    const done = await t.call("core.setup.complete", { company, profile, gold: true } as never);
    if (!done.ok) throw new Error(`live setup failed: ${done.error.code} ${JSON.stringify(done.error.params)}`);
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
