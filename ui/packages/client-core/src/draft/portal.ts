/** The customer page: private links, payments customers report, sign-ups (`sb_portal`). */
import type { CapabilitySpec, IsoDate, Money } from "./index";

export interface PortalLink {
  id: string;
  created_at: string;
  expires_at: string;
  last_opened_at: string | null;
}

export type PortalStatus = "pending" | "approved" | "rejected";

export interface PortalClaim {
  id: string;
  party_id: string;
  party_name: string;
  invoice_id: string | null;
  invoice_no: string | null;
  amount: Money;
  method: "cash" | "card" | "transfer" | "cheque";
  date: IsoDate;
  reference: string | null;
  cheque_due_date: IsoDate | null;
  note: string | null;
  status: PortalStatus;
  reason: string | null;
  created_at: string;
  /** Another payment already carries this tracking number. */
  duplicate: boolean;
  /** The customer's photo of the slip, when one was sent. */
  slip_id: string | null;
}

export interface PortalRegistration {
  id: string;
  /** A waiting sign-up whose number a customer already has: that customer's name. */
  known?: string | null;
  name: string;
  mobile: string;
  email: string | null;
  address: string | null;
  status: PortalStatus;
  reason: string | null;
  party_id: string | null;
  created_at: string;
}

export interface PortalSettings {
  /** The web address the shop's server is reached at from outside; null = not reachable. */
  public_url: string | null;
  /** Path of the sign-up page; null = sign-up is off. */
  register_path: string | null;
  register_url: string | null;
}

type Empty = Record<string, never>;
type Ok = { ok: boolean };

export interface PortalCapabilities {
  "core.portal.counts": CapabilitySpec<Empty, { claims: number; registrations: number }>;
  "core.portal.link_list": CapabilitySpec<{ party_id: string }, { items: PortalLink[] }>;
  "core.portal.link_create": CapabilitySpec<
    { party_id: string; days?: number; preview?: boolean },
    { id: string; path: string; expires_at: string; url: string | null }
  >;
  /** One link with `id`, else every link of the customer. */
  "core.portal.link_revoke": CapabilitySpec<{ party_id: string; id?: string }, { revoked: number }>;
  "core.portal.claim_list": CapabilitySpec<{ status: PortalStatus }, { items: PortalClaim[]; pending: number }>;
  "core.portal.claim_approve": CapabilitySpec<
    { id: string; account_id: string; on_account?: boolean },
    { payment_id: string; number: string }
  >;
  /** The customer sees the reason, when one is given. */
  "core.portal.claim_reject": CapabilitySpec<{ id: string; reason?: string }, Ok>;
  "core.portal.registration_list": CapabilitySpec<
    { status: PortalStatus },
    { items: PortalRegistration[]; pending: number }
  >;
  "core.portal.registration_approve": CapabilitySpec<
    { id: string; name?: string },
    { party_id: string; message?: boolean }
  >;
  /** `message`: a text message telling the customer is waiting to be sent. */
  "core.portal.registration_reject": CapabilitySpec<{ id: string; reason: string }, Ok & { message?: boolean }>;
  "core.portal.settings": CapabilitySpec<Empty, PortalSettings>;
  /** A missing key leaves the setting; `register` "new" makes a new sign-up link, "off" closes it. */
  "core.portal.settings_save": CapabilitySpec<{ public_url?: string; register?: "new" | "off" }, PortalSettings>;
}
