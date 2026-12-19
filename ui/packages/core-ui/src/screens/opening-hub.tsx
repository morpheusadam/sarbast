import { baseUnit, isMessageKey, useT } from "@sarbast/i18n";
import { useModules } from "@sarbast/sdk";
import { Button } from "@sarbast/ui-kit";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useCoreQuery } from "../lib";
import { Panel, SelectField } from "../ui";

interface HubRow {
  order: number;
  labelKey: string;
  /** "here" scrolls to the posting lines below. */
  add: string;
  list: string;
  search?: Record<string, string>;
  withMetal?: boolean;
}

/** Rows of the old «opening document» dialog the core owns; a module adds its own by number. */
const CORE_ROWS: readonly HubRow[] = [
  { order: 4, labelKey: "core.opening.hub.row.4", add: "here", list: "/money" },
  { order: 5, labelKey: "core.opening.hub.row.5", add: "/cheques", list: "/cheques" },
  { order: 6, labelKey: "core.opening.hub.row.6", add: "/accounts", list: "/accounts" },
  { order: 7, labelKey: "core.opening.hub.row.7", add: "/cheques", list: "/cheques" },
  { order: 10, labelKey: "core.opening.hub.row.10", add: "/items", list: "/stock", search: { new: "1" } },
];

/** The ten opening-balance entries (cash, cheques, banks, goods, and the metal ones a module adds), each with add and list. */
export function OpeningHub({ unit, onUnit }: { unit: string; onUnit: (u: string) => void }) {
  const t = useT();
  const navigate = useNavigate();
  const modules = useModules().enabled;
  const [metal, setMetal] = useState("gold");
  const header = modules.find((m) => m.openingHeader)?.openingHeader;
  const currencies = useCoreQuery("core.currency.list", {}).data ?? [];
  const rows: HubRow[] = [
    ...CORE_ROWS,
    ...modules.flatMap((m) =>
      (m.openingRows ?? []).map((r) => ({
        order: r.order,
        labelKey: r.labelKey,
        add: r.addPath,
        list: r.listPath,
        withMetal: r.withMetal,
      })),
    ),
  ].sort((a, b) => a.order - b.order);
  const go = (to: string, row: HubRow, search?: Record<string, string>) =>
    void navigate({ to, search: { ...search, ...(row.withMetal ? { metal } : {}) } as never });
  const add = (row: HubRow) =>
    row.add === "here"
      ? document.getElementById("opening-lines")?.scrollIntoView({ behavior: "smooth", block: "start" })
      : go(row.add, row, row.search);
  const units = currencies.filter((c) => c.active).map((c) => c.code);
  return (
    <Panel testId="opening-hub">
      <div
        className="grid gap-4"
        onKeyDown={(e) => {
          if (e.key === "Escape") void navigate({ to: "/" });
        }}
      >
        <div className="grid gap-4 md:grid-cols-3">
          {header ? <HeaderSlot Header={header} metal={metal} onMetal={setMetal} /> : null}
          <SelectField
            label={t("core.opening.hub.currency")}
            value={unit}
            onChange={onUnit}
            options={(units.length ? units : [baseUnit()]).map((u) => ({ value: u, label: u }))}
            testId="opening-hub-currency"
          />
        </div>
        <ol className="grid gap-2">
          {rows.map((r) => (
            <li
              key={`${r.order}-${r.labelKey}`}
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border p-2"
              data-testid={`opening-hub-row-${r.order}`}
            >
              <span className="text-small font-medium">
                {r.order}. {isMessageKey(r.labelKey) ? t(r.labelKey) : r.labelKey}
              </span>
              <span className="flex gap-2">
                <Button type="button" size="sm" onClick={() => add(r)}>
                  {t("core.opening.hub.add")}
                </Button>
                <Button type="button" size="sm" variant="outline" onClick={() => go(r.list, r)}>
                  {t("core.opening.hub.list")}
                </Button>
              </span>
            </li>
          ))}
        </ol>
        <div className="flex justify-end">
          <Button
            type="button"
            variant="ghost"
            onClick={() => void navigate({ to: "/" })}
            data-testid="opening-hub-exit"
            aria-keyshortcuts="Escape"
          >
            {t("core.opening.hub.exit")}
          </Button>
        </div>
      </div>
    </Panel>
  );
}

function HeaderSlot({
  Header,
  metal,
  onMetal,
}: {
  Header: React.ComponentType<{ metal: string; onMetal: (v: string) => void }>;
  metal: string;
  onMetal: (v: string) => void;
}) {
  return <Header metal={metal} onMetal={onMetal} />;
}
