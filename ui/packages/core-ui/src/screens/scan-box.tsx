import type { Item } from "@sarbast/client-core";
import { useT } from "@sarbast/i18n";
import { Button, Input, loadScanLayout, resolveScan, type ScanResult, WedgeDetector } from "@sarbast/ui-kit";
import { Camera, CameraOff, ScanBarcode } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { claimScans } from "../smart/intake";
import { CameraScan } from "./camera-scan";

export type ScanFound = Extract<ScanResult<Item>, { type: "found" }>;

const isEditable = (el: EventTarget | null) => {
  if (!(el instanceof HTMLElement)) return false;
  return el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName);
};

/**
 * Barcode entry for invoice lines: a small box where Enter counts as a scan, plus a listener for a keyboard-wedge reader
 * typing while no field has focus. An unknown code shows an inline «not found, create?» prompt.
 */
export function ScanBox({
  items,
  onFound,
  onCreate,
  codesRef,
  waiting = false,
}: {
  items: readonly Item[];
  onFound: (found: ScanFound) => void;
  onCreate: (barcode: string) => void;
  /** The screen's own search box takes the codes and hands them over here, so no second box is shown. */
  codesRef?: RefObject<((code: string) => void) | null>;
  /** The goods are still on their way: codes are kept and looked up once they are here. */
  waiting?: boolean;
}) {
  const t = useT();
  const [text, setText] = useState("");
  const [missing, setMissing] = useState<{ code: string; barcode: string } | null>(null);
  const [added, setAdded] = useState("");
  const [camera, setCamera] = useState(false);
  const [kept, setKept] = useState<string[]>([]);
  const live = useRef({ items, onFound, waiting });
  useEffect(() => {
    live.current = { items, onFound, waiting };
  });

  const handle = useCallback((raw: string) => {
    const code = raw.trim();
    if (!code) return;
    if (live.current.waiting) {
      setKept((codes) => [...codes, code]);
      return;
    }
    const result = resolveScan(code, live.current.items, loadScanLayout());
    if (result.type === "found") {
      setMissing(null);
      setAdded(result.item.name);
      live.current.onFound(result);
    } else {
      setAdded("");
      setMissing({ code: result.code, barcode: result.barcode });
    }
  }, []);

  // One code per render, so each one lands on the cart the one before it left.
  useEffect(() => {
    const [first, ...rest] = kept;
    if (waiting || !first) return;
    setKept(rest);
    handle(first);
  }, [waiting, kept, handle]);

  useEffect(() => {
    if (codesRef) codesRef.current = handle;
  }, [codesRef, handle]);

  useEffect(() => {
    const wedge = new WedgeDetector();
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || isEditable(e.target)) {
        wedge.reset();
        return;
      }
      const code = wedge.push(e.key, e.timeStamp);
      if (code) {
        e.preventDefault();
        handle(code);
      }
    };
    window.addEventListener("keydown", onKey);
    const release = claimScans();
    return () => {
      release();
      window.removeEventListener("keydown", onKey);
    };
  }, [handle]);

  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="scan-box">
      <div className={codesRef ? "hidden" : "relative"}>
        <ScanBarcode
          aria-hidden
          className="pointer-events-none absolute start-2 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          value={text}
          dir="ltr"
          inputMode="numeric"
          autoComplete="off"
          className="h-8 w-44 ps-8"
          aria-label={t("core.scan.label")}
          placeholder={t("core.scan.placeholder")}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            e.stopPropagation();
            handle(text);
            setText("");
          }}
          data-testid="scan-input"
        />
      </div>
      <Button
        type="button"
        size="sm"
        variant={camera ? "secondary" : "outline"}
        aria-pressed={camera}
        onClick={() => setCamera((c) => !c)}
        data-testid="scan-camera-toggle"
      >
        {camera ? <CameraOff aria-hidden className="size-4" /> : <Camera aria-hidden className="size-4" />}
        {t(camera ? "core.scan.camera_off" : "core.scan.camera_on")}
      </Button>
      {camera ? <CameraScan onCode={handle} /> : null}
      {added ? (
        <span role="status" className="text-caption text-muted-foreground" data-testid="scan-added">
          {t("core.scan.added", { name: added })}
        </span>
      ) : null}
      {missing ? (
        <span role="alert" className="flex items-center gap-2 text-caption text-warning" data-testid="scan-missing">
          {t("core.scan.not_found", { code: missing.code })}
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              onCreate(missing.barcode);
              setMissing(null);
            }}
            data-testid="scan-create"
          >
            {t("core.scan.create")}
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setMissing(null)}>
            {t("core.scan.dismiss")}
          </Button>
        </span>
      ) : null}
    </div>
  );
}
