import { capQuery, staffReach, useCoreClient } from "@sarbast/client-core";
import { dirOf, useFormat, useLocale, useT } from "@sarbast/i18n";
import { Button, Input, matchesText } from "@sarbast/ui-kit";
import { useQuery } from "@tanstack/react-query";
import { X } from "lucide-react";
import { useEffect, useState } from "react";
import { useOverlay } from "./overlays";
import { useStaffRoles } from "./staff";

/**
 * RD-2: Ctrl+. side reference. A non-modal pane beside the entry form, so the party balance and its last
 * documents can be read while a voucher is typed. It never blocks the page behind it.
 */
export function ReferencePane() {
  const t = useT();
  const fmt = useFormat();
  const locale = useLocale();
  const client = useCoreClient();
  // the look-up pane reads every contact and every stock move: it is not part of a staff job
  const staff = useStaffRoles((s) => staffReach(s.roles) !== null);
  const open = useOverlay((s) => s.open === "reference") && !staff;
  const close = useOverlay((s) => s.close);
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const q = query.trim();
  const parties = useQuery({ ...capQuery(client, "core.party.list", { kind: "all" }), enabled: open });
  const [pickedItem, setPickedItem] = useState<string | null>(null);
  const items = useQuery({ ...capQuery(client, "core.item.list", {}), enabled: open });
  const moves = useQuery({ ...capQuery(client, "core.stock.moves", {}), enabled: open && pickedItem !== null });
  const statement = useQuery({
    ...capQuery(client, "core.party.statement", { id: picked ?? "" }),
    enabled: open && picked !== null,
  });
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, close]);
  if (!open) return null;

  const hits = q
    ? (parties.data ?? []).filter((p) => matchesText(`${p.name} ${p.code} ${p.phone ?? ""}`, q)).slice(0, 6)
    : [];
  const lines = (statement.data?.lines ?? []).slice(-8).reverse();
  const last = statement.data?.lines.at(-1);
  const itemHits = q
    ? (items.data ?? []).filter((i) => matchesText(`${i.name} ${i.code} ${i.barcode}`, q)).slice(0, 6)
    : [];
  const item = (items.data ?? []).find((i) => i.id === pickedItem);
  const itemMoves = (moves.data ?? [])
    .filter((m) => m.item_id === pickedItem)
    .slice(-8)
    .reverse();
  const nothingPicked = picked === null && pickedItem === null;

  return (
    <aside
      dir={dirOf(locale)}
      aria-label={t("shell.ref.title")}
      data-testid="reference-pane"
      className="fixed inset-y-0 end-0 z-40 flex w-full flex-col gap-3 border-s bg-background p-4 shadow-lg md:w-80"
    >
      <header className="flex items-center justify-between gap-2">
        <h2 className="text-h3 font-semibold">{t("shell.ref.title")}</h2>
        <Button type="button" variant="ghost" size="icon" aria-label={t("kit.close")} onClick={close}>
          <X aria-hidden />
        </Button>
      </header>
      <Input
        autoFocus
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setPicked(null);
          setPickedItem(null);
        }}
        placeholder={t("shell.ref.search_any")}
        aria-label={t("shell.ref.search_any")}
        data-testid="reference-search"
      />
      {hits.length > 0 && nothingPicked ? (
        <ul className="flex flex-col gap-1">
          {hits.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                className="w-full rounded px-2 py-1 text-start hover:bg-muted"
                onClick={() => setPicked(p.id)}
                data-testid="reference-hit"
              >
                {p.name}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {itemHits.length > 0 && nothingPicked ? (
        <ul className="flex flex-col gap-1">
          {itemHits.map((i) => (
            <li key={i.id}>
              <button
                type="button"
                className="w-full rounded px-2 py-1 text-start hover:bg-muted"
                onClick={() => setPickedItem(i.id)}
                data-testid="reference-item-hit"
              >
                {i.name}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {q && hits.length === 0 && itemHits.length === 0 && nothingPicked ? (
        <p className="text-small text-muted-foreground">{t("shell.ref.empty")}</p>
      ) : null}
      {statement.data ? (
        <section className="flex flex-col gap-2" data-testid="reference-statement">
          <h3 className="font-medium">{statement.data.party.name}</h3>
          <p className="text-small text-muted-foreground">
            {t("shell.ref.balance")}:{" "}
            <span className="font-medium tabular-nums text-foreground" data-testid="reference-balance">
              {fmt.money(last ? last.balance : statement.data.opening)}
            </span>
          </p>
          <ul className="flex flex-col gap-1 text-small">
            {lines.map((l) => (
              <li key={`${l.doc_id}-${l.date}`} className="flex justify-between gap-2 tabular-nums">
                <span>
                  {l.doc_no} · {l.date}
                </span>
                <span>{fmt.money(l.balance)}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {item ? (
        <section className="flex flex-col gap-2" data-testid="reference-item">
          <h3 className="font-medium">{item.name}</h3>
          <p className="text-small text-muted-foreground">
            {t("shell.ref.on_hand")}:{" "}
            <span className="font-medium tabular-nums text-foreground" data-testid="reference-on-hand">
              {item.on_hand}
            </span>
          </p>
          <ul className="flex flex-col gap-1 text-small">
            {itemMoves.map((m) => (
              <li key={m.id} className="flex justify-between gap-2 tabular-nums">
                <span>
                  {m.doc_no} · {m.date}
                </span>
                <span>{m.qty}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </aside>
  );
}
