import { type Invoice, intStr, type PrintSettings, type Settings } from "@sarbast/client-core";
import { useT } from "@sarbast/i18n";
import { Button, hashPrintLock, Input, localToday, Switch, Textarea, useToast } from "@sarbast/ui-kit";
import { Link } from "@tanstack/react-router";
import { useId, useState } from "react";
import { useCoreMutation, useErrorText } from "../lib";
import { Panel, SelectField } from "../ui";
import { PaperFrame } from "./frame";
import { ShopInvoiceView } from "./invoice";

type Part = Extract<
  keyof PrintSettings,
  `show_${string}` | "auto_print" | "auto_print_invoices" | "auto_print_receipts"
>;

/** The switches, grouped the way the paper reads from top to bottom, then what happens after saving. */
const GROUPS = [
  { id: "seller", parts: ["show_logo", "show_address", "show_phone", "show_tax_id"] },
  {
    id: "invoice",
    parts: [
      "show_buyer_contact",
      "show_item_code",
      "show_unit",
      "show_discount",
      "show_tax",
      "show_words",
      "show_payments",
      "show_balance",
      "show_notes",
      "show_reference",
    ],
  },
  { id: "bottom", parts: ["show_signatures", "show_stamp", "show_page_numbers"] },
  { id: "auto", parts: ["auto_print", "auto_print_invoices", "auto_print_receipts"] },
] as const satisfies readonly { id: string; parts: readonly Part[] }[];

/** Off unless the owner turns them on. */
const OFF_BY_DEFAULT: readonly Part[] = ["show_balance", "auto_print"];
const PAPERS = ["A4", "A5", "80mm"] as const;
const FOOTER_MAX = 2000;

/** "Printed papers": what the shop's invoices and receipts show, with the result beside it. */
export function PapersSection({ settings }: { settings: Settings }) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const save = useCoreMutation("core.settings.save");
  const [v, setV] = useState<PrintSettings>(settings.print);
  const [pin, setPin] = useState("");
  const headerId = useId();
  const footerId = useId();
  const pinId = useId();
  const dirty = JSON.stringify(v) !== JSON.stringify(settings.print) || pin !== "";
  const set = (patch: Partial<PrintSettings>) => setV((s) => ({ ...s, ...patch }));
  const store = async () => {
    const lock = pin ? await hashPrintLock(pin) : v.lock;
    try {
      await save.mutateAsync({ section: "print", value: { ...v, lock } });
      setPin("");
      toast.add({ title: t("core.settings.saved_toast"), type: "success" });
    } catch (e) {
      toast.add({ title: errorText(e), type: "error" });
    }
  };
  return (
    <Panel title={t("core.papers.title")} testId="papers-settings">
      <p className="text-small text-muted-foreground">{t("core.papers.hint")}</p>
      <div className="grid items-start gap-4 xl:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-4">
          <div className="grid grid-cols-2 gap-3">
            <SelectField
              label={t("core.print.paper")}
              value={v.paper}
              onChange={(p) => set({ paper: PAPERS.find((x) => x === p) ?? "A4" })}
              options={PAPERS.map((p) => ({ value: p, label: p }))}
              testId="print-paper"
            />
            <SelectField
              label={t("core.print.copies")}
              value={String(v.copies)}
              onChange={(n) => set({ copies: Number(n) })}
              options={["1", "2", "3", "4", "5"].map((n) => ({ value: n, label: n }))}
            />
          </div>
          <p className="text-caption text-muted-foreground">
            {t("core.papers.identity_hint")}{" "}
            <Link to="/settings/$section" params={{ section: "company" }} className="underline">
              {t("core.settings.section.company")}
            </Link>
          </p>
          {GROUPS.map((g) => (
            <fieldset key={g.id} className="flex flex-col">
              <legend className="mb-1 text-small font-semibold">{t(`core.papers.group.${g.id}`)}</legend>
              <div className="grid gap-x-4 md:grid-cols-2">
                {g.parts.map((k) => (
                  <label
                    key={k}
                    className="flex min-h-11 items-center justify-between gap-3 border-b text-small md:min-h-9"
                  >
                    {t(`core.papers.part.${k}`)}
                    <Switch
                      checked={v[k] ?? !OFF_BY_DEFAULT.includes(k)}
                      onCheckedChange={(on) => set({ [k]: on })}
                      data-testid={`paper-${k}`}
                    />
                  </label>
                ))}
              </div>
            </fieldset>
          ))}
          <label className="flex flex-col gap-1 text-small" htmlFor={headerId}>
            {t("core.settings.print.header_note")}
            <Textarea
              id={headerId}
              dir="auto"
              maxLength={200}
              value={v.header_note}
              onChange={(e) => set({ header_note: e.target.value })}
            />
          </label>
          <label className="flex flex-col gap-1 text-small" htmlFor={footerId}>
            {t("core.settings.print.footer_note")}
            <Textarea
              id={footerId}
              dir="auto"
              maxLength={FOOTER_MAX}
              value={v.footer_note}
              onChange={(e) => set({ footer_note: e.target.value })}
              data-testid="print-footer-note"
            />
          </label>
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1 text-small" htmlFor={pinId}>
              {t("core.settings.print.lock")}
              <Input
                id={pinId}
                type="password"
                autoComplete="new-password"
                maxLength={40}
                value={pin}
                placeholder={v.lock ? "••••••" : ""}
                onChange={(e) => setPin(e.target.value)}
                data-testid="print-lock"
              />
              <span className="text-caption text-muted-foreground">{t("core.settings.print.lock_hint")}</span>
            </label>
            {v.lock ? (
              <Button variant="outline" onClick={() => set({ lock: "" })}>
                {t("core.settings.print.lock_remove")}
              </Button>
            ) : null}
          </div>
        </div>
        <div className="flex min-w-0 flex-col gap-2 rounded-lg bg-muted/40 p-3 xl:sticky xl:top-3">
          <h3 className="text-small font-semibold">{t("core.papers.preview")}</h3>
          <Preview settings={settings} layout={v} />
        </div>
      </div>
      <div className="sticky bottom-0 flex justify-end bg-card py-2">
        <Button onClick={() => void store()} disabled={save.isPending || !dirty} data-testid="settings-save">
          {t("core.common.save")}
        </Button>
      </div>
    </Panel>
  );
}

