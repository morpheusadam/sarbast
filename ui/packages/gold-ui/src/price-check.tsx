import type { GoldTag } from "@sarbast/client-gold";
import { baseUnit, useFormat, useT } from "@sarbast/i18n";
import {
  Amount,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Input,
} from "@sarbast/ui-kit";
import { useCodeScan } from "@sotun/kit/react";
import { Camera, ScanBarcode } from "lucide-react";
import { type FormEvent, useCallback, useRef, useState } from "react";
import { lineParts } from "./counter-math";
import { findTag } from "./find-tag";
import { iqdOf, useGoldFormat, useGoldQuery } from "./lib";

/** Scan a piece and read today's price; the next scan replaces it. Sells nothing. */
export function PriceCheck() {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)} data-testid="price-check">
        <ScanBarcode aria-hidden />
        {t("gold.price_check.title")}
      </Button>
      {open ? <PriceCheckDialog onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function PriceCheckDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const fmt = useFormat();
  const g = useGoldFormat();
  const tags = useGoldQuery("gold.tag.list", {});
  const rate = useGoldQuery("gold.rate.today", {});
  const [code, setCode] = useState("");
  const [found, setFound] = useState<GoldTag | null | undefined>(undefined);
  const input = useRef<HTMLInputElement>(null);

  const lookup = useCallback(
    (value: string) => {
      if (!value.trim() || !tags.data || !rate.data) return;
      setFound(findTag(tags.data, value) ?? null);
    },
    [tags.data, rate.data],
  );
  const submit = (e: FormEvent) => {
    e.preventDefault();
    lookup(code);
    input.current?.select();
  };
  const [camera, setCamera] = useState(false);
  const scanned = useCallback(
    (value: string) => {
      setCode(value);
      lookup(value);
    },
    [lookup],
  );
  const { attach, failed, supported } = useCodeScan(camera, scanned);

  const parts = found && rate.data ? lineParts({ tag: found, discount: "", profit: "" }, rate.data.karats) : null;
  const rows = parts
    ? ([
        ["gold.price_check.metal", parts.metal],
        ["gold.tags.wage", parts.wage],
        ["gold.tags.stone", parts.stone],
      ] as const)
    : [];

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("gold.price_check.title")}</DialogTitle>
          <DialogDescription>{t("gold.price_check.hint")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit}>
          <Input
            ref={input}
            autoFocus
            dir="ltr"
            autoComplete="off"
            aria-label={t("gold.tags.tag")}
            value={code}
            onChange={(e) => setCode(e.target.value)}
            data-testid="price-check-code"
          />
          <div className="mt-2 flex flex-col gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!supported}
              onClick={() => setCamera((c) => !c)}
              data-testid="price-check-camera"
            >
              <Camera aria-hidden />
              {camera ? t("kit.scan_camera_off") : t("kit.scan_camera")}
            </Button>
            {!supported ? <p className="text-small text-muted-foreground">{t("kit.scan_unsupported")}</p> : null}
            {camera && failed ? <p className="text-small text-loss">{t("kit.camera_failed")}</p> : null}
            {camera && supported && !failed ? (
              <video ref={attach} autoPlay muted playsInline className="aspect-video w-full rounded-md bg-black" />
            ) : null}
          </div>
        </form>
        <div aria-live="polite" data-testid="price-check-result">
          {found === null ? <p className="text-small text-loss">{t("gold.counter.not_found")}</p> : null}
          {found && parts ? (
            <div className="flex flex-col gap-2">
              <div>
                <p className="text-h3 font-bold">{found.name}</p>
                <p className="text-small text-muted-foreground">
                  {g.karat(found.karat)} · {g.grams(found.weight)} · {t(`gold.tags.st.${found.status}`)}
                </p>
              </div>
              <dl className="flex flex-col gap-1 text-small">
                {rows.map(([label, value]) => (
                  <div key={label} className="flex justify-between">
                    <dt className="text-muted-foreground">{t(label)}</dt>
                    <dd>
                      <Amount value={fmt.amount(iqdOf(value))} />
                    </dd>
                  </div>
                ))}
                <div className="flex justify-between border-t pt-2 text-h3 font-bold">
                  <dt>{t("gold.tags.price")}</dt>
                  <dd className="flex gap-1">
                    <Amount value={fmt.amount(iqdOf(parts.total))} />
                    <span className="text-small">{fmt.currency(baseUnit())}</span>
                  </dd>
                </div>
              </dl>
            </div>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
