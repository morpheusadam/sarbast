import { useT } from "@sarbast/i18n";
import { Button, Input } from "@sarbast/ui-kit";
import { Eye, EyeOff } from "lucide-react";
import { useId, useState } from "react";
import { KEY_REQUIRED, type MarketSettings } from "../market/types";
import { parsePositiveRate } from "../market/providers/fx";
import { saveMarketSettings, useMarketSettings } from "../market/use-market-settings";
import { useDynamicT } from "../lib";
import { Panel, SelectField, TextField } from "../ui";
import { LiveRatesPanel } from "./settings-live-rates";

type Tag = "free" | "free_key" | "optional_key";
type Kind = "metals" | "fx" | "crypto";

interface ProviderInfo {
  id: string;
  /** Latin brand name shown in the option. */
  name: string;
  tag: Tag;
  /** An API key is accepted but not required. */
  optionalKey?: boolean;
  url?: string;
}

const PROVIDERS: Record<Kind, readonly ProviderInfo[]> = {
  metals: [
    { id: "gold-api", name: "Gold-API", tag: "free" },
    { id: "metals-dev", name: "Metals.dev", tag: "free_key", url: "https://metals.dev" },
    { id: "metalpriceapi", name: "MetalpriceAPI", tag: "free_key", url: "https://metalpriceapi.com" },
    { id: "goldapi-io", name: "GoldAPI.io", tag: "free_key", url: "https://www.goldapi.io" },
  ],
  fx: [
    { id: "open-er-api", name: "Open ER-API", tag: "free" },
    { id: "fawaz", name: "Fawaz Currency API", tag: "free" },
    { id: "exchangerate-api", name: "ExchangeRate-API", tag: "free_key", url: "https://www.exchangerate-api.com" },
    { id: "navasan", name: "Navasan", tag: "free_key", url: "https://navasan.tech" },
  ],
  crypto: [
    { id: "binance", name: "Binance", tag: "free" },
    { id: "coingecko", name: "CoinGecko", tag: "optional_key", optionalKey: true, url: "https://www.coingecko.com/en/api" },
  ],
};

const KINDS: readonly Kind[] = ["metals", "fx", "crypto"];
const MANUAL = ["IQD", "IRR", "TRY", "AED"] as const;
const REFRESH = [30, 60, 300, 900, 0] as const;

const manualInvalid = (text: string | undefined): boolean =>
  (text ?? "").trim() !== "" && parsePositiveRate(text) === undefined;

/** Settings > Price sources: which provider feeds each live price, plus the user's own API keys. */
export function MarketSection() {
  const t = useT();
  const s = useMarketSettings();
  const update = (patch: Partial<MarketSettings>) => saveMarketSettings({ ...s, ...patch });
  return (
    <Panel title={t("core.settings.section.market")} testId="settings-market-panel">
      <p className="text-caption text-muted-foreground">{t("core.settings.market.intro")}</p>
      {KINDS.map((kind) => (
        <ProviderCard key={kind} kind={kind} settings={s} onChange={update} />
      ))}
      <LiveRatesPanel />
      {/* TODO(phase 2): fold these device-only manual rates into the company rates (Settings > Rates) and wire the
          voucher currency pickers, default cash box and default document currency to the company defaults. */}
      <div className="flex flex-col gap-3 rounded-lg border p-3" data-testid="market-manual">
        <h3 className="text-small font-semibold">{t("core.settings.market.manual.title")}</h3>
        <p className="text-caption text-muted-foreground">{t("core.settings.market.manual.hint")}</p>
        {MANUAL.map((code) => (
          <TextField
            key={code}
            label={t(`core.settings.market.manual.${code.toLowerCase() as Lowercase<typeof code>}` as const)}
            value={s.manual[code] ?? ""}
            error={manualInvalid(s.manual[code]) ? t("core.settings.market.manual.invalid") : null}
            onChange={(x) => update({ manual: { ...s.manual, [code]: x } })}
            inputMode="decimal"
            dir="ltr"
            history={false}
            testId={`market-manual-${code}`}
          />
        ))}
      </div>
      <SelectField
        label={t("core.settings.market.refresh")}
        value={String(s.refreshSeconds)}
        onChange={(x) => update({ refreshSeconds: Number(x) })}
        options={REFRESH.map((n) => ({ value: String(n), label: t(`core.settings.market.refresh.s${n}` as const) }))}
        testId="market-refresh"
      />
      <p className="text-caption text-muted-foreground">{t("core.settings.market.local_note")}</p>
    </Panel>
  );
}

