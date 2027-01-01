import type { CompanyEntry } from "@sarbast/client-core";
import { useCalendar, useFormat, useLocale, useT } from "@sarbast/i18n";
import { Button, StatusChip, Textarea, useToast } from "@sarbast/ui-kit";
import { useNavigate, useParams } from "@tanstack/react-router";
import { useId, useState } from "react";
import { useCoreMutation, useCoreQuery, useErrorText } from "../lib";
import { badEmail, badWebsite } from "../papers/checks";
import { isMonthDay } from "../screens/settings";
import { DateBox, Panel, Screen, SelectField, TextField } from "../ui";
import {
  ActiveChip,
  CompanyLine,
  DeleteAction,
  FormPage,
  LinkButton,
  ListTable,
  Missing,
  Pair,
  RowAction,
} from "./kit";

const LIST = "/settings/companies";

/** A full load, so nothing of the company left behind stays on screen. */
function useOpen() {
  const toast = useToast();
  const errorText = useErrorText();
  const change = useCoreMutation("core.company.switch");
  return (slug: string) =>
    void change.mutateAsync({ slug }).then(
      () => window.location.assign("/"),
      (e: unknown) => toast.add({ title: errorText(e), type: "error" }),
    );
}

export function ClassicCompanies() {
  const t = useT();
  const open = useOpen();
  const rows = useCoreQuery("core.company.list", {}).data?.filter((c) => !c.archived) ?? [];
  const archive = useCoreMutation("core.company.archive");
  const add = (
    <LinkButton to={`${LIST}/new`} primary>
      {t("core.classic.office.company_add")}
    </LinkButton>
  );
  return (
    <Screen
      title={t("core.classic.office.companies")}
      description={t("core.classic.office.companies_hint")}
      actions={add}
      testId="classic-companies"
    >
      <ListTable<CompanyEntry>
        testId="companies-table"
        rows={rows}
        rowKey={(c) => c.slug}
        empty={{
          title: t("core.classic.office.company_empty"),
          hint: t("core.classic.office.company_empty_hint"),
          action: (
            <LinkButton to={`${LIST}/new`} primary>
              {t("core.classic.office.company_new")}
            </LinkButton>
          ),
        }}
        columns={[
          {
            key: "name",
            label: t("core.classic.office.account_name_col"),
            cell: (c) => (
              <>
                {c.name}
                {c.current ? (
                  <span className="text-muted-foreground"> {t("core.classic.office.current_mark")}</span>
                ) : null}
              </>
            ),
          },
          { key: "email", label: t("core.classic.email"), cell: (c) => <bdi dir="ltr">{c.email || "-"}</bdi> },
          { key: "phone", label: t("core.classic.phone"), cell: (c) => <bdi dir="ltr">{c.phone || "-"}</bdi> },
          {
            key: "status",
            label: t("core.classic.status"),
            cell: (c) => <ActiveChip active={c.status !== "archived"} />,
          },
        ]}
        actions={(c) => (
          <>
            {c.current ? (
              <StatusChip tone="info">{t("core.classic.office.current_company")}</StatusChip>
            ) : (
              <RowAction name={c.name} onClick={() => open(c.slug)}>
                {t("core.classic.office.company_pick")}
              </RowAction>
            )}
            <RowAction to={`${LIST}/${c.slug}`} name={c.name}>
              {t("core.classic.view")}
            </RowAction>
            {c.current ? (
              <RowAction to={`${LIST}/${c.slug}/edit`} name={c.name}>
                {t("core.classic.edit")}
              </RowAction>
            ) : (
              <DeleteAction
                name={c.name}
                run={() => archive.mutateAsync({ slug: c.slug, archived: true })}
                done={t("core.classic.office.company_deleted")}
              />
            )}
          </>
        )}
      />
    </Screen>
  );
}

interface Values {
  name: string;
  registration_no: string;
  tax_id: string;
  currency: string;
  email: string;
  phone: string;
  address: string;
  website: string;
  fiscal_start: string;
}

const BLANK: Values = {
  name: "",
  registration_no: "",
  tax_id: "",
  currency: "IRT",
  email: "",
  phone: "",
  address: "",
  website: "",
  fiscal_start: "",
};

