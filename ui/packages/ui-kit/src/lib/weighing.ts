/**
 * Fast-input scale (G4): the `WeighScale` port, a fake adapter for demos and tests, and the Web Serial adapter
 * behind a capability flag that is OFF by default. Weights are decimal strings in grams ("12.345"): no floats.
 */
import { getDevicePref } from "./device-prefs";
import { scale as serialScale } from "./scale";

export interface WeighReading {
  /** Weight in grams as a decimal string. */
  grams: string;
  /** False while the pan is still moving. */
  stable: boolean;
}

export interface WeighScale {
  readonly id: string;
  /** One reading, or null when nothing is connected. */
  read(): Promise<WeighReading | null>;
}

/** Capability flags of this build. The Web Serial adapter stays off until a shop turns it on for real hardware. */
export const SCALE_CAPS: { webSerial: boolean } = { webSerial: false };

/** Device preference names of the «Scale & barcode» group. */
export const SCAN_PREF = {
  scaleOn: "scan.scaleOn",
  scaleAdapter: "scan.scaleAdapter",
  fakeGrams: "scan.fakeGrams",
  fakeUnsteady: "scan.fakeUnsteady",
  prefixFrom: "scan.prefixFrom",
  prefixTo: "scan.prefixTo",
  itemDigits: "scan.itemDigits",
  valueKind: "scan.valueKind",
} as const;

/** A scale that answers from a script: `unsteadyReads` unstable readings first, then the steady weight. */
export class FakeScale implements WeighScale {
  readonly id = "fake";
  private reads = 0;
  constructor(
    private readonly grams: string,
    private readonly unsteadyReads = 0,
  ) {}
  read(): Promise<WeighReading | null> {
    const stable = this.reads >= this.unsteadyReads;
    this.reads += 1;
    return Promise.resolve({ grams: this.grams, stable });
  }
}

/** The connected Web Serial scale of the kit (see the gold «Scale» page); no hardware is opened here. */
export class WebSerialScale implements WeighScale {
  readonly id = "webserial";
  read(): Promise<WeighReading | null> {
    const { status, reading } = serialScale.getState();
    return Promise.resolve(status === "on" && reading ? { grams: reading.grams, stable: reading.stable } : null);
  }
}

/** The scale chosen in the settings, or null when scales are off or the adapter is not available. */
export function createScale(): WeighScale | null {
  if (!getDevicePref<boolean>(SCAN_PREF.scaleOn, false)) return null;
  const adapter = getDevicePref<string>(SCAN_PREF.scaleAdapter, "fake");
  if (adapter === "webserial") return SCALE_CAPS.webSerial ? new WebSerialScale() : null;
  const grams = Math.max(0, Math.trunc(getDevicePref<number>(SCAN_PREF.fakeGrams, 500)));
  return new FakeScale(String(grams), Math.max(0, Math.trunc(getDevicePref<number>(SCAN_PREF.fakeUnsteady, 0))));
}

export type StableResult = { ok: true; grams: string } | { ok: false; reason: "unavailable" | "unsteady" | "empty" };

const POSITIVE = /^\d+(\.\d+)?$/;

/** Polls the scale until a steady, non-zero weight comes; gives up after `tries` readings. */
export async function readStable(
  scale: WeighScale,
  opts: { tries?: number; delayMs?: number } = {},
): Promise<StableResult> {
  const tries = opts.tries ?? 6;
  const delayMs = opts.delayMs ?? 80;
  for (let i = 0; i < tries; i += 1) {
    const last = await scale.read();
    if (!last) return { ok: false, reason: "unavailable" };
    if (last.stable) {
      if (!POSITIVE.test(last.grams) || /^0+(\.0*)?$/.test(last.grams)) return { ok: false, reason: "empty" };
      return { ok: true, grams: last.grams };
    }
    if (delayMs > 0 && i < tries - 1) await new Promise((r) => setTimeout(r, delayMs));
  }
  return { ok: false, reason: "unsteady" };
}

/** Grams ("12.345") as the quantity of a line in `unit`: grams stay, kilograms move the point three places. */
export function gramsToQty(grams: string, unit: string): string | null {
  if (!POSITIVE.test(grams)) return null;
  if (unit === "gram") return grams;
  if (unit !== "kg") return null;
  const [int = "0", frac = ""] = grams.split(".");
  const padded = int.padStart(4, "0");
  const whole = padded.slice(0, -3).replace(/^0+(?=\d)/, "");
  const rest = (padded.slice(-3) + frac).replace(/0+$/, "");
  return rest ? `${whole}.${rest}` : whole;
}
