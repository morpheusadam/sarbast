import { isoDate, type Party, type PartyProfile, PROFILE_FIELDS, toUserDecimal } from "@sarbast/client-core";
import { useFormat, useT } from "@sarbast/i18n";
import { StatusChip, Button, QueryState, useToast } from "@sarbast/ui-kit";
import { useModules } from "@sarbast/sdk";
import { Fragment, useState } from "react";
import { useAskDelete } from "./ask-delete";
import { todayIso, useCoreMutation, useCoreQuery, useErrorText, useFieldErrors, workingDate } from "../lib";
import { useShop } from "../shop";
import { useSeesCost } from "./staff";
import { Panel, SelectField, TextField } from "../ui";

type ProfileForm = Record<(typeof PROFILE_FIELDS)[number], string>;

export const profileForm = (party?: Party) =>
  Object.fromEntries(PROFILE_FIELDS.map((k) => [k, party?.profile?.[k] ?? ""])) as ProfileForm;

/** The form values as they are sent; digits typed in Persian become Latin ones. */
export const profileInput = (form: ProfileForm): PartyProfile => ({
  ...form,
  discount_percent: form.discount_percent.trim() ? toUserDecimal(form.discount_percent) : "",
  ...Object.fromEntries(
    NUMBERS.map((k) => [k, form[k as keyof ProfileForm].trim() ? toUserDecimal(form[k as keyof ProfileForm]) : ""]),
  ),
});

const DATES = ["open_date", "birth_date", "wedding_date", "spouse_birth_date"] as const;
const LTR: readonly string[] = [
  "email",
  "postal_code",
  "reg_no",
  "fax",
  "card_no",
  "discount_percent",
  "doc_start",
  "id_card_no",
  "national_id",
  "referrer_code",
  "economic_no",
  "spouse_mobile",
  "telegram_id",
];
const NUMBERS: readonly string[] = ["return_days", "doc_start", "debt_limit_grams"];
const SCORES = ["1", "2", "3", "4", "5"];
/** Profile fields with a fixed list of values, and the message key of each value. */
const CHOICES = {
  honorific: { mr: "core.profile.mr", mrs: "core.profile.mrs" },
  category: { cash_buyer: "core.profile.cash_buyer", stone_dealer: "core.profile.stone_dealer" },
  default_metal: {
    gold: "core.profile.metal_gold",
    silver: "core.profile.metal_silver",
    platinum: "core.profile.metal_platinum",
  },
} as const;
const choicesOf = (k: string) => (CHOICES as Record<string, Record<string, string> | undefined>)[k];
/** The «more details» fields in the order of the old Tahesab dialog; `@mid` and `@end` are where a module's own inputs go. */
const MORE_ORDER = [
  "open_date",
  "birth_date",
  "wedding_date",
  "father_name",
  "id_card_no",
  "national_id",
  "postal_code",
  "referrer",
  "referrer_code",
  "spouse_name",
  "email",
  "job",
  "spouse_job",
  "spouse_mobile",
  "spouse_birth_date",
  "address2",
  "education",
  "notes_more",
  "discount_percent",
  "notes_secret",
  "satisfaction",
  "doc_start",
  "@mid",
  "how_found",
  "economic_no",
  "reg_no",
  "card_no",
  "@end",
  "honorific",
  "fax",
] as const;
/** Details only the gold trade keeps about a person. */
const GOLD_ONLY = new Set<string>(["debt_limit_grams"]);