function Fields({
  values,
  set,
  tried,
  lockCurrency,
}: {
  values: Values;
  set: (patch: Partial<Values>) => void;
  tried: boolean;
  lockCurrency?: boolean;
}) {
  const t = useT();
  const fmt = useFormat();
  const areaId = useId();
  const currencies = [...new Set([values.currency, "IRT", "USD"])].map((c) => ({ value: c, label: fmt.currency(c) }));
  return (
    <>
      <TextField
        label={t("core.classic.office.account_name")}
        value={values.name}
        onChange={(name) => set({ name })}
        error={tried && !values.name.trim() ? t("core.classic.office.required") : undefined}
        required
      />
      <Pair>
        <TextField
          label={t("core.classic.office.registration_no")}
          value={values.registration_no}
          onChange={(registration_no) => set({ registration_no })}
        />
        <TextField
          label={t("core.classic.office.tax_id")}
          value={values.tax_id}
          onChange={(tax_id) => set({ tax_id })}
        />
      </Pair>
      {lockCurrency ? (
        <TextField
          label={t("core.classic.currency")}
          value={fmt.currency(values.currency)}
          onChange={(currency) => set({ currency })}
          hint={t("core.classic.office.currency_locked")}
          disabled
        />
      ) : (
        <SelectField
          label={t("core.classic.currency")}
          value={values.currency}
          onChange={(currency) => set({ currency })}
          options={currencies}
          required
        />
      )}
      <Pair>
        <TextField
          label={t("core.classic.email")}
          value={values.email}
          onChange={(email) => set({ email })}
          error={badEmail(values.email) ? t("core.classic.office.bad_email") : undefined}
          dir="ltr"
        />
        <TextField
          label={t("core.classic.phone")}
          value={values.phone}
          onChange={(phone) => set({ phone })}
          dir="ltr"
        />
      </Pair>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={areaId} className="text-small font-medium">
          {t("core.classic.address")}
        </label>
        <Textarea id={areaId} rows={3} value={values.address} onChange={(e) => set({ address: e.target.value })} />
      </div>
      <TextField
        label={t("core.classic.office.website")}
        value={values.website}
        onChange={(website) => set({ website })}
        error={badWebsite(values.website) ? t("core.classic.office.bad_website") : undefined}
        dir="ltr"
      />
    </>
  );
}

const valid = (v: Values) => v.name.trim() !== "" && !badEmail(v.email) && !badWebsite(v.website);

export function ClassicCompanyNew() {
  const t = useT();
  const locale = useLocale();
  const calendar = useCalendar();
  const navigate = useNavigate();
  const toast = useToast();
  const errorText = useErrorText();
  const create = useCoreMutation("core.company.create");
  const [values, setValues] = useState(BLANK);
  const [start, setStart] = useState("");
  const [tried, setTried] = useState(false);
  const set = (patch: Partial<Values>) => setValues((v) => ({ ...v, ...patch }));
  return (
    <FormPage
      title={t("core.classic.office.company_new")}
      submitLabel={t("core.classic.office.company_create")}
      cancelTo={LIST}
      pending={create.isPending}
      testId="classic-company-new"
      onSubmit={() => {
        setTried(true);
        if (!valid(values)) return;
        create.mutate(
          // the server keeps the day and month the year turns over on
          { ...values, name: values.name.trim(), ...(start ? { fiscal_start: start.slice(5) } : {}) },
          {
            onSuccess: () => {
              toast.add({ title: t("core.classic.office.company_created"), type: "success" });
              void navigate({ to: LIST });
            },
            onError: (e) => toast.add({ title: errorText(e), type: "error" }),
          },
        );
      }}
    >
      <Fields values={values} set={set} tried={tried} />
      <div className="flex flex-col gap-1.5">
        <span className="text-small font-medium">{t("core.classic.office.fiscal_start")}</span>
        <DateBox
          key={`${locale}-${calendar}`}
          value={start}
          onChange={setStart}
          aria-label={t("core.classic.office.fiscal_start")}
        />
      </div>
    </FormPage>
  );
}

/** Only the open company's own record can be read and changed; the others show what the list knows. */
function useCompany() {
  const slug = (useParams({ strict: false }) as { slug?: string }).slug;
  const list = useCoreQuery("core.company.list", {});
  const row = list.data?.find((c) => c.slug === slug && !c.archived);
  const settings = useCoreQuery("core.settings.get", {}, Boolean(row?.current)).data;
  return { row, query: list, settings: row?.current ? settings : undefined };
}

