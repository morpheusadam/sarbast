import { type MessageKey, useT } from "@sarbast/i18n";
import { Button, Input, NativeSelect } from "@sarbast/ui-kit";
import { ArrowDown, ArrowUp, GripVertical, Plus, X } from "lucide-react";
import { useId, useState } from "react";
import {
  addLiveRate,
  type CatalogEntry,
  catalogEntry,
  defaultLiveRates,
  hasLiveRate,
  type LiveRateItem,
  moveLiveRate,
  removeLiveRate,
  searchCatalog,
  setLiveRateDecimals,
  setLiveRateSource,
  FIAT_SOURCES,
  serializeLiveRates,
  useLiveRates,
} from "../home/live-rates";
import { useCoreQuery, useDynamicT } from "../lib";
import { useShop } from "../shop";

/** Settings > Price sources: the ordered list of live rates shown on Home and offered as document currencies. */
export function LiveRatesPanel() {
  const t = useT();
  const dt = useDynamicT();
  const [items, setItems] = useLiveRates();
  const profile = useCoreQuery("core.settings.get", {}).data?.profile;
  const [query, setQuery] = useState("");
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const searchId = useId();
  const nameOf = (e: Pick<CatalogEntry, "nameKey">) => dt(e.nameKey);
  const shop = useShop();
  const offered = (kind: LiveRateItem["kind"]) => !shop || kind === "fiat";
  const results = searchCatalog(query, (e) => nameOf(e)).filter(
    (e) => offered(e.kind) && !hasLiveRate(items, e.kind, e.code),
  );
  const label = (i: LiveRateItem) => {
    const e = catalogEntry(i.kind, i.code);
    return e ? nameOf(e) : i.code;
  };
  const isDefault =
    serializeLiveRates(items) === serializeLiveRates(defaultLiveRates(profile).filter((i) => offered(i.kind)));
  return (
    <div className="flex flex-col gap-3 rounded-lg border p-3" data-testid="live-rates">
      <h3 className="text-small font-semibold">{t("core.settings.live_rates.title")}</h3>
      <p className="text-caption text-muted-foreground">
        {t(shop ? "core.shop.live_rates_hint" : "core.settings.live_rates.hint")}
      </p>
      <ol
        className="flex flex-col divide-y rounded-md border"
        data-testid="live-rates-list"
        aria-label={t("core.settings.live_rates.title")}
      >
        {items.length === 0 ? (
          <li className="p-2 text-caption text-muted-foreground">{t("core.settings.live_rates.empty")}</li>
        ) : null}
        {items.map((i, idx) => (
          <li
            key={`${i.kind}:${i.code}`}
            className={`flex items-center gap-2 p-1.5${shop ? " flex-wrap md:flex-nowrap" : ""}`}
            draggable
            data-testid={`live-rate-${i.kind}-${i.code}`}
            onDragStart={() => setDragFrom(idx)}
            onDragOver={(e) => e.preventDefault()}
            onDrop={() => {
              if (dragFrom !== null) setItems(moveLiveRate(items, dragFrom, idx));
              setDragFrom(null);
            }}
            onDragEnd={() => setDragFrom(null)}
          >
            <GripVertical className="size-4 shrink-0 cursor-grab text-muted-foreground" aria-hidden />
            <span
              dir="ltr"
              className="inline-flex h-7 min-w-14 items-center justify-center rounded-md bg-primary/10 px-2 text-caption font-semibold text-primary"
            >
              {i.code}
            </span>
            <span className="min-w-0 flex-1 truncate text-body">{label(i)}</span>
            {shop ? null : (
              <span className="text-caption text-muted-foreground">
                {t(`core.settings.live_rates.kind.${i.kind}` as MessageKey)}
              </span>
            )}
            {i.kind === "fiat" ? (
              <div className={shop ? "order-last w-full md:order-none md:w-36" : "w-36"}>
                <NativeSelect
                  aria-label={t("core.settings.live_rates.source")}
                  data-testid={`live-rate-source-${i.kind}-${i.code}`}
                  className="h-8 text-caption"
                  value={i.source ?? ""}
                  onChange={(e) => setItems(setLiveRateSource(items, i.kind, i.code, e.target.value || undefined))}
                >
                  <option value="">{t("core.settings.live_rates.source_default")}</option>
                  {FIAT_SOURCES.map((s) => (
                    <option key={s} value={s}>
                      {t(`core.fx.source_${s}` as MessageKey)}
                    </option>
                  ))}
                </NativeSelect>
              </div>
            ) : null}
            {/* the decimals only shape the prices on the home page, which a shop does not show */}
            {shop ? null : (
              <Input
                aria-label={t("core.settings.live_rates.decimals")}
                data-testid={`live-rate-decimals-${i.kind}-${i.code}`}
                type="number"
                min={0}
                max={8}
                dir="ltr"
                className="h-8 w-16 text-end"
                value={i.decimals ?? catalogEntry(i.kind, i.code)?.decimals ?? 2}
                onChange={(e) => {
                  const n = Number(e.target.value);
                  setItems(
                    setLiveRateDecimals(items, i.kind, i.code, Number.isInteger(n) && n >= 0 && n <= 8 ? n : undefined),
                  );
                }}
              />
            )}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={idx === 0}
              aria-label={t("core.settings.live_rates.move_up")}
              onClick={() => setItems(moveLiveRate(items, idx, idx - 1))}
            >
              <ArrowUp className="size-4" aria-hidden />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={idx === items.length - 1}
              aria-label={t("core.settings.live_rates.move_down")}
              onClick={() => setItems(moveLiveRate(items, idx, idx + 1))}
            >
              <ArrowDown className="size-4" aria-hidden />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label={t("core.settings.live_rates.remove")}
              data-testid={`live-rate-remove-${i.kind}-${i.code}`}
              onClick={() => setItems(removeLiveRate(items, i.kind, i.code))}
            >
              <X className="size-4" aria-hidden />
            </Button>
          </li>
        ))}
      </ol>
      <div className="flex flex-col gap-2">
        <label htmlFor={searchId} className="text-small">
          {t("core.settings.live_rates.search")}
        </label>
        <Input
          id={searchId}
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          example={t(shop ? "core.shop.live_rates_search" : "core.settings.live_rates.search_example")}
          data-testid="live-rates-search"
        />
        <ul
          className="flex max-h-48 flex-col divide-y overflow-auto rounded-md border"
          data-testid="live-rates-results"
        >
          {results.length === 0 ? (
            <li className="p-2 text-caption text-muted-foreground">{t("core.settings.live_rates.no_results")}</li>
          ) : null}
          {results.map((e) => (
            <li key={`${e.kind}:${e.code}`} className="flex items-center gap-2 p-1.5">
              <span
                dir="ltr"
                className="inline-flex h-7 min-w-14 items-center justify-center rounded-md bg-muted px-2 text-caption font-semibold"
              >
                {e.code}
              </span>
              <span className="min-w-0 flex-1 truncate text-body">{nameOf(e)}</span>
              {shop ? null : (
                <span className="text-caption text-muted-foreground">
                  {t(`core.settings.live_rates.kind.${e.kind}` as MessageKey)}
                </span>
              )}
              <Button
                type="button"
                variant="outline"
                size="sm"
                aria-label={`${t("core.settings.live_rates.add")}: ${e.code}`}
                data-testid={`live-rate-add-${e.kind}-${e.code}`}
                onClick={() => setItems(addLiveRate(items, e))}
              >
                <Plus className="size-4" aria-hidden />
                {t("core.settings.live_rates.add")}
              </Button>
            </li>
          ))}
        </ul>
      </div>
      <div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={isDefault}
          onClick={() => setItems(defaultLiveRates(profile))}
        >
          {t("core.settings.live_rates.reset")}
        </Button>
      </div>
      <p className="text-caption text-muted-foreground">{t("core.settings.live_rates.note")}</p>
    </div>
  );
}