function tagText(t: ReturnType<typeof useT>, tag: Tag): string {
  if (tag === "free") return t("core.settings.market.tag.free");
  if (tag === "optional_key") return t("core.settings.market.tag.free_optkey_paid");
  return `${t("core.settings.market.tag.free_key")} · ${t("core.settings.market.tag.paid")}`;
}

function ProviderCard({
  kind,
  settings,
  onChange,
}: {
  kind: Kind;
  settings: MarketSettings;
  onChange: (patch: Partial<MarketSettings>) => void;
}) {
  const t = useT();
  const dt = useDynamicT();
  const current = settings[kind];
  const info = PROVIDERS[kind].find((p) => p.id === current) ?? PROVIDERS[kind][0]!;
  const needsKey = KEY_REQUIRED.has(info.id);
  const showKey = needsKey || info.optionalKey === true;
  const key = settings.keys[info.id as keyof MarketSettings["keys"]] ?? "";
  const setKey = (x: string) => onChange({ keys: { ...settings.keys, [info.id]: x.trim() } });
  return (
    <div className="flex flex-col gap-2 rounded-lg border p-3" data-testid={`market-card-${kind}`}>
      <h3 className="text-small font-semibold">{t(`core.settings.market.${kind}` as const)}</h3>
      <SelectField
        label={t("core.settings.market.provider")}
        value={current}
        onChange={(x) => onChange({ [kind]: x } as Partial<MarketSettings>)}
        options={PROVIDERS[kind].map((p) => ({
          value: p.id,
          label: `\u200E${p.name} · ${tagText(t, p.tag)}`,
        }))}
        testId={`market-provider-${kind}`}
      />
      <p className="text-caption text-muted-foreground" data-testid={`market-desc-${kind}`}>
        {dt(`core.settings.market.desc.${info.id.replaceAll("-", "_")}`)}
      </p>
      {showKey ? (
        <KeyField key={info.id} kind={kind} info={info} needsKey={needsKey} value={key} onChange={setKey} />
      ) : null}
    </div>
  );
}

function KeyField({
  kind,
  info,
  needsKey,
  value,
  onChange,
}: {
  kind: Kind;
  info: ProviderInfo;
  needsKey: boolean;
  value: string;
  onChange: (key: string) => void;
}) {
  const t = useT();
  const keyId = useId();
  const [shown, setShown] = useState(false);
  const category = t(`core.settings.market.${kind}` as const);
  const toggle = `${t(shown ? "core.settings.market.key.hide" : "core.settings.market.key.show")} ${category}`;
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={keyId} className="text-small font-medium">
        {t(needsKey ? "core.settings.market.key" : "core.settings.market.key_optional")}
      </label>
      <div className="flex items-center gap-2">
        <Input
          id={keyId}
          type={shown ? "text" : "password"}
          dir="ltr"
          autoComplete="off"
          spellCheck={false}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          data-testid={`market-key-${kind}`}
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label={toggle}
          onClick={() => setShown((v) => !v)}
          data-testid={`market-key-toggle-${kind}`}
        >
          {shown ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
          {t(shown ? "core.settings.market.key.hide" : "core.settings.market.key.show")}
        </Button>
      </div>
      {info.url ? (
        <a href={info.url} target="_blank" rel="noreferrer noopener" className="text-caption underline">
          {t("core.settings.market.key.get")}: <bdi dir="ltr">{info.url.replace(/^https:\/\/(www\.)?/, "")}</bdi>
          <span className="sr-only"> {t("core.settings.market.new_tab")}</span>
        </a>
      ) : null}
      {needsKey && value === "" ? (
        <p className="text-caption text-muted-foreground" data-testid={`market-key-missing-${kind}`}>
          {t("core.settings.market.key.missing")}
        </p>
      ) : null}
    </div>
  );
}
