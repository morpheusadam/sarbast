import { useLocale, useT } from "@sarbast/i18n";
import { Barcode, Button, useToast } from "@sarbast/ui-kit";
import { useCamera } from "@sotun/kit/react";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { todayIso } from "../lib";
import { jalaliMonthCells, jalaliMonthOf, parseBarcode, seriesCode, toEan13 } from "../tools";
import { Panel, Screen, TextField } from "../ui";
import { RatesWidget, resetHomeWidgets } from "./home";

/** Calendar window (TP-207): one month of Jalali days with the Gregorian and Hijri day of each. */
export function CalendarScreen() {
  const t = useT();
  const locale = useLocale();
  const today = todayIso();
  const [{ y, m }, setMonth] = useState(() => jalaliMonthOf(today));
  const { cells, offset } = jalaliMonthCells(y, m);
  const step = (by: number) => {
    const n = m - 1 + by;
    setMonth({ y: y + Math.floor(n / 12), m: (((n % 12) + 12) % 12) + 1 });
  };
  // Saturday-first week: 2021-03-20 was a Saturday.
  const head = Array.from({ length: 7 }, (_, i) =>
    new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" }).format(
      new Date(Date.UTC(2021, 2, 20 + i, 12)),
    ),
  );
  return (
    <Screen title={t("core.calendar.title")} description={t("core.calendar.hint")} testId="calendar-screen">
      <Panel
        title={`${y}/${String(m).padStart(2, "0")}`}
        actions={
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => step(-1)} data-testid="calendar-prev">
              {t("core.calendar.prev")}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setMonth(jalaliMonthOf(today))}
              data-testid="calendar-today"
            >
              {t("core.calendar.today")}
            </Button>
            <Button variant="outline" size="sm" onClick={() => step(1)} data-testid="calendar-next">
              {t("core.calendar.next")}
            </Button>
          </div>
        }
      >
        <div className="grid grid-cols-7 gap-1 text-center text-muted-foreground text-xs">
          {head.map((h) => (
            <span key={h}>{h}</span>
          ))}
        </div>
        <div className="grid grid-cols-7 gap-1" data-testid="calendar-grid">
          {Array.from({ length: offset }, (_, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: blank leading cells
            <span key={`b${i}`} />
          ))}
          {cells.map((c) => (
            <div
              key={c.iso}
              data-testid={`calendar-day-${c.jalali.d}`}
              data-today={c.iso === today ? "true" : undefined}
              className={`flex flex-col items-center rounded-md border p-1 ${c.iso === today ? "border-primary bg-primary/10" : ""}`}
            >
              <span className="font-medium">{c.jalali.d}</span>
              <span dir="ltr" className="text-muted-foreground text-xs">
                {c.gregorianDay}
              </span>
              <span dir="ltr" className="text-muted-foreground text-xs">
                {c.hijri.split("/")[0]}
              </span>
            </div>
          ))}
        </div>
        <p className="text-muted-foreground text-xs">{t("core.calendar.legend")}</p>
      </Panel>
    </Screen>
  );
}

