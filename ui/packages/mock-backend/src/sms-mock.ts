/**
 * The mock side of the shop's text messages (`core.sms.*`) and of the backup history, matching the
 * server: nothing is ever "sent" unless a panel is set up and switched on.
 */
import type { CoreCapabilityTable, SmsConfig, SmsEvent, SmsEventKey, SmsLogRow } from "@sarbast/client-core";
import type { Store } from "./store";

type In<K extends keyof CoreCapabilityTable> = CoreCapabilityTable[K]["input"];
type Out<K extends keyof CoreCapabilityTable> = CoreCapabilityTable[K]["output"];
type Base = { [K in keyof CoreCapabilityTable]?: (input: CoreCapabilityTable[K]["input"]) => Out<K> };
type Fail = (code: string, path?: string) => never;

const DEFAULTS: Record<SmsEventKey, string> = {
  invoice: "{نام} عزیز، از خرید شما از {فروشگاه} سپاسگزاریم. فاکتور {شماره} به مبلغ {مبلغ} ثبت شد.",
  payment: "{نام} عزیز، {مبلغ} از شما دریافت شد. سپاسگزاریم. {فروشگاه}",
  due_soon: "{نام} عزیز، سررسید {مبلغ} بابت فاکتور {شماره} تاریخ {تاریخ} است. {فروشگاه}",
  overdue: "{نام} عزیز، سررسید فاکتور {شماره} ({تاریخ}) گذشته و {مبلغ} مانده است. {فروشگاه}",
  cheque_due: "{نام} عزیز، چک {شماره} به مبلغ {مبلغ} در تاریخ {تاریخ} سررسید می‌شود. {فروشگاه}",
  instalment_due: "{نام} عزیز، قسط فاکتور {شماره} به مبلغ {مبلغ} سررسید {تاریخ} است. {فروشگاه}",
  approved: "{نام} عزیز، ثبت‌نام شما در {فروشگاه} تأیید شد.",
  rejected: "{نام} عزیز، ثبت‌نام شما در {فروشگاه} تأیید نشد. با فروشگاه تماس بگیرید.",
  birthday: "{نام} عزیز، تولدتان مبارک! {فروشگاه}",
  otp: "کد تأیید شما در {فروشگاه}: {کد}",
};

const PAGE = 50;

