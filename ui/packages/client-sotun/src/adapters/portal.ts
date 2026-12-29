/** Adapters of the customer page: each `core.portal.*` is one `sb_portal.*` capability with the same shapes. */
import type { AdapterMap } from "../registry";

const to =
  (cap: string): AdapterMap[string] =>
  (input, api) =>
    api.cap(cap, input);

export const adapters: AdapterMap = {
  "core.portal.counts": to("sb_portal.counts"),
  "core.portal.link_list": to("sb_portal.link.list"),
  "core.portal.link_create": to("sb_portal.link.create"),
  "core.portal.link_revoke": to("sb_portal.link.revoke"),
  "core.portal.claim_list": to("sb_portal.claim.list"),
  "core.portal.claim_approve": to("sb_portal.claim.approve"),
  "core.portal.claim_reject": to("sb_portal.claim.reject"),
  "core.portal.registration_list": to("sb_portal.registration.list"),
  "core.portal.registration_approve": to("sb_portal.registration.approve"),
  "core.portal.registration_reject": to("sb_portal.registration.reject"),
  "core.portal.settings": to("sb_portal.setting.get"),
  "core.portal.settings_save": to("sb_portal.setting.save"),
};
