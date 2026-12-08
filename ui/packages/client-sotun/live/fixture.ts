/** A logged-in transport against the live server, for `src/**\/*.live.test.ts`. */
import { inject } from "vitest";
import { SotunTransport } from "../src/transport";
import { cookieFetch } from "./jar.ts";

export async function loggedInTransport(): Promise<SotunTransport> {
  const live = inject("sotunLive");
  const t = new SotunTransport({ base: `${live.origin}/api`, fetch: cookieFetch(live.origin) });
  const login = await t.session.login(live.email, live.password);
  if (!login.ok) throw new Error(`live login failed: ${login.error.code}`);
  const list = await t.session.workspaces();
  if (!list.ok) throw new Error(`live workspaces failed: ${list.error.code}`);
  const entry = list.value.find((w) => w.workspace.slug === live.slug);
  if (!entry) throw new Error("live workspace missing");
  t.session.select(entry.workspace);
  return t;
}