/** Barcode manager (TP-111): make EAN-13 and series codes, read a scanned code and check it. */
export function BarcodeManagerScreen() {
  const t = useT();
  const [scan, setScan] = useState("");
  const [prefix, setPrefix] = useState("SB");
  const [next, setNext] = useState("1");
  const [digits, setDigits] = useState("6");
  const [ean, setEan] = useState("");
  const parsed = scan.trim() ? parseBarcode(scan) : null;
  const made = toEan13(ean.trim());
  const code = seriesCode(
    prefix.trim(),
    Math.max(0, Number(next) || 0),
    Math.min(12, Math.max(1, Number(digits) || 1)),
  );
  return (
    <Screen title={t("core.barcode.title")} description={t("core.barcode.hint")} testId="barcode-manager">
      <Panel title={t("core.barcode.read")}>
        <TextField label={t("core.barcode.scan")} value={scan} onChange={setScan} dir="ltr" example={t("core.example.barcode")} testId="barcode-scan" />
        {parsed ? (
          <p data-testid="barcode-result" data-valid={parsed.valid ? "true" : "false"}>
            {t(`core.barcode.kind_${parsed.kind}`)}
            {" - "}
            {parsed.valid ? t("core.barcode.valid") : t("core.barcode.invalid")}
          </p>
        ) : null}
      </Panel>
      <Panel title={t("core.barcode.series")}>
        <div className="grid gap-3 md:grid-cols-3">
          <TextField
            label={t("core.barcode.prefix")}
            value={prefix}
            onChange={setPrefix}
            dir="ltr"
            example={t("core.example.barcode_prefix")}
            testId="barcode-prefix"
          />
          <TextField
            example={t("core.example.barcode_next")}
            label={t("core.barcode.next")}
            value={next}
            onChange={setNext}
            inputMode="numeric"
            dir="ltr"
            example={t("core.cua.ex.count")}
            testId="barcode-next"
          />
          <TextField
            example={t("core.example.barcode_digits")}
            label={t("core.barcode.digits")}
            value={digits}
            onChange={setDigits}
            inputMode="numeric"
            dir="ltr"
            example={t("core.cua.ex.count")}
            testId="barcode-digits"
          />
        </div>
        <p dir="ltr" className="font-mono" data-testid="barcode-series">
          {code}
        </p>
        <Barcode value={code} className="h-16 w-64" />
      </Panel>
      <Panel title={t("core.barcode.ean")}>
        <TextField
          example={t("core.example.barcode_ean_digits")}
          label={t("core.barcode.ean_digits")}
          value={ean}
          onChange={setEan}
          inputMode="numeric"
          dir="ltr"
          example={t("core.example.barcode")}
          testId="barcode-ean"
        />
        {made ? (
          <>
            <p dir="ltr" className="font-mono" data-testid="barcode-ean-full">
              {made}
            </p>
            <Barcode value={made} className="h-16 w-64" />
          </>
        ) : null}
      </Panel>
    </Screen>
  );
}

/** Webcam capture (TP-020): live preview, take a picture, keep it as a file. */
export function WebcamScreen() {
  const t = useT();
  const toast = useToast();
  const [on, setOn] = useState(false);
  const { attach, ready, failed, capture } = useCamera(on);
  const [shot, setShot] = useState<string | null>(null);
  useEffect(() => {
    if (failed) toast.add({ title: t("core.webcam.failed"), type: "error" });
  }, [failed, toast, t]);
  const take = () => {
    const photo = capture() as { dataUrl?: string; blob?: Blob } | null;
    if (!photo) return;
    setShot(photo.dataUrl ?? (photo.blob ? URL.createObjectURL(photo.blob) : null));
    setOn(false);
  };
  return (
    <Screen title={t("core.webcam.title")} description={t("core.webcam.hint")} testId="webcam-screen">
      <Panel>
        {on ? (
          <>
            {/* biome-ignore lint/a11y/useMediaCaption: live camera preview has no audio */}
            <video
              ref={attach}
              autoPlay
              playsInline
              muted
              className={failed ? "hidden" : "max-h-[60vh] w-full rounded-md bg-muted"}
            />
            <Button disabled={!ready} onClick={take} data-testid="webcam-take">
              {t("core.webcam.take")}
            </Button>
          </>
        ) : (
          <Button onClick={() => setOn(true)} data-testid="webcam-start">
            {t("core.webcam.start")}
          </Button>
        )}
        {shot ? (
          <div className="flex flex-col gap-2">
            <img
              src={shot}
              alt={t("core.webcam.title")}
              className="max-h-[50vh] rounded-md border"
              data-testid="webcam-shot"
            />
            <a href={shot} download={`webcam-${todayIso()}.jpg`} className="text-primary underline">
              {t("core.webcam.save")}
            </a>
          </div>
        ) : null}
      </Panel>
    </Screen>
  );
}

/** Reset widget layout (TP-221): bring every hidden home widget back, then open the home desk. */
export function WidgetsResetScreen() {
  const t = useT();
  const navigate = useNavigate();
  useEffect(() => {
    resetHomeWidgets();
    void navigate({ to: "/" });
  }, [navigate]);
  return (
    <Screen title={t("core.widgets.reset")} testId="widgets-reset">
      {null}
    </Screen>
  );
}

/** Currency-rate widget as a window of its own (TP-220). */
export function CurrencyRatesScreen() {
  const t = useT();
  return (
    <Screen title={t("core.home.rates")} wide={false} testId="currency-rates-screen">
      <RatesWidget />
    </Screen>
  );
}
