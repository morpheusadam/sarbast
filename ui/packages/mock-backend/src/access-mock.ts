/** The signed-in person in the demo: the lock screen, their profile, the staff and the keys. */
import { type ApiKey, type CoreCapabilityTable, STAFF_ROLES } from "@sarbast/client-core";
import { type Store, editionOf } from "./store";

/** The demo account's password (the lock screen of the shop edition asks it). */
const DEMO_PASSWORD = "demo1234";

export type AccessIds =
  | "core.session.me"
  | "core.session.unlock"
  | "core.session.logout"
  | "core.account.profile"
  | "core.member.remove"
  | "core.token.list"
  | "core.token.create"
  | "core.token.revoke";

type AccessHandlers = {
  [K in AccessIds]: (input: CoreCapabilityTable[K]["input"]) => CoreCapabilityTable[K]["output"];
};

/** A browser test picks who is signed in: `localStorage["sarbast.mock.role"] = "shop.seller"`. */
export function demoRoles(): string[] {
  const role = globalThis.localStorage?.getItem("sarbast.mock.role");
  return [role || "owner"];
}

/** Like the server: a seller or storekeeper is shown receipts only, never what was paid out. */
export function demoReceiptsOnly(): boolean {
  return demoRoles().some((r) => r.startsWith("shop."));
}

export function accessHandlers(
  store: Store,
  lock: "password" | "pin",
  fail: (code: string, path?: string) => never,
): AccessHandlers {
  const self = {
    display_name: editionOf(store) === "inventory" ? "سامان رحیمی" : "سامان",
    email: "saman@example.test",
  };
  const keys: ApiKey[] = [];
  let made = 0;
  // the shop demo's people each hold one of the plain jobs
  if (lock === "password") {
    const jobs = [STAFF_ROLES.seller, STAFF_ROLES.storekeeper, STAFF_ROLES.accountant];
    const staff = store.settings.users.filter((u) => u.role_id !== "owner");
    for (const [i, user] of staff.entries()) user.roles = [...(jobs[i % jobs.length] ?? STAFF_ROLES.seller)];
  }
  const member = (id: string) => store.settings.users.find((u) => u.id === id) ?? fail("not_found");
  return {
    "core.session.me": () => ({
      ...self,
      roles: demoRoles(),
      lock,
      can_edit_profile: true,
      can_read_only_key: true,
    }),
    "core.session.unlock": ({ secret }) => ({ ok: secret === (lock === "pin" ? store.pin : DEMO_PASSWORD) }),
    "core.session.logout": () => ({ ok: true }),
    "core.account.profile": ({ display_name, email, current_password }) => {
      if (current_password !== DEMO_PASSWORD) fail("forbidden", "current_password");
      Object.assign(self, { display_name, email });
      return { ok: true };
    },
    "core.member.remove": ({ user_id }) => {
      if (member(user_id).role_id === "owner") fail("forbidden");
      store.settings.users = store.settings.users.filter((u) => u.id !== user_id);
      return { ok: true };
    },
    "core.token.list": () => keys,
    "core.token.create": ({ name, expires_in_days, read_only }) => {
      made += 1;
      const now = new Date();
      const id = `key-${made}`;
      const token = `sot_demo_${made}_not_a_real_key`;
      keys.push({
        id,
        name,
        prefix: token.slice(0, 10),
        read_only,
        created_at: now.toISOString(),
        last_used_at: null,
        expires_at: new Date(now.getTime() + expires_in_days * 86_400_000).toISOString(),
      });
      return { id, token };
    },
    "core.token.revoke": ({ id }) => {
      keys.splice(
        keys.findIndex((k) => k.id === id),
        1,
      );
      return { ok: true };
    },
  };
}
