import type { CoreCapabilityTable, PortalClaim, PortalLink, PortalRegistration } from "@sarbast/client-core";
import type { Store } from "./store";
import { today } from "./store";
import { iqd } from "./util";

type In<K extends keyof CoreCapabilityTable> = CoreCapabilityTable[K]["input"];
type Fail = (code: string, path?: string) => never;

/** The customer page in the demo: one reported payment and one sign-up wait, links are kept in memory. */
/** The slip photo of the demo's claim: one grey dot. */
export const SLIP = {
  id: "claim-slip",
  file: {
    data_url:
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
    name: "slip",
    mime: "image/png",
    size: 68,
    sha256: "demo",
  },
};

export function portalHandlers(store: Store, fail: Fail) {
  const stamp = () => new Date().toISOString();
  const links: (PortalLink & { party_id: string })[] = [];
  let claims: PortalClaim[] | null = null;
  let publicUrl: string | null = null;
  let registerPath: string | null = null;
  let made = 0;
  const registrations: PortalRegistration[] = [
    {
      id: "reg-1",
      name: "Demo Visitor",
      mobile: "09350000009",
      email: null,
      address: null,
      status: "pending",
      reason: null,
      party_id: null,
      created_at: stamp(),
    },
  ];
  // seeded on first use, when the demo's customers exist
  const allClaims = () => {
    const who = store.parties.find((p) => p.kind === "customer");
    claims ??= who
      ? [
          {
            id: "claim-1",
            party_id: who.id,
            party_name: who.name,
            invoice_id: "claim-invoice",
            invoice_no: "S-0001",
            slip_id: SLIP.id,
            amount: iqd(25000),
            method: "transfer",
            date: today(store),
            reference: "TR-1001",
            cheque_due_date: null,
            note: null,
            status: "pending",
            reason: null,
            created_at: stamp(),
            duplicate: false,
          },
        ]
      : [];
    return claims;
  };
  const waiting = <T extends { id: string; status: string }>(rows: T[], id: string): T => {
    const row = rows.find((r) => r.id === id) ?? fail("validation", "id");
    if (row.status !== "pending") fail("portal.already_decided", "id");
    return row;
  };
  const settings = () => ({
    public_url: publicUrl,
    register_path: registerPath,
    register_url: publicUrl && registerPath ? `${publicUrl}${registerPath}` : null,
  });
  const pending = (rows: { status: string }[]) => rows.filter((r) => r.status === "pending").length;

  return {
    "core.portal.counts": () => ({ claims: pending(allClaims()), registrations: pending(registrations) }),
    "core.portal.link_list": ({ party_id }: In<"core.portal.link_list">) => ({
      items: links.filter((l) => l.party_id === party_id),
    }),
    "core.portal.link_create": ({ party_id, days, preview }: In<"core.portal.link_create">) => {
      const who = store.parties.find((p) => p.id === party_id);
      if (!who || who.kind === "supplier" || !who.active) fail("portal.not_a_customer", "party_id");
      made += 1;
      const id = `link-${made}`;
      const expires_at = new Date(Date.now() + (days ?? 90) * 86_400_000).toISOString();
      const path = `/c/demo-${made}`;
      if (!preview) links.unshift({ id, party_id, created_at: stamp(), expires_at, last_opened_at: null });
      return { id, path, expires_at, url: publicUrl ? `${publicUrl}${path}` : null };
    },
    "core.portal.link_revoke": ({ party_id, id }: In<"core.portal.link_revoke">) => {
      let revoked = 0;
      for (let i = links.length - 1; i >= 0; i--) {
        const l = links[i];
        if (l && l.party_id === party_id && (!id || l.id === id)) {
          links.splice(i, 1);
          revoked += 1;
        }
      }
      return { revoked };
    },
    "core.portal.claim_list": ({ status }: In<"core.portal.claim_list">) => ({
      items: allClaims().filter((c) => c.status === status),
      pending: pending(allClaims()),
    }),
    "core.portal.claim_approve": ({ id, on_account }: In<"core.portal.claim_approve">) => {
      // the demo's invoice was paid at the counter after the customer reported it
      if (waiting(allClaims(), id).invoice_id && !on_account) fail("over_allocation", "amount_minor");
      waiting(allClaims(), id).status = "approved";
      return { payment_id: `claim-payment-${id}`, number: "R-DEMO" };
    },
    "core.portal.claim_reject": ({ id, reason = "" }: In<"core.portal.claim_reject">) => {
      Object.assign(waiting(allClaims(), id), { status: "rejected", reason });
      return { ok: true };
    },
    "core.portal.registration_list": ({ status }: In<"core.portal.registration_list">) => ({
      items: registrations
        .filter((r) => r.status === status)
        .map((r) => ({
          ...r,
          known: r.status === "pending" ? (store.parties.find((p) => p.phone === r.mobile)?.name ?? null) : null,
        })),
      pending: pending(registrations),
    }),
    "core.portal.registration_approve": ({ id }: In<"core.portal.registration_approve">) => {
      const row = waiting(registrations, id);
      row.status = "approved";
      return { party_id: row.id };
    },
    "core.portal.registration_reject": ({ id, reason }: In<"core.portal.registration_reject">) => {
      Object.assign(waiting(registrations, id), { status: "rejected", reason });
      return { ok: true };
    },
    "core.portal.settings": settings,
    "core.portal.settings_save": ({ public_url, register }: In<"core.portal.settings_save">) => {
      if (public_url !== undefined) {
        const url = public_url.trim().replace(/\/+$/, "");
        if (url && !/^https?:\/\/[^\s/]+/.test(url)) fail("portal.bad_address", "public_url");
        publicUrl = url || null;
      }
      if (register === "off") registerPath = null;
      if (register === "new") {
        made += 1;
        registerPath = `/c/join/demo-${made}`;
      }
      return settings();
    },
  };
}