export function smsHandlers(store: Store, base: Base, fail: Fail) {
  let config: SmsConfig = {
    enabled: false,
    provider: "kavenegar",
    username: "",
    sender: "",
    phonebook: "",
    key_hint: "",
    from_hour: 9,
    to_hour: 20,
    days_before: 3,
    ready: false,
  };
  const events: SmsEvent[] = (Object.keys(DEFAULTS) as SmsEventKey[]).map((key) => ({
    key,
    on: false,
    body: "",
    default_body: DEFAULTS[key],
    pattern: "",
    slots: {},
  }));
  const optedOut = new Set<string>();
  const changed = new Map<string, SmsLogRow["status"]>();
  const history: Out<"core.backup.history">["rows"] = [];
  let mirror = { available: true, folder: "", error: "" };

  const international = (phone: string) => {
    const m = /^(?:\+98|0098|0)?(9\d{9})$/.exec(phone) ?? /^(?:\+964|00964|0)?(7\d{9})$/.exec(phone);
    return m ? `${m[1]?.startsWith("9") ? "+98" : "+964"}${m[1]}` : "";
  };
  const seed = (): SmsLogRow[] => {
    const named = store.parties.filter((p) => p.phone).slice(0, 3);
    const kinds = [
      { status: "queued", event: "overdue", error: "" },
      { status: "sent", event: "invoice", error: "" },
      { status: "failed", event: "payment", error: "rejected" },
    ] as const;
    return named.map((p, i) => ({
      id: `sms-demo-${i + 1}`,
      party_id: p.id,
      party_name: p.name,
      phone: p.phone,
      international: international(p.phone),
      body: DEFAULTS[kinds[i % 3]?.event ?? "invoice"]
        .replace("{نام}", p.name)
        .replace("{فروشگاه}", "فروشگاه نمونه")
        .replace("{شماره}", "۱۰۲۴")
        .replace("{مبلغ}", "۲۵۰٬۰۰۰ دینار")
        .replace("{تاریخ}", "۱۴۰۵/۱۰/۰۱"),
      status: kinds[i % 3]?.status ?? "queued",
      event: kinds[i % 3]?.event ?? "",
      error: kinds[i % 3]?.error ?? "",
      answer: "",
      created_at: new Date().toISOString(),
      sent_on: "",
      opted_out: false,
    }));
  };
  let demo: SmsLogRow[] | null = null;
  const all = (): SmsLogRow[] => {
    demo ??= seed();
    const queued = (base["core.sms.list"]?.({}) as Out<"core.sms.list">) ?? [];
    const written = queued.map(
      (m): SmsLogRow => ({
        ...m,
        international: international(m.phone),
        event: "",
        error: "",
        answer: "",
        created_at: `${m.created_on}T12:00:00Z`,
        opted_out: false,
      }),
    );
    return [...written.reverse(), ...demo].map((r) => ({
      ...r,
      status: changed.get(r.id) ?? r.status,
      opted_out: optedOut.has(r.party_id),
    }));
  };
  const telling = (key: SmsEventKey) => config.ready && (events.find((e) => e.key === key)?.on ?? false);
  const catalog = (): Out<"core.sms.catalog"> => {
    if (!config.key_hint) fail("sms.not_configured", "key");
    const ippanel = config.provider === "ippanel";
    return {
      offers: { senders: true, patterns: ippanel, phonebooks: ippanel },
      senders: ["+983000505", "+985000125"],
      patterns: ippanel
        ? [
            {
              code: "welcome-1",
              title: "خوش‌آمد",
              text: "%customer% عزیز، کد شما %otp% است.",
              vars: ["customer", "otp"],
            },
          ]
        : [],
      phonebooks: ippanel ? [{ id: "17", name: "مشتریان فروشگاه" }] : [],
      error: "",
      answer: "",
    };
  };
  const find = (id: string) => all().find((r) => r.id === id) ?? fail("validation", "id");
  const note = (action: "made" | "downloaded" | "restored", file: string) =>
    history.unshift({ at: new Date().toISOString(), action, file, who: "مدیر" });

  return {
    "core.sms.config": () => config,
    "core.sms.config_save": ({ key, clear_key, ...next }: In<"core.sms.config_save">) => {
      const moved = next.provider && next.provider !== config.provider;
      if (moved) config = { ...config, phonebook: "" };
      let hint = moved || clear_key ? "" : config.key_hint;
      if (key) hint = `••••${key.slice(-4)}`;
      const merged = { ...config, ...next, key_hint: hint };
      const complete = Boolean(hint) && (merged.provider === "kavenegar" || Boolean(merged.sender));
      if (merged.enabled && !complete) fail("sms.not_configured", "key");
      if (merged.to_hour <= merged.from_hour) fail("validation", "to_hour");
      config = { ...merged, ready: merged.enabled && complete };
      return config;
    },
    "core.sms.events": () => events,
    "core.sms.event_save": (input: In<"core.sms.event_save">) => {
      const event = events.find((e) => e.key === input.key) ?? fail("validation", "key");
      const text = input.body || DEFAULTS[input.key];
      const coded =
        /\{(code|کد|کۆد|الرمز)\}/.test(text) &&
        (!Object.keys(input.slots ?? {}).length || Object.values(input.slots ?? {}).includes("code"));
      if (input.key === "otp" && input.on && !coded) fail("party.sms_no_code", "body");
      Object.assign(event, input);
      return { ok: true };
    },
    "core.sms.preview": ({ key, body }: In<"core.sms.preview">) => ({
      text: (body || DEFAULTS[key])
        .replaceAll("{نام}", "سارا احمدی")
        .replaceAll("{فروشگاه}", "فروشگاه نمونه")
        .replaceAll("{شماره}", "۱۰۲۴")
        .replaceAll("{مبلغ}", "۲۵۰٬۰۰۰ دینار")
        .replaceAll("{تاریخ}", "۱۴۰۵/۱۰/۰۱")
        .replaceAll("{کد}", "123456"),
    }),
    "core.sms.catalog": catalog,
    // the portal answers as it always does; only the text message is added here
    "core.portal.registration_approve": (input: In<"core.portal.registration_approve">) => ({
      ...(base["core.portal.registration_approve"]?.(input) as Out<"core.portal.registration_approve">),
      message: telling("approved"),
    }),
    "core.portal.registration_reject": (input: In<"core.portal.registration_reject">) => ({
      ...(base["core.portal.registration_reject"]?.(input) as Out<"core.portal.registration_reject">),
      message: telling("rejected"),
    }),
    "core.sms.log": ({ status, offset = 0, limit = PAGE }: In<"core.sms.log">) => {
      const rows = all().filter((r) =>
        status === "waiting" ? r.status === "queued" || r.status === "sending" : !status || r.status === status,
      );
      return { rows: rows.slice(offset, offset + limit), total: rows.length };
    },
    "core.sms.sweep": () => ({ created: 0, sent: 0, failed: 0 }),
    "core.sms.set_status": (input: In<"core.sms.set_status">) => {
      // rows written by hand live in the base mock; only the demo rows are kept here
      if (!input.id.startsWith("sms-demo")) return base["core.sms.set_status"]?.(input) ?? { ok: true };
      if (find(input.id).status !== "queued") fail("party.sms_not_queued", "status");
      changed.set(input.id, input.status);
      return { ok: true };
    },
    "core.sms.send": ({ id }: In<"core.sms.send">) => {
      if (!config.ready) fail("sms.not_configured", "provider");
      if (optedOut.has(find(id).party_id)) fail("party.sms_opted_out", "status");
      const status = find(id).international ? "sent" : "failed";
      changed.set(id, status);
      return { status } as const;
    },
    "core.sms.test": ({ phone }: In<"core.sms.test">) => {
      if (!config.ready) fail("sms.not_configured", "provider");
      if (!international(phone.replaceAll(" ", ""))) fail("sms.bad_phone", "phone");
      return { status: "sent", error: "", answer: "mock" } as const;
    },
    "core.sms.opt_state": ({ party_id }: In<"core.sms.opt_state">) => ({ off: optedOut.has(party_id) }),
    "core.sms.opt_out": ({ party_id, off }: In<"core.sms.opt_out">) => {
      if (off) optedOut.add(party_id);
      else optedOut.delete(party_id);
      return { ok: true };
    },
    "core.backup.keep": () => {
      const at = new Date().toISOString();
      const file_name = `sarbast-backup-${at.slice(0, 10)}-${at.slice(11, 19).replaceAll(":", "")}.ndjson`;
      store.settings.backup = {
        ...store.settings.backup,
        last_backup: at,
        files: [{ name: file_name, bytes: 48_200, at }, ...(store.settings.backup.files ?? [])],
      };
      note("made", file_name);
      return { written: true, file_name };
    },
    "core.backup.history": () => ({ rows: history }),
    "core.backup.mirror": ({ folder }: In<"core.backup.mirror">) => {
      if (folder !== undefined) mirror = { ...mirror, folder: folder.trim() };
      return mirror;
    },
  };
}
