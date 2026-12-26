import { toUserDecimal } from "@sarbast/client-core";
import { useT } from "@sarbast/i18n";
import {
  Button,
  defaultScaleSettings,
  loadScaleSettings,
  ReadWeightButton,
  saveScaleSettings,
  scale,
  type ScaleSettings,
  Switch,
  useScale,
} from "@sarbast/ui-kit";
import { Scale as ScaleIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { useGoldFormat } from "./lib";
import { LookupField, Panel } from "./ui";

const BAUD_RATES = [1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200];

/** Opens the allowed port again after a reload, when this device uses a scale. */
function useConnectedScale() {
  const state = useScale();
  useEffect(() => {
    const saved = loadScaleSettings();
    if (saved && scale.getState().status === "off") void scale.connect(saved);
  }, []);
  return state;
}

/** Under a weight field: the live weight, taken with one tap once it is steady. */
export function ScaleTake({ onTake }: { onTake: (grams: string) => void }) {
  const t = useT();
  const g = useGoldFormat();
  const { status, reading } = useConnectedScale();
  if (status !== "on")
    // no serial scale connected: the demo scale of «Scale & barcode» (hidden unless this device enabled it)
    return (
      <ReadWeightButton
        className="inline-flex flex-col items-start gap-1 self-start"
        testId="scale-take-demo"
        onRead={(grams) => onTake(toUserDecimal(grams))}
        labels={{
          read: t("core.scan.read_weight"),
          unsteady: t("core.scan.weight_unsteady"),
          unavailable: t("core.scan.weight_unavailable"),
          empty: t("core.scan.weight_empty"),
        }}
      />
    );
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="self-start"
      disabled={!reading?.stable}
      onClick={() => reading && onTake(toUserDecimal(reading.grams))}
      data-testid="scale-take"
    >
      <ScaleIcon aria-hidden />
      {t("gold.scale.take")}
      {reading ? <span className="tabular-nums">{g.grams(reading.grams)}</span> : null}
    </Button>
  );
}

/** Scale of this device: on or off, port settings and the live weight. */
export function ScalePanel() {
  const t = useT();
  const g = useGoldFormat();
  const { status, reading } = useConnectedScale();
  const [saved, setSaved] = useState(loadScaleSettings);
  const settings = saved ?? defaultScaleSettings;

  const apply = (next: ScaleSettings | null) => {
    setSaved(next);
    saveScaleSettings(next);
    if (next) void scale.connect(next);
    else void scale.disconnect();
  };
  const choose = () => void scale.connect(settings, true);

  return (
    <Panel title={t("gold.scale.title")} testId="gold-scale">
      {status === "unsupported" ? (
        <p className="text-small text-muted-foreground">{t("gold.scale.unsupported")}</p>
      ) : (
        <div data-view="scale-settings" className="flex flex-col gap-4">
          <label className="flex min-h-touch items-center justify-between gap-3" data-view="scale-activate">
            <span className="flex flex-col">
              <span className="font-medium">{t("gold.scale.use")}</span>
              <span className="text-small text-muted-foreground">{t("gold.scale.use_hint")}</span>
            </span>
            <Switch checked={saved !== null} onCheckedChange={(on) => apply(on ? defaultScaleSettings : null)} />
          </label>
          {saved ? (
            <>
              <div className="grid gap-4 md:grid-cols-3">
                <LookupField
                  autoFocus
                  label={t("gold.scale.baud")}
                  value={String(settings.baudRate)}
                  onChange={(v) => apply({ ...settings, baudRate: Number(v) })}
                  options={BAUD_RATES.map((v) => ({ value: String(v), label: String(v) }))}
                />
                <LookupField
                  label={t("gold.scale.data_bits")}
                  value={String(settings.dataBits)}
                  onChange={(v) => apply({ ...settings, dataBits: v === "7" ? 7 : 8 })}
                  options={["7", "8"].map((v) => ({ value: v, label: v }))}
                />
                <LookupField
                  label={t("gold.scale.parity")}
                  value={settings.parity}
                  onChange={(v) => apply({ ...settings, parity: v === "even" || v === "odd" ? v : "none" })}
                  options={[
                    { value: "none", label: t("gold.scale.parity_none") },
                    { value: "even", label: t("gold.scale.parity_even") },
                    { value: "odd", label: t("gold.scale.parity_odd") },
                  ]}
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p role="status" className="text-small" data-testid="scale-status">
                  {status === "on" ? (
                    reading ? (
                      <>
                        <span className="font-semibold tabular-nums">{g.grams(reading.grams)}</span>{" "}
                        <span className="text-muted-foreground">
                          {reading.stable ? t("gold.scale.steady") : t("gold.scale.moving")}
                        </span>
                      </>
                    ) : (
                      t("gold.scale.waiting")
                    )
                  ) : status === "error" ? (
                    <span className="text-destructive">{t("gold.scale.error")}</span>
                  ) : (
                    t("gold.scale.not_connected")
                  )}
                </p>
                <Button type="button" variant="outline" onClick={choose}>
                  <ScaleIcon aria-hidden />
                  {t("gold.scale.choose")}
                </Button>
              </div>
            </>
          ) : null}
        </div>
      )}
    </Panel>
  );
}
