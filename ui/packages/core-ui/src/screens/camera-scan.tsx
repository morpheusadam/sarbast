import { useT } from "@sarbast/i18n";
import { useEffect, useRef, useState } from "react";

type Phase = "starting" | "live" | "denied" | "none" | "unsupported";

type DetectorLike = { detect: (src: CanvasImageSource) => Promise<{ rawValue: string }[]> };
type DetectorCtor = new (opts?: { formats?: string[] }) => DetectorLike;

const SAME_CODE_MS = 2000;

/**
 * Webcam barcode reader: the browser BarcodeDetector when it exists, else the MIT-licensed zxing decoder (loaded on
 * demand). Reports every new code to `onCode`; a denied or missing camera leaves the manual entry box as the way in.
 */
export function CameraScan({ onCode }: { onCode: (code: string) => void }) {
  const t = useT();
  const video = useRef<HTMLVideoElement>(null);
  const [phase, setPhase] = useState<Phase>("starting");
  const live = useRef(onCode);
  useEffect(() => {
    live.current = onCode;
  });

  useEffect(() => {
    let stopped = false;
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setInterval> | undefined;
    let stopZxing: (() => void) | undefined;
    let last = { code: "", at: 0 };
    const report = (raw: string) => {
      const code = raw.trim();
      const now = Date.now();
      if (!code || stopped || (code === last.code && now - last.at < SAME_CODE_MS)) return;
      last = { code, at: now };
      live.current(code);
    };

    const start = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setPhase("unsupported");
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
      } catch (e) {
        if (stopped) return;
        const name = e instanceof DOMException ? e.name : "";
        setPhase(name === "NotFoundError" || name === "OverconstrainedError" ? "none" : "denied");
        return;
      }
      if (stopped) {
        for (const tr of stream.getTracks()) tr.stop();
        return;
      }
      const el = video.current;
      if (!el) return;
      el.srcObject = stream;
      el.muted = true;
      await el.play().catch(() => undefined);
      setPhase("live");

      const Native = (window as unknown as { BarcodeDetector?: DetectorCtor }).BarcodeDetector;
      if (Native) {
        const detector = new Native();
        let busy = false;
        timer = setInterval(() => {
          if (busy || el.readyState < 2) return;
          busy = true;
          detector
            .detect(el)
            .then((found) => {
              for (const f of found) report(f.rawValue);
            })
            .catch(() => undefined)
            .finally(() => {
              busy = false;
            });
        }, 250);
        return;
      }
      try {
        const { BrowserMultiFormatReader } = await import("@zxing/browser");
        if (stopped) return;
        const reader = new BrowserMultiFormatReader();
        const controls = await reader.decodeFromStream(stream, el, (result) => {
          if (result) report(result.getText());
        });
        if (stopped) controls.stop();
        else stopZxing = () => controls.stop();
      } catch {
        if (!stopped) setPhase("unsupported");
      }
    };
    void start();

    return () => {
      stopped = true;
      if (timer) clearInterval(timer);
      stopZxing?.();
      if (stream) for (const tr of stream.getTracks()) tr.stop();
    };
  }, []);

  const problem =
    phase === "denied"
      ? t("core.scan.camera_denied")
      : phase === "none"
        ? t("core.scan.camera_none")
        : phase === "unsupported"
          ? t("core.scan.camera_unsupported")
          : "";

  return (
    <div className="flex flex-col gap-1" data-testid="camera-scan" data-phase={phase}>
      {problem ? (
        <p role="alert" className="text-caption text-warning" data-testid="camera-problem">
          {problem}
        </p>
      ) : (
        <>
          <video
            ref={video}
            playsInline
            muted
            aria-label={t("core.scan.camera_view")}
            className="h-40 w-64 rounded-md border bg-black object-cover"
            data-testid="camera-video"
          />
          {phase === "starting" ? (
            <span role="status" className="text-caption text-muted-foreground">
              {t("core.scan.camera_starting")}
            </span>
          ) : null}
        </>
      )}
    </div>
  );
}
