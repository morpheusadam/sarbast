import { useT } from "@sarbast/i18n";
import { Button, useDevicePref, useToast } from "@sarbast/ui-kit";
import { ImagePlus, X } from "lucide-react";
import { useRef } from "react";

/** The device preference the shell already applies to the app background (`useLookPrefs`). */
const BG_IMAGE_PREF = "look.bgImage";
/** localStorage is small: a picked photo is scaled down to this edge and stored as a JPEG. */
const MAX_EDGE = 1600;
const MAX_CHARS = 1_500_000;

const gradient = (a: string, b: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect width="1600" height="900" fill="url(#g)"/></svg>`;
const svgUri = (svg: string) => `data:image/svg+xml;base64,${btoa(svg)}`;

/** Built-in backgrounds: soft gradients that keep text readable. */
export const WALLPAPER_PRESETS = [
  { id: "sand", uri: svgUri(gradient("#fdf6e3", "#f1e2b8")) },
  { id: "sky", uri: svgUri(gradient("#eaf4ff", "#c9defa")) },
  { id: "mint", uri: svgUri(gradient("#ecfaf3", "#c4ead8")) },
  { id: "slate", uri: svgUri(gradient("#eef0f4", "#cfd4de")) },
] as const;

/** Reads a picked picture, scales it to fit and returns a JPEG data URL (or null when it cannot be read). */
async function scaledDataUrl(file: File): Promise<string | null> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const k = Math.min(
      1,
      MAX_EDGE / Math.max(img.naturalWidth, img.naturalHeight),
    );
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.naturalWidth * k));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * k));
    canvas.getContext("2d")?.drawImage(img, 0, 0, canvas.width, canvas.height);
    const out = canvas.toDataURL("image/jpeg", 0.72);
    return out.length <= MAX_CHARS ? out : null;
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Settings > Appearance > Wallpaper: pick a built-in background or a photo from this device, or remove it. */
export function WallpaperPanel() {
  const t = useT();
  const toast = useToast();
  const [image, setImage] = useDevicePref<string>(BG_IMAGE_PREF, "");
  const input = useRef<HTMLInputElement>(null);
  const onFile = async (file: File | undefined) => {
    if (!file) return;
    const uri = await scaledDataUrl(file);
    if (uri) {
      setImage(uri);
      toast.add({ title: t("core.settings.appearance.wallpaper_saved") });
    } else
      toast.add({
        title: t("core.settings.appearance.wallpaper_failed"),
        type: "error",
      });
  };
  return (
    <div className="flex flex-col gap-3" data-testid="wallpaper-panel">
      <p className="text-small text-muted-foreground">
        {t("core.settings.appearance.wallpaper_hint")}
      </p>
      <div className="flex flex-wrap gap-2">
        {WALLPAPER_PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            data-testid={`wallpaper-preset-${p.id}`}
            aria-pressed={image === p.uri}
            aria-label={t(`core.settings.appearance.wallpaper_${p.id}`)}
            title={t(`core.settings.appearance.wallpaper_${p.id}`)}
            onClick={() => setImage(p.uri)}
            style={{
              backgroundImage: `url("${p.uri}")`,
              backgroundSize: "cover",
            }}
            className="h-14 w-24 rounded-md border focus-visible:ring-2 focus-visible:ring-ring aria-pressed:ring-2 aria-pressed:ring-primary"
          />
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <input
          ref={input}
          type="file"
          accept="image/*"
          className="hidden"
          data-testid="wallpaper-file"
          onChange={(e) => {
            void onFile(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
        <Button
          type="button"
          variant="outline"
          onClick={() => input.current?.click()}
          data-testid="wallpaper-pick"
        >
          <ImagePlus aria-hidden className="size-4" />
          {t("core.settings.appearance.wallpaper_pick")}
        </Button>
        <Button
          type="button"
          variant="ghost"
          disabled={!image}
          onClick={() => setImage("")}
          data-testid="wallpaper-clear"
        >
          <X aria-hidden className="size-4" />
          {t("core.settings.appearance.wallpaper_clear")}
        </Button>
      </div>
    </div>
  );
}
