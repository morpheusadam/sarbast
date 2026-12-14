import { isoDate, type Party, type PartyProfile, PROFILE_FIELDS, toUserDecimal } from "@sarbast/client-core";
import { useFormat, useT } from "@sarbast/i18n";
import { Button, QueryState, useToast } from "@sarbast/ui-kit";
import { useState } from "react";
import { todayIso, useCoreMutation, useCoreQuery, useErrorText, useFieldErrors, workingDate } from "../lib";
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

const TYPES = { birth_date: "date", wedding_date: "date" } as const;
const LTR: readonly string[] = [
  "email",
  "postal_code",
  "reg_no",
  "fax",
  "card_no",
  "discount_percent",
  "return_days",
  "doc_start",
];
const NUMBERS: readonly string[] = ["return_days", "doc_start"];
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

/** The folded "profile and CRM" part of the contact dialog. */
export function ProfileFields({
  value,
  onChange,
  errors,
}: {
  value: ProfileForm;
  onChange: (next: ProfileForm) => void;
  errors: Record<string, string | undefined>;
}) {
  const t = useT();
  const set = (k: keyof ProfileForm, v: string) => onChange({ ...value, [k]: v });
  const none = { value: "", label: t("core.common.none") };
  return (
    <details className="md:col-span-2" data-testid="contact-profile">
      <summary className="cursor-pointer py-1 text-sm font-medium">{t("core.profile.title")}</summary>
      <div className="mt-3 grid gap-4 md:grid-cols-2">
        {PROFILE_FIELDS.map((k) =>
          choicesOf(k) || k === "satisfaction" ? (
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
                      ...Object.entries(choicesOf(k) ?? {}).map(([value, key]) => ({
                        value,
                        label: t(key as "core.profile.mr"),
                      })),
                    ]
              }
            />
          ) : (
            <TextField
              key={k}
              label={t(`core.profile.${k}`)}
              type={k in TYPES ? TYPES[k as keyof typeof TYPES] : "text"}
              value={value[k]}
              onChange={(v) => set(k, v)}
              dir={LTR.includes(k) ? "ltr" : undefined}
              error={errors[k]}
            />
          ),
        )}
      </div>
    </details>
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
      : k === "birth_date" || k === "wedding_date"
        ? format.date(isoDate(v))
        : k === "satisfaction"
          ? t("core.profile.score", { n: v })
          : v;
    return [{ label: t(`core.profile.${k}`), value: <bdi>{value}</bdi> }];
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
  const server = useFieldErrors(add.error);
  const [date, setDate] = useState<string>(workingDate());
  const [request, setRequest] = useState("");
  const [result, setResult] = useState("");
  const onError = (e: unknown) => toast.add({ title: errorText(e), type: "error" });
  return (
    <Panel testId="contact-calls">
      <form
        className="grid items-end gap-3 md:grid-cols-[10rem_1fr_1fr_auto]"
        onSubmit={(e) => {
          e.preventDefault();
          if (!request.trim()) return;
          add.mutate(
            { id: partyId, date: isoDate(date || todayIso()), request, result },
            {
              onSuccess: () => {
                setRequest("");
                setResult("");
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
          onChange={setRequest}
          error={server.request}
          testId="call-request"
        />
        <TextField label={t("core.calls.result")} value={result} onChange={setResult} testId="call-result" />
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
                  <Button
                    variant="ghost"
                    className="ms-auto"
                    disabled={remove.isPending}
                    onClick={() => remove.mutate({ id: c.id }, { onError })}
                  >
                    {t("core.calls.remove")}
                  </Button>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className="mt-4 text-sm text-muted-foreground">{t("core.calls.empty")}</p>
        )}
      </QueryState>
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
  const server = useFieldErrors(add.error);
  const [date, setDate] = useState<string>(workingDate());
  const [points, setPoints] = useState("");
  const [note, setNote] = useState("");
  const onError = (e: unknown) => toast.add({ title: errorText(e), type: "error" });
  return (
    <Panel testId="contact-club">
      <h3 className="mb-2 text-sm font-semibold">{t("core.club.title")}</h3>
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
          value={points}
          onChange={setPoints}
          error={server.points}
          testId="club-points"
        />
        <TextField label={t("core.club.note")} value={note} onChange={setNote} error={server.note} />
        <Button type="submit" disabled={add.isPending || !points.trim()}>
          {t("core.club.add")}
        </Button>
      </form>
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
