import { capQuery, useCoreClient } from "@sarbast/client-core";
import { useFormat, useT } from "@sarbast/i18n";
import { Input, Label } from "@sarbast/ui-kit";
import { useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";

/** M0 "hello shell": Persian text, Persian digits, live data from the Transport. */
export function HomeScreen() {
  const t = useT();
  const fmt = useFormat();
  const client = useCoreClient();
  const hello = useQuery(capQuery(client, "core.system.hello", {}));
  const [draft, setDraft] = useState("");
  const draftId = useId();
  const hintId = useId();

  return (
    <section className="mx-auto flex w-full max-w-3xl flex-col gap-6 p-4 md:p-6" data-geo="home">
      <header className="flex flex-col gap-2">
        <h1 className="text-h1 font-bold" data-testid="home-greeting">
          {hello.data ? t("core.home.greeting", { company: hello.data.company_name }) : t("core.home.title")}
        </h1>
        <p className="text-muted-foreground">{t("core.home.intro")}</p>
      </header>

      <div aria-live="polite" className="rounded-xl border bg-card p-4 text-card-foreground">
        {hello.isPending ? <p>{t("core.home.loading")}</p> : null}
        {hello.isError ? <p className="text-destructive">{t("core.home.error")}</p> : null}
        {hello.data ? (
          <ul className="grid gap-3 md:grid-cols-3">
            <li data-testid="home-date">{t("core.home.today", { date: fmt.date(hello.data.business_date) })}</li>
            <li data-testid="home-open-docs">
              {t("core.home.open_documents", { count: fmt.number(hello.data.open_documents) })}
            </li>
            <li className="tabular-nums" data-testid="home-amount">
              {t("core.home.sample_amount", {
                amount: `${fmt.number(hello.data.sample_amount.minor)} ${t("core.money.irr")}`,
              })}
            </li>
          </ul>
        ) : null}
      </div>

      <div className="flex flex-col gap-2">
        <Label htmlFor={draftId}>{t("core.home.draft_label")}</Label>
        <Input
          id={draftId}
          aria-describedby={hintId}
          data-testid="draft-input"
          dir="auto"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
        />
        <p id={hintId} className="text-small text-muted-foreground">
          {t("core.home.draft_hint")}
        </p>
      </div>
    </section>
  );
}