export function ClassicCompanyView() {
  const t = useT();
  const fmt = useFormat();
  const open = useOpen();
  const { row, query, settings } = useCompany();
  const counts = useCoreQuery(
    "core.dashboard.shop",
    { from: "2000-01-01", to: "2099-12-31", prev_from: "2000-01-01", prev_to: "2099-12-31" } as never,
    Boolean(row?.current),
  ).data?.counts;
  if (!row) return <Missing query={query} back={LIST} />;
  const company = settings?.company;
  const facts: [string, string | undefined][] = [
    [t("core.classic.office.account_name_col"), company?.name ?? row.name],
    [t("core.classic.office.registration_no"), company?.registration_number],
    [t("core.classic.office.tax_id"), company?.tax_id],
    [t("core.classic.currency"), settings ? fmt.currency(settings.profile.currency) : undefined],
    [t("core.classic.email"), company?.email ?? row.email],
    [t("core.classic.phone"), company?.phone ?? row.phone],
    [t("core.classic.office.website"), company?.website],
    [t("core.classic.office.fiscal_start"), company?.fiscal_year_start && fmt.digits(company.fiscal_year_start)],
    [t("core.classic.status"), t(row.status === "archived" ? "core.classic.inactive" : "core.classic.active")],
    ...(company?.address ? [[t("core.classic.address"), company.address] as [string, string]] : []),
  ];
  const stats: [string, number | undefined][] = [
    [t("core.classic.office.invoices"), counts?.invoices],
    [t("core.classic.office.customers"), counts?.customers],
    [t("core.classic.office.banks"), counts?.accounts],
    [t("core.classic.office.goods_all"), counts?.items],
    [t("core.classic.office.warehouses"), counts?.warehouses],
  ];
  return (
    <Screen
      title={row.name}
      description={t("core.classic.office.company_view_hint")}
      wide={false}
      testId="classic-company-view"
      actions={
        <>
          {row.current ? (
            <>
              <StatusChip tone="info">{t("core.classic.office.current_company")}</StatusChip>
              <LinkButton to={`${LIST}/${row.slug}/edit`} primary>
                {t("core.classic.edit")}
              </LinkButton>
            </>
          ) : (
            <Button onClick={() => open(row.slug)}>{t("core.classic.office.company_pick")}</Button>
          )}
          <LinkButton to={LIST}>{t("core.classic.back")}</LinkButton>
        </>
      }
    >
      <Panel title={t("core.classic.office.account_info")}>
        <dl className="grid gap-3 sm:grid-cols-2">
          {facts.map(([label, value]) => (
            <div key={label}>
              <dt className="text-small text-muted-foreground">{label}</dt>
              <dd>{value || "-"}</dd>
            </div>
          ))}
        </dl>
      </Panel>
      {counts ? (
        <Panel title={t("core.classic.office.stats")}>
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            {stats.map(([label, value]) => (
              <div key={label}>
                <dt className="text-small text-muted-foreground">{label}</dt>
                <dd className="text-title tabular-nums">{fmt.number(String(value ?? 0))}</dd>
              </div>
            ))}
          </dl>
          <div className="mt-3 flex flex-wrap gap-2">
            <LinkButton to="/items">{t("core.classic.office.goods_all")}</LinkButton>
            <LinkButton to="/warehouses">{t("core.classic.office.warehouses")}</LinkButton>
            <LinkButton to="/stock">{t("core.classic.stock")}</LinkButton>
          </div>
        </Panel>
      ) : null}
      <p className="text-small text-muted-foreground">
        <CompanyLine />
      </p>
    </Screen>
  );
}

function EditForm({
  settings,
  slug,
}: {
  settings: NonNullable<ReturnType<typeof useCompany>["settings"]>;
  slug: string;
}) {
  const t = useT();
  const navigate = useNavigate();
  const toast = useToast();
  const errorText = useErrorText();
  const save = useCoreMutation("core.settings.save");
  const { company, profile } = settings;
  const [values, setValues] = useState<Values>({
    name: company.name,
    registration_no: company.registration_number ?? "",
    tax_id: company.tax_id,
    currency: profile.currency,
    email: company.email ?? "",
    phone: company.phone,
    address: company.address,
    website: company.website ?? "",
    fiscal_start: company.fiscal_year_start ?? "",
  });
  const [tried, setTried] = useState(false);
  const set = (patch: Partial<Values>) => setValues((v) => ({ ...v, ...patch }));
  const badStart = !isMonthDay(values.fiscal_start);
  const submit = async () => {
    setTried(true);
    if (!valid(values) || badStart) return;
    const { name, registration_no, tax_id, email, phone, address, website, currency } = values;
    const typed = {
      tax_id,
      email,
      phone,
      address,
      website,
      registration_number: registration_no,
      fiscal_year_start: values.fiscal_start,
    };
    try {
      await save.mutateAsync({ section: "company", value: { ...company, ...typed, name: name.trim() } });
      if (currency !== profile.currency)
        await save.mutateAsync({ section: "profile", value: { ...profile, currency } });
      toast.add({ title: t("core.classic.office.company_saved"), type: "success" });
      void navigate({ to: LIST });
    } catch (e) {
      toast.add({ title: errorText(e), type: "error" });
    }
  };
  return (
    <FormPage
      title={t("core.classic.office.company_edit")}
      submitLabel={t("core.classic.save_changes")}
      cancelTo={`${LIST}/${slug}`}
      pending={save.isPending}
      onSubmit={() => void submit()}
      testId="classic-company-edit"
    >
      <Fields values={values} set={set} tried={tried} lockCurrency={profile.currency_locked} />
      <TextField
        label={t("core.settings.company.fiscal_year_start")}
        value={values.fiscal_start}
        onChange={(fiscal_start) => set({ fiscal_start })}
        error={badStart ? t("core.settings.company.fiscal_year_bad") : undefined}
        dir="ltr"
      />
    </FormPage>
  );
}

export function ClassicCompanyEdit() {
  const { row, query, settings } = useCompany();
  if (!row) return <Missing query={query} back={LIST} />;
  if (!row.current) return <Missing query={{ isPending: false, error: null }} back={LIST} />;
  return settings ? <EditForm key={row.slug} settings={settings} slug={row.slug} /> : null;
}