/** The «more details» section of the contact dialog (same order as the old software). */
export function ProfileFields({
  value,
  onChange,
  errors,
  callCount,
}: {
  value: ProfileForm;
  onChange: (next: ProfileForm) => void;
  errors: Record<string, string | undefined>;
  /** Number of logged calls (shown read-only on an existing contact). */
  callCount?: number;
}) {
  const t = useT();
  const shop = useShop();
  const fields = useModules().enabled.find((m) => m.partyFields)?.partyFields;
  const set = (k: keyof ProfileForm, v: string) => onChange({ ...value, [k]: v });
  const patch = (p: Record<string, string>) => onChange({ ...value, ...p });
  const none = { value: "", label: t("core.common.none") };
  return (
    <div className="grid gap-4 md:col-span-2 md:grid-cols-2" data-testid="contact-profile">
      {MORE_ORDER.filter((k) => !shop || !GOLD_ONLY.has(k)).map((k) => {
        if (k === "@mid") return fields ? <fields.More key={k} profile={value} onChange={patch} part="mid" /> : null;
        if (k === "@end")
          return (
            <Fragment key={k}>
              {callCount === undefined ? null : (
                <TextField
                  label={t("core.profile.call_count")}
                  value={String(callCount)}
                  onChange={() => undefined}
                  disabled
                  dir="ltr"
                />
              )}
              {fields ? <fields.More profile={value} onChange={patch} part="end" /> : null}
            </Fragment>
          );
        return choicesOf(k) || k === "satisfaction" ? (
          <SelectField
            key={k}
            label={t(`core.profile.${k}`)}
            value={value[k]}
            onChange={(v) => set(k, v)}
            options={
              k === "satisfaction"
                ? [none, ...SCORES.map((n) => ({ value: n, label: t("core.profile.score", { n }) }))]
                : [
                    none,
                    ...Object.entries(choicesOf(k) ?? {}).map(([v, key]) => ({
                      value: v,
                      label: t(key as "core.profile.mr"),
                    })),
                  ]
            }
          />
        ) : (
          <TextField
            noExample
            key={k}
            label={t(`core.profile.${k}`)}
            type={(DATES as readonly string[]).includes(k) ? "date" : "text"}
            value={value[k]}
            onChange={(v) => set(k, v)}
            dir={LTR.includes(k) ? "ltr" : undefined}
            error={errors[k]}
          />
        );
      })}
    </div>
  );
}
/** The filled profile values, ready for the facts list of the info tab. */
export function useProfileFacts(party: Party | undefined) {
  const t = useT();
  const format = useFormat();
  return PROFILE_FIELDS.flatMap((k) => {
    const v = party?.profile?.[k];
    if (!v) return [];
    const value = choicesOf(k)?.[v]
      ? t(choicesOf(k)?.[v] as "core.profile.mr")
      : (DATES as readonly string[]).includes(k)
        ? format.date(isoDate(v))
        : k === "satisfaction"
          ? t("core.profile.score", { n: v })
          : v;
    return [{ label: t(`core.profile.${k}`), value: <bdi>{value}</bdi> }];
  });
}

/** The profile fields of the account hint (TMOSHTARI_HINT), in the order of the old form. */
export const HINT_ORDER = [
  "postal_code",
  "father_name",
  "national_id",
  "id_card_no",
  "open_date",
  "email",
  "birth_date",
  "referrer",
  "referrer_code",
  "wedding_date",
  "job",
  "spouse_job",
  "spouse_name",
  "card_no",
  "spouse_mobile",
  "spouse_birth_date",
  "address2",
  "notes_more",
  "notes_secret",
  "reg_no",
  "economic_no",
] as const satisfies readonly (typeof PROFILE_FIELDS)[number][];

/** The filled profile values of the account hint: label, shown value and whether it is a number (left to right). */
export function useProfileHint(party: Party | undefined) {
  const t = useT();
  const format = useFormat();
  return HINT_ORDER.flatMap((k) => {
    const v = party?.profile?.[k];
    if (!v) return [];
    const value = (DATES as readonly string[]).includes(k) ? format.date(isoDate(v)) : v;
    return [{ key: k, label: t(`core.profile.${k}`), value, ltr: LTR.includes(k) }];
  });
}

