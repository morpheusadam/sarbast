import {
  installVoskModelFromFile,
  installVoskModelFromUrl,
  removeVoskModel,
  VOSK_MODEL,
  voskInstalled,
} from "@sarbast/client-core";
import { useT } from "@sarbast/i18n";
import { Button, useDevicePref } from "@sarbast/ui-kit";
import { useRef, useState } from "react";
import { VOICE_PREF } from "./voice-entry";

type Phase = "idle" | "downloading" | "installing";

/**
 * Settings row for the optional offline voice model (Vosk, Persian). Shown only when voice entry is on.
 * Default state = not installed; nothing is fetched until the person presses the button.
 */
export function VoiceModelRow() {
  const t = useT();
  const [voiceOn] = useDevicePref(VOICE_PREF, false);
  const [installed, setInstalled] = useState(voskInstalled);
  const [phase, setPhase] = useState<Phase>("idle");
  const [pct, setPct] = useState(0);
  const [error, setError] = useState<"" | "download" | "invalid">("");
  const ctl = useRef<AbortController | null>(null);
  const pick = useRef<HTMLInputElement>(null);
  const size = `${Math.round(VOSK_MODEL.sizeBytes / 1_000_000)} MB`;

  const run = async (job: () => Promise<void>) => {
    setError("");
    try {
      await job();
      setInstalled(true);
    } catch (e) {
      if (!(e instanceof Error) || e.name === "AbortError") return;
      setError(e.message === "download_failed" ? "download" : "invalid");
    } finally {
      setPhase("idle");
      ctl.current = null;
    }
  };

  const download = () => {
    const c = new AbortController();
    ctl.current = c;
    setPhase("downloading");
    setPct(0);
    void run(async () => {
      await installVoskModelFromUrl({ signal: c.signal, onProgress: (f) => setPct(Math.round(f * 100)) });
    });
  };

  const fromFile = (file: File) => {
    setPhase("installing");
    void run(() => installVoskModelFromFile(file));
  };

  const remove = async () => {
    await removeVoskModel();
    setInstalled(false);
  };

  if (!voiceOn) return null;
  return (
    <div className="flex flex-col gap-1.5 rounded-md border border-dashed p-2" data-testid="voice-model">
      <p className="text-caption text-muted-foreground">{t("core.prefs.voice.offline_hint", { size })}</p>
      {installed ? (
        <div className="flex items-center gap-2">
          <span className="text-caption font-medium" data-testid="voice-model-installed">
            {t("core.prefs.voice.offline_installed")}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void remove()}
            data-testid="voice-model-remove"
          >
            {t("core.prefs.voice.offline_remove")}
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          {phase === "downloading" ? (
            <>
              <span className="text-caption" data-testid="voice-model-progress">
                {t("core.prefs.voice.offline_downloading", { pct: String(pct) })}
              </span>
              <Button type="button" variant="outline" size="sm" onClick={() => ctl.current?.abort()}>
                {t("core.voice.cancel")}
              </Button>
            </>
          ) : (
            <>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={phase !== "idle"}
                onClick={download}
                data-testid="voice-model-download"
              >
                {t("core.prefs.voice.offline_download", { size })}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={phase !== "idle"}
                onClick={() => pick.current?.click()}
                data-testid="voice-model-file"
              >
                {t("core.prefs.voice.offline_file")}
              </Button>
              <input
                ref={pick}
                type="file"
                accept=".zip,.gz,.tgz"
                className="hidden"
                data-testid="voice-model-input"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (f) fromFile(f);
                }}
              />
            </>
          )}
        </div>
      )}
      {error ? (
        <p className="text-caption text-destructive" role="alert" data-testid="voice-model-error">
          {t(error === "download" ? "core.prefs.voice.offline_download_failed" : "core.prefs.voice.offline_invalid", {
            name: VOSK_MODEL.id,
          })}
        </p>
      ) : null}
    </div>
  );
}
