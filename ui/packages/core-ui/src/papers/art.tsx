import type { CompanyArt } from "@sarbast/client-core";
import { useT } from "@sarbast/i18n";
import { Button, useToast } from "@sarbast/ui-kit";
import { ImageUp, Trash2 } from "lucide-react";
import { useId } from "react";
import { useCoreMutation, useCoreQuery, useErrorText } from "../lib";
import { useShop } from "../shop";

const NONE: CompanyArt = { logo: "", signature: "", stamp: "" };
/** The server keeps at most 400 KB; a data URL is a third longer than its bytes. */
const MAX_URL = 520_000;

/** The company's logo, signature and stamp; empty outside Sales & Inventory. */
export function useCompanyArt(): CompanyArt {
  return useCoreQuery("core.art.get", {}, useShop()).data ?? NONE;
}

/** Redraws a chosen picture small enough to store: whatever the file was, only pixels are kept. */
async function shrink(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement("canvas");
  for (const side of [600, 400, 250]) {
    const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const png = canvas.toDataURL("image/png");
    if (png.length <= MAX_URL) return png;
    // a photo: webp keeps the transparent background and is far smaller
    const webp = canvas.toDataURL("image/webp", 0.85);
    if (webp.length <= MAX_URL) return webp;
  }
  throw new Error("too large");
}

/** One picture with its preview; choosing or removing is saved at once. */
export function ArtPicker({ kind, value }: { kind: keyof CompanyArt; value: string }) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const save = useCoreMutation("core.art.save");
  const id = useId();
  const label = t(`core.papers.${kind}`);
  const store = (data: string) =>
    void save.mutateAsync({ kind, data }).then(
      () => toast.add({ title: t("core.settings.saved_toast"), type: "success" }),
      (e: unknown) => toast.add({ title: errorText(e), type: "error" }),
    );
  const pick = async (file: File | undefined) => {
    if (!file) return;
    try {
      store(await shrink(file));
    } catch {
      toast.add({ title: t("core.papers.picture_bad"), type: "error" });
    }
  };
  return (
    <div className="flex flex-col gap-2 rounded-lg border p-3" data-testid={`art-${kind}`}>
      <span className="text-small font-medium">{label}</span>
      <div className="flex h-24 items-center justify-center rounded-md bg-white p-2">
        {value ? (
          <img src={value} alt={label} className="max-h-full max-w-full object-contain" />
        ) : (
          <span className="text-caption text-neutral-500">{t("core.papers.no_picture")}</span>
        )}
      </div>
      <div className="flex gap-2">
        <Button variant="outline" className="min-h-11 flex-1 md:min-h-9" render={<label htmlFor={id} />}>
          <ImageUp aria-hidden />
          {t("core.papers.choose_picture")}
        </Button>
        <input
          id={id}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          className="sr-only"
          disabled={save.isPending}
          onChange={(e) => {
            void pick(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
        {value ? (
          <Button
            variant="ghost"
            className="min-h-11 md:min-h-9"
            aria-label={t("core.papers.remove_picture", { name: label })}
            onClick={() => store("")}
          >
            <Trash2 aria-hidden />
          </Button>
        ) : null}
      </div>
    </div>
  );
}