/** The call and visit log of one contact (TP-276). */
export function CallLog({ partyId }: { partyId: string }) {
  const t = useT();
  const format = useFormat();
  const toast = useToast();
  const errorText = useErrorText();
  const calls = useCoreQuery("core.party.calls", { id: partyId });
  const add = useCoreMutation("core.party.add_call");
  const remove = useCoreMutation("core.party.delete_call");
  const [ask, askDialog] = useAskDelete();
  const mayRemove = useSeesCost();
  const server = useFieldErrors(add.error);
  const [date, setDate] = useState<string>(workingDate());
  const [request, setRequest] = useState("");
  const [result, setResult] = useState("");
  const shop = useShop();
  const [promise, setPromise] = useState("");
  const onError = (e: unknown) => toast.add({ title: errorText(e), type: "error" });
  return (
    <Panel testId="contact-calls">
      <form
        className="grid items-end gap-3 md:grid-cols-[10rem_1fr_1fr_auto]"
        onSubmit={(e) => {
          e.preventDefault();
          if (!request.trim()) return;
          add.mutate(
            {
              id: partyId,
              date: isoDate(date || todayIso()),
              request,
              result,
              ...(shop && promise ? { promised_on: isoDate(promise) } : {}),
            },
            {
              onSuccess: () => {
                setRequest("");
                setResult("");
                setPromise("");
              },
              onError,
            },
          );
        }}
      >
        <TextField label={t("core.calls.date")} type="date" value={date} onChange={setDate} error={server.date} />
        <TextField
          label={t("core.calls.request")}
          value={request}
          example={t("core.example.note")}
          onChange={setRequest}
          error={server.request}
          testId="call-request"
        />
        <TextField
          label={t("core.calls.result")}
          value={result}
          onChange={setResult}
          example={t("core.example.note")}
          testId="call-result"
        />
        {shop ? <TextField type="date" label={t("core.people.promise")} value={promise} onChange={setPromise} /> : null}
        <Button type="submit" disabled={add.isPending || !request.trim()}>
          {t("core.calls.add")}
        </Button>
      </form>
      <QueryState pending={calls.isPending} error={calls.error ? errorText(calls.error) : null}>
        {calls.data?.length ? (
          <>
            <p className="mt-4 text-sm text-muted-foreground">{t("core.calls.count", { n: calls.data.length })}</p>
            <ul className="mt-1 divide-y">
              {calls.data.map((c) => (
                <li key={c.id} className="flex flex-wrap items-baseline gap-3 py-2 text-sm">
                  <span className="text-muted-foreground">{format.date(c.date)}</span>
                  <span className="font-medium">{c.request}</span>
                  <span className="text-muted-foreground">{c.result}</span>
                  {c.promised_on ? (
                    <StatusChip tone="info">
                      {t("core.people.promised_on", { date: format.date(c.promised_on) })}
                    </StatusChip>
                  ) : null}
                  {mayRemove ? (
                    <Button
                      variant="ghost"
                      className="ms-auto"
                      disabled={remove.isPending}
                      onClick={() => ask(c.request, () => remove.mutate({ id: c.id }, { onError }))}
                    >
                      {t("core.calls.remove")}
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className="mt-4 text-sm text-muted-foreground">{t("core.calls.empty")}</p>
        )}
      </QueryState>
      {askDialog}
    </Panel>
  );
}

/** The customer club: points balance, earn or spend, and the moves (TP-025). */
export function ClubPoints({ partyId }: { partyId: string }) {
  const t = useT();
  const format = useFormat();
  const toast = useToast();
  const errorText = useErrorText();
  const club = useCoreQuery("core.club.points", { id: partyId });
  const add = useCoreMutation("core.club.add_points");
  // a seller reads the points; giving and taking them is the owner's
  const mayAdd = useSeesCost();
  const server = useFieldErrors(add.error);
  const [date, setDate] = useState<string>(workingDate());
  const [points, setPoints] = useState("");
  const [note, setNote] = useState("");
  const onError = (e: unknown) => toast.add({ title: errorText(e), type: "error" });
  return (
    <Panel testId="contact-club">
      <h3 className="mb-2 text-sm font-semibold">{t("core.club.title")}</h3>
      {mayAdd ? (
        <form
          className="grid items-end gap-3 md:grid-cols-[10rem_10rem_1fr_auto]"
          onSubmit={(e) => {
            e.preventDefault();
            if (!points.trim()) return;
            add.mutate(
              { id: partyId, points: points.trim(), date: isoDate(date || todayIso()), note },
              {
                onSuccess: () => {
                  setPoints("");
                  setNote("");
                },
                onError,
              },
            );
          }}
        >
          <TextField label={t("core.calls.date")} type="date" value={date} onChange={setDate} error={server.date} />
          <TextField
            label={t("core.club.points")}
            hint={t("core.club.points_hint")}
            inputMode="decimal"
            entry="number"
            signed
            example={t("core.example.club_points")}
            value={points}
            onChange={setPoints}
            error={server.points}
            testId="club-points"
          />
          <TextField
            label={t("core.club.note")}
            value={note}
            onChange={setNote}
            example={t("core.example.note")}
            error={server.note}
          />
          <Button type="submit" disabled={add.isPending || !points.trim()}>
            {t("core.club.add")}
          </Button>
        </form>
      ) : null}
      <QueryState pending={club.isPending} error={club.error ? errorText(club.error) : null}>
        {club.data ? (
          <>
            <p className="mt-4 text-sm font-medium" data-testid="club-balance">
              {t("core.club.balance", { n: club.data.balance })}
            </p>
            {club.data.rows.length ? (
              <ul className="mt-1 divide-y">
                {club.data.rows.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-baseline gap-3 py-2 text-sm">
                    <span className="text-muted-foreground">{format.date(r.date)}</span>
                    <bdi className="font-medium">{r.points}</bdi>
                    {r.kind ? (
                      <span className="text-muted-foreground" data-testid="club-kind">
                        {r.kind === "earn"
                          ? t("core.club.kind_earn")
                          : r.kind === "redeem"
                            ? t("core.club.kind_redeem")
                            : r.kind === "reverse"
                              ? t("core.club.kind_reverse")
                              : t("core.club.kind_adjust")}
                      </span>
                    ) : null}
                    <span className="text-muted-foreground">{r.note}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-1 text-sm text-muted-foreground">{t("core.club.empty")}</p>
            )}
          </>
        ) : null}
      </QueryState>
    </Panel>
  );
}
