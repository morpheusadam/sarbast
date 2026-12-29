/**
 * Adapters of the `party` area package. Owner: the `party` package (not glue).
 *
 * UI capability ids (docs/DECISIONS.md, "Capability ownership"):
 *   - core.party.list
 *   - core.party.search
 *   - core.party.count
 *   - core.party.statement
 *   - core.party.page
 *   - core.party.next_code
 *   - core.party.card
 *   - core.party.documents
 *   - core.party.debts
 *   - core.party.followups
 *   - core.party.value_dates
 *   - core.party.create
 *   - core.party.update
 *   - core.party.delete
 *   - core.party.photo
 *   - core.party.set_photo
 *   - core.party.set_card
 *   - core.party.calls
 *   - core.party.add_call
 *   - core.party.delete_call
 *   - core.club.rules
 *   - core.club.rules_save
 *   - core.club.status
 *   - core.club.award
 *   - core.club.members
 *   - core.club.points
 *   - core.club.add_points
 *   - core.party.rename_group
 *   - core.sms.list
 *   - core.sms.queue
 *   - core.sms.set_status
 *   - core.sms.template
 *   - core.sms.set_template
 *   - core.sms.config
 *   - core.sms.config_save
 *   - core.sms.events
 *   - core.sms.event_save
 *   - core.sms.preview
 *   - core.sms.log
 *   - core.sms.sweep
 *   - core.sms.send
 *   - core.sms.test
 *   - core.sms.catalog
 *   - core.sms.opt_state
 *   - core.sms.opt_out
 *
 * The `sb_party.*` capabilities already answer in the UI contract's shapes (`Party`,
 * `PartyStatement`), so each adapter only forwards to its backend capability.
 */
import type { AdapterMap } from "../registry";

export const adapters: AdapterMap = {
  "core.party.list": (input, api) => api.cap("sb_party.party.list", input ?? {}),
  "core.party.search": (input, api) => api.cap("sb_party.party.search", input ?? {}),
  "core.party.count": (input, api) => api.cap("sb_party.party.count", input ?? {}),
  "core.party.foreign_balances": (_input, api) => api.cap("sb_party.party.foreign_balances", {}),
  "core.party.statement": (input, api) => api.cap("sb_party.party.statement", input),
  "core.party.page": (input, api) => api.cap("sb_party.party.page", input),
  "core.party.next_code": (input, api) => api.cap("sb_party.party.next_code", input),
  "core.party.card": (input, api) => api.cap("sb_party.party.card", input),
  "core.party.documents": (input, api) => api.cap("sb_party.party.documents", input),
  "core.party.debts": (input, api) => api.cap("sb_party.party.debts", input),
  "core.party.followups": (input, api) => api.cap("sb_party.party.followups", input),
  "core.party.value_dates": (input, api) => api.cap("sb_party.party.value_dates", input),
  "core.party.create": (input, api) => api.cap("sb_party.party.create", input),
  "core.party.photo": (input, api) => api.cap("sb_party.party.photo", input),
  "core.party.set_photo": (input, api) => api.cap("sb_party.party.set_photo", input),
  "core.party.calls": (input, api) => api.cap("sb_party.party.calls", input),
  "core.party.add_call": (input, api) => api.cap("sb_party.party.add_call", input),
  "core.party.delete_call": (input, api) => api.cap("sb_party.party.delete_call", input),
  "core.club.rules": (_input, api) => api.cap("sb_party.club.rules", {}),
  "core.club.rules_save": (input, api) => api.cap("sb_party.club.rules_save", input),
  "core.club.status": (input, api) => api.cap("sb_party.club.status", input),
  "core.club.award": (input, api) => api.cap("sb_party.club.award", input),
  "core.club.members": (_input, api) => api.cap("sb_party.club.members", {}),
  "core.club.points": (input, api) => api.cap("sb_party.club.points", input),
  "core.club.add_points": (input, api) => api.cap("sb_party.club.add_points", input),
  "core.party.set_card": (input, api) => api.cap("sb_party.party.set_card", input),
  "core.sms.list": (input, api) => api.cap("sb_party.sms.list", input ?? {}),
  "core.sms.queue": (input, api) => api.cap("sb_party.sms.queue", input),
  "core.sms.set_status": (input, api) => api.cap("sb_party.sms.set_status", input),
  "core.sms.template": (input, api) => api.cap("sb_party.sms.template", input ?? {}),
  "core.sms.set_template": (input, api) => api.cap("sb_party.sms.set_template", input),
  "core.sms.config": (input, api) => api.cap("sb_party.sms.config", input ?? {}),
  "core.sms.config_save": (input, api) => api.cap("sb_party.sms.config_save", input),
  "core.sms.events": (input, api) => api.cap("sb_party.sms.events", input ?? {}),
  "core.sms.event_save": (input, api) => api.cap("sb_party.sms.event_save", input),
  "core.sms.preview": (input, api) => api.cap("sb_party.sms.preview", input),
  "core.sms.log": (input, api) => api.cap("sb_party.sms.log", input ?? {}),
  "core.sms.sweep": (input, api) => api.cap("sb_party.sms.sweep", input ?? {}),
  "core.sms.send": (input, api) => api.cap("sb_party.sms.send", input),
  "core.sms.test": (input, api) => api.cap("sb_party.sms.test", input),
  "core.sms.catalog": (input, api) => api.cap("sb_party.sms.catalog", input ?? {}),
  "core.sms.opt_state": (input, api) => api.cap("sb_party.sms.opt_state", input),
  "core.sms.opt_out": (input, api) => api.cap("sb_party.sms.opt_out", input),
  "core.party.update": (input, api) => api.cap("sb_party.party.update", input),
  "core.party.delete": (input, api) => api.cap("sb_party.party.delete", input),
  "core.party.rename_group": (input, api) => api.cap("sb_party.party.rename_group", input),
};
