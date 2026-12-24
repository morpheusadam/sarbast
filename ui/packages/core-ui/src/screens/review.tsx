import type { ReviewMark, ReviewState } from "@sarbast/client-core";
import { useFormat, useT } from "@sarbast/i18n";
import { Button, useToast } from "@sarbast/ui-kit";
import { useState } from "react";
import { useCoreMutation, useCoreQuery, useErrorText } from "../lib";
import { Panel, Screen, SelectField } from "../ui";

interface Movement {
  ref: string;
  date: string;
  doc: string;
  debit: string;
  credit: string;
  debitText: string;
  creditText: string;
}

/** Stable key of one movement; the mark stores it, so the ledger line itself is never touched. */
const refOf = (date: string, doc: string, debit: string, credit: string) => `${date}|${doc}|${debit}|${credit}`;

/** Account review (TP-167): a party's or account's movements with the newest audit mark on each row. */
export function AccountReviewScreen() {
  const t = useT();
  const fmt = useFormat();
  const toast = useToast();
  const errorText = useErrorText();
  const parties = useCoreQuery("core.party.list", { all: true });
  const accounts = useCoreQuery("core.account.list", {});
  const [target, setTarget] = useState("");
  const [kind, id] = target.split(":");
  const statement = useCoreQuery("core.party.statement", { id: id ?? "" }, kind === "party" && !!id);
  const ledger = useCoreQuery("core.ledger.get", { account_id: id ?? "" }, kind === "account" && !!id);
  const marks = useCoreQuery("core.review.list", { scope: target }, !!target);
  const mark = useCoreMutation("core.review.mark");
  const rows: Movement[] =
    kind === "party"
      ? (statement.data?.lines ?? []).map((l) => ({
          ref: refOf(l.date, l.doc_no, l.debit.minor, l.credit.minor),
          date: l.date,
          doc: l.doc_no,
          debit: l.debit.minor,
          credit: l.credit.minor,
          debitText: fmt.amount(l.debit),
          creditText: fmt.amount(l.credit),
        }))
      : (ledger.data ?? []).map((l) => ({
          ref: refOf(l.date, l.doc_no, l.debit.minor, l.credit.minor),
          date: l.date,
          doc: l.doc_no,
          debit: l.debit.minor,
          credit: l.credit.minor,
          debitText: fmt.amount(l.debit),
          creditText: fmt.amount(l.credit),
        }));
  // The newest mark of a movement is the one in force.
  const latest = new Map<string, ReviewMark>();
  for (const m of marks.data ?? []) latest.set(m.ref, m);
  const set = (ref: string, state: ReviewState) =>
    mark.mutate({ scope: target, ref, state }, { onError: (e) => toast.add({ title: errorText(e), type: "error" }) });
  const options = [
    ...(parties.data ?? []).map((p) => ({ value: `party:${p.id}`, label: `${p.code} ${p.name}` })),
    ...(accounts.data ?? [])
      .filter((a) => !a.is_group)
      .map((a) => ({ value: `account:${a.id}`, label: `${a.code} ${a.name}` })),
  ];
  const done = rows.filter((r) => {
    const s = latest.get(r.ref)?.state;
    return s === "reviewed" || s === "cleared";
  }).length;
  return (
    <Screen title={t("core.review.title")} description={t("core.review.hint")} testId="account-review">
      <Panel>
        <SelectField
          label={t("core.review.target")}
          value={target}
          onChange={setTarget}
          options={options}
          placeholder={t("core.review.pick")}
          searchable
          testId="review-target"
        />
        {target ? (
          <p className="mt-2 text-sm text-muted-foreground" data-testid="review-progress">
            {t("core.review.progress", { done: String(done), total: String(rows.length) })}
          </p>
        ) : null}
      </Panel>
      {target ? (
        <Panel>
          <table className="w-full text-sm" data-testid="review-table">
            <thead>
              <tr className="text-start">
                <th>{t("core.review.date")}</th>
                <th>{t("core.review.doc")}</th>
                <th>{t("core.review.debit")}</th>
                <th>{t("core.review.credit")}</th>
                <th>{t("core.review.state")}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const state = latest.get(r.ref)?.state;
                return (
                  <tr key={r.ref} data-testid="review-row" data-state={state ?? "open"}>
                    <td>{r.date}</td>
                    <td>{r.doc}</td>
                    <td>{r.debitText}</td>
                    <td>{r.creditText}</td>
                    <td>{t(`core.review.s_${state ?? "open"}`)}</td>
                    <td className="flex gap-1">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => set(r.ref, "reviewed")}
                        data-testid="review-ok"
                      >
                        {t("core.review.s_reviewed")}
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => set(r.ref, "flagged")}>
                        {t("core.review.s_flagged")}
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => set(r.ref, "cleared")}>
                        {t("core.review.s_cleared")}
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Panel>
      ) : null}
    </Screen>
  );
}