/** A made-up sale on the company's own letterhead, so every switch shows its effect. */
function Preview({ settings, layout }: { settings: Settings; layout: PrintSettings }) {
  const t = useT();
  const unit = settings.profile.currency;
  const money = (n: string) => ({ unit, minor: intStr(n) });
  const today = localToday() as Invoice["date"];
  const line = (
    id: string,
    name: string,
    qty: string,
    price: string,
    discount: string,
    tax: string,
    total: string,
  ) => ({
    item_id: id,
    item_name: name,
    unit: "piece" as const,
    qty: qty as Invoice["lines"][number]["qty"],
    unit_price: money(price),
    discount: money(discount),
    tax: money(tax),
    total: money(total),
  });
  const sample: Invoice = {
    id: "sample",
    number: "S-000123",
    kind: "sale",
    date: today,
    due_date: today,
    party_id: "sample",
    party_name: t("core.papers.sample.buyer"),
    status: "posted",
    pay_status: "partial",
    lines: [
      line("a", t("core.papers.sample.item_one"), "2", "150000", "10000", "29000", "319000"),
      line("b", t("core.papers.sample.item_two"), "1", "450000", "0", "45000", "495000"),
    ],
    subtotal: money("750000"),
    discount: money("10000"),
    tax: money("74000"),
    total: money("814000"),
    paid: money("500000"),
    notes: t("core.papers.sample.note"),
    payments: [{ id: "p", number: "R-000045", date: today, method: "cash", amount: money("500000") }],
  };
  return (
    <div data-testid="papers-preview">
      <PaperFrame paper={layout.paper}>
        <ShopInvoiceView
          invoice={sample}
          company={settings.company}
          layout={layout}
          buyer={{
            name: sample.party_name,
            phone: "09350000001",
            address: t("core.papers.sample.address"),
            city: "",
            balance: money("1314000"),
          }}
          items={
            new Map([
              ["a", { code: "1001", unit: "piece" }],
              ["b", { code: "1002", unit: "piece" }],
            ])
          }
        />
      </PaperFrame>
    </div>
  );
}
