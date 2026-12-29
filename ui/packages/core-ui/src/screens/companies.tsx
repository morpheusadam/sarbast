import type { CompanyEntry } from "@sarbast/client-core";
import { useT } from "@sarbast/i18n";
import { Button, FormField, Input, useToast } from "@sarbast/ui-kit";
import { type FormEvent, useState } from "react";
import { useCoreMutation, useCoreQuery, useErrorText } from "../lib";
import { useShop, useExample } from "../shop";
import { Counts } from "../shop-home/panels";
import { Panel } from "../ui";
import { useCreateSample } from "./sample-banner";
import { isSample, loadSample, visibleCompanies } from "./sample-company";

/** Companies of this login: open another one, or start a new (for example test) company. */
/** How many records the open company holds (the Sales & Inventory edition). */
function CompanyCounts() {
  const t = useT();
  const dash = useCoreQuery("core.dashboard.shop", {});
  return (
    <Panel title={t("core.shophome.company_counts")}>
      {dash.data ? <Counts counts={dash.data.counts} /> : <p>{t("core.common.loading")}</p>}
    </Panel>
  );
}

export function CompaniesSection() {
  const example = useExample();
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const [showArchived, setShowArchived] = useState(false);
  const shop = useShop();
  const list = useCoreQuery("core.company.list", { include_archived: showArchived });
  const archive = useCoreMutation("core.company.archive");
  const create = useCoreMutation("core.company.create");
  const open = useCoreMutation("core.company.switch");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);

  // A switch changes the workspace every screen reads from: start again from a clean page.
  const reload = () => window.location.reload();
  const switchTo = (slug: string) => {
    setError(null);
    void open.mutateAsync({ slug }).then(reload, (err: unknown) => setError(errorText(err)));
  };
  const setArchived = (slug: string, archived: boolean) => {
    setError(null);
    void archive.mutateAsync({ slug, archived }).then(
      () => void list.refetch(),
      (err: unknown) => setError(errorText(err)),
    );
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const clean = name.trim();
    if (!clean) return;
    setError(null);
    void create.mutateAsync({ name: clean }).then(
      (made) => {
        setName("");
        toast.add({ title: t("core.settings.companies.created"), type: "success" });
        switchTo(made.slug);
      },
      (err: unknown) => setError(errorText(err)),
    );
  };

  const sampleState = loadSample(localStorage);
  const makeSample = useCreateSample();
  const rows: CompanyEntry[] = visibleCompanies(list.data ?? [], sampleState);
  return (
    <div className="flex flex-col gap-4" data-testid="companies">
      <Panel title={t("core.settings.companies.title")}>
        <p className="mb-3 text-small text-muted-foreground">{t("core.settings.companies.hint")}</p>
        <label className="mb-2 flex items-center gap-2 text-small">
          <input
            type="checkbox"
            checked={showArchived}
            onChange={(e) => setShowArchived(e.target.checked)}
            data-testid="companies-show-archived"
          />
          {t("core.settings.companies.show_archived")}
        </label>
        <ul className="flex flex-col divide-y rounded-md border">
          {rows.map((c) => (
            <li
              key={c.slug}
              className="flex items-center justify-between gap-3 px-3 py-2"
              data-testid={`company-${c.slug}`}
            >
              <span dir="auto" className="font-medium">
                {c.name}
                {c.archived ? (
                  <span className="ms-2 rounded bg-muted px-1.5 py-0.5 text-small" data-testid="archived-badge">
                    {t("core.settings.companies.archived")}
                  </span>
                ) : null}
                {isSample(sampleState, c.slug) ? (
                  <span className="ms-2 rounded bg-warning/15 px-1.5 py-0.5 text-small" data-testid="sample-badge">
                    {t("core.sample.badge")}
                  </span>
                ) : null}
              </span>
              {c.current ? (
                <span className="text-small text-muted-foreground">{t("core.settings.companies.current")}</span>
              ) : (
                <span className="flex gap-2">
                  {c.archived ? null : (
                    <Button type="button" variant="outline" disabled={open.isPending} onClick={() => switchTo(c.slug)}>
                      {t("core.settings.companies.open")}
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant="outline"
                    disabled={archive.isPending}
                    onClick={() => setArchived(c.slug, !c.archived)}
                    data-testid={`company-archive-${c.slug}`}
                  >
                    {c.archived ? t("core.settings.companies.unarchive") : t("core.settings.companies.archive")}
                  </Button>
                </span>
              )}
            </li>
          ))}
        </ul>
      </Panel>
      <Panel title={t("core.sample.title")}>
        <p className="mb-3 text-small text-muted-foreground">{t("core.sample.hint")}</p>
        <Button
          type="button"
          variant="outline"
          disabled={makeSample.pending}
          onClick={() => void makeSample.run().catch((err: unknown) => setError(errorText(err)))}
          data-testid="sample-create"
        >
          {t("core.sample.create")}
        </Button>
      </Panel>
      {shop ? <CompanyCounts /> : null}
      <Panel title={t("core.settings.companies.new")}>
        <form className="flex max-w-md flex-col gap-3" onSubmit={submit} data-testid="company-form">
          <FormField
            label={t("core.settings.companies.name")}
            htmlFor="company-name"
            hint={t("core.settings.companies.name_hint")}
            required
          >
            <Input
              example={example("company")}
              id="company-name"
              required
              dir="auto"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </FormField>
          {error ? (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          ) : null}
          <Button type="submit" disabled={create.isPending || !name.trim()}>
            {t("core.settings.companies.create")}
          </Button>
        </form>
      </Panel>
    </div>
  );
}
