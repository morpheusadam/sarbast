import type { Karat } from "@sarbast/client-gold";
import { capQuery, useCoreClient } from "@sarbast/client-core";
import {
  Button,
  Checkbox,
  Label,
  QueryState,
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@sarbast/ui-kit";
import { useQuery } from "@tanstack/react-query";
import { Check, Printer } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { useGoldErrorText, useGoldFormat, useGoldQuery, useGoldT } from "./lib";
import { Panel, SelectField } from "./ui";
import { breakdown, type Head, moneyHeads, weightHeads } from "./tafkik-math";

/** Tahesab «تفکیک و راس حساب»: balance heads by weight and money, and the breakdown by sub-account. */
export function BalanceHeadsReport() {
  const t = useGoldT();
  const g = useGoldFormat();
  const errorText = useGoldErrorText();
  const checkId = useId();
  const weights = useGoldQuery("gold.party.balances", {});
  const parties = useQuery(capQuery(useCoreClient(), "core.party.list", { kind: "all" }));
  const [unit, setUnit] = useState("");
  const [applied, setApplied] = useState("");
  const [hideZero, setHideZero] = useState(true);
  const [netOnly, setNetOnly] = useState(false);

  const plist = useMemo(() => parties.data ?? [], [parties.data]);
  const wlist = useMemo(() => weights.data ?? [], [weights.data]);
  const units = useMemo(() => [...new Set(plist.map((p) => p.balance.unit))].sort(), [plist]);
  const wHeads = useMemo(() => weightHeads(wlist), [wlist]);
  const mHeads = useMemo(() => moneyHeads(plist, applied), [plist, applied]);
  const rows = useMemo(() => breakdown(plist, wlist, { hideZero, unit: applied }), [plist, wlist, hideZero, applied]);
  const pending = weights.isPending || parties.isPending;
  const error = weights.error ?? parties.error;

  const headTable = (
    heads: Head<string | number>[],
    label: (k: string | number) => string,
    show: (v: string, k: string | number) => string,
  ) => (
    <Table data-testid="heads-table">
      <TableHeader>
        <TableRow>
          <TableHead>{t("gold.heads.head")}</TableHead>
          {netOnly ? null : <TableHead className="text-end">{t("gold.heads.owed")}</TableHead>}
          {netOnly ? null : <TableHead className="text-end">{t("gold.heads.owe")}</TableHead>}
          <TableHead className="text-end">{t("gold.heads.net")}</TableHead>
          <TableHead className="text-end">{t("gold.heads.parties")}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {heads.map((h) => (
          <TableRow key={String(h.key)}>
            <TableCell className="font-medium">{label(h.key)}</TableCell>
            {netOnly ? null : <TableCell className="text-end tabular-nums">{show(h.owed, h.key)}</TableCell>}
            {netOnly ? null : <TableCell className="text-end tabular-nums">{show(h.owe, h.key)}</TableCell>}
            <TableCell className="text-end tabular-nums font-semibold">{show(h.net, h.key)}</TableCell>
            <TableCell className="text-end tabular-nums">{h.parties}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );

  return (
    <QueryState
      pending={pending}
      error={error ? errorText(error) : null}
      onRetry={() => void weights.refetch()}
      rows={6}
    >
      <Panel
        title={t("gold.heads.apply")}
        actions={
          <Button size="sm" variant="outline" onClick={() => window.print()} data-testid="heads-print">
            <Printer aria-hidden />
            {t("gold.heads.print")}
          </Button>
        }
      >
        <div className="flex flex-wrap items-end gap-3">
          <SelectField
            label={t("gold.heads.currency")}
            value={unit}
            onChange={setUnit}
            options={[
              { value: "", label: t("gold.heads.all_currencies") },
              ...units.map((u) => ({ value: u, label: u })),
            ]}
          />
          <Button size="sm" onClick={() => setApplied(unit)} data-testid="heads-apply">
            <Check aria-hidden />
            {t("gold.heads.apply_button")}
          </Button>
        </div>
        <fieldset className="flex flex-wrap gap-4">
          <legend className="text-caption text-muted-foreground">{t("gold.heads.more")}</legend>
          <span className="flex items-center gap-2">
            <Checkbox id={`${checkId}-z`} checked={hideZero} onCheckedChange={(c) => setHideZero(c === true)} />
            <Label htmlFor={`${checkId}-z`}>{t("gold.heads.hide_zero")}</Label>
          </span>
          <span className="flex items-center gap-2">
            <Checkbox id={`${checkId}-n`} checked={netOnly} onCheckedChange={(c) => setNetOnly(c === true)} />
            <Label htmlFor={`${checkId}-n`}>{t("gold.heads.net_only")}</Label>
          </span>
        </fieldset>
      </Panel>
      <Panel>
        <Tabs defaultValue="weight">
          <TabsList>
            <TabsTrigger value="weight">{t("gold.heads.tab_weight")}</TabsTrigger>
            <TabsTrigger value="money">{t("gold.heads.tab_money")}</TabsTrigger>
            <TabsTrigger value="split">{t("gold.heads.tab_split")}</TabsTrigger>
          </TabsList>
          <TabsContent value="weight">
            {headTable(
              wHeads,
              (k) => g.karat(Number(k) as Karat),
              (v) => g.grams(v),
            )}
          </TabsContent>
          <TabsContent value="money">
            {headTable(
              mHeads,
              (k) => String(k),
              (v, k) => g.amount({ unit: String(k), minor: v } as never),
            )}
          </TabsContent>
          <TabsContent value="split">
            <Table data-testid="split-table">
              <TableHeader>
                <TableRow>
                  <TableHead>{t("gold.heads.party")}</TableHead>
                  <TableHead>{t("gold.heads.tab_weight")}</TableHead>
                  <TableHead className="text-end">{t("gold.heads.tab_money")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.party_id}>
                    <TableCell className="font-medium">{r.name}</TableCell>
                    <TableCell className="tabular-nums">
                      {r.weights.map((w) => `${g.karat(w.karat as Karat)}: ${g.grams(w.weight)}`).join(" · ")}
                    </TableCell>
                    <TableCell className="text-end tabular-nums">{r.money ? g.money(r.money) : ""}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
              <TableFooter>
                <TableRow>
                  <TableCell colSpan={3}>{t("gold.heads.count", { count: rows.length })}</TableCell>
                </TableRow>
              </TableFooter>
            </Table>
          </TabsContent>
        </Tabs>
      </Panel>
    </QueryState>
  );
}
