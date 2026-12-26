import { Scale as ScaleIcon } from "lucide-react";
import { useState } from "react";
import { useDevicePref } from "../../lib/device-prefs";
import { createScale, readStable, SCAN_PREF } from "../../lib/weighing";
import { Button } from "../ui/button";

export interface ReadWeightLabels {
  read: string;
  unsteady: string;
  unavailable: string;
  empty: string;
}

/**
 * «Read weight» next to a weight field: asks the scale chosen in the «Scale & barcode» settings and hands over the
 * grams (canonical decimal) once the reading is steady. Shows nothing when this device does not use a scale.
 */
export function ReadWeightButton({
  labels,
  onRead,
  testId = "read-weight",
  className,
}: {
  labels: ReadWeightLabels;
  onRead: (grams: string) => void;
  testId?: string;
  className?: string;
}) {
  const [on] = useDevicePref<boolean>(SCAN_PREF.scaleOn, false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  if (!on) return null;
  const run = async () => {
    const scale = createScale();
    if (!scale) return setNote(labels.unavailable);
    setBusy(true);
    setNote("");
    const res = await readStable(scale);
    setBusy(false);
    if (res.ok) onRead(res.grams);
    else
      setNote(res.reason === "unsteady" ? labels.unsteady : res.reason === "empty" ? labels.empty : labels.unavailable);
  };
  return (
    <span className={className ?? "inline-flex flex-col items-start gap-1"}>
      <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void run()} data-testid={testId}>
        <ScaleIcon aria-hidden />
        {labels.read}
      </Button>
      {note ? (
        <span role="status" className="text-caption text-warning" data-testid={`${testId}-note`}>
          {note}
        </span>
      ) : null}
    </span>
  );
}
