import { type PhotoUpload, readPhoto } from "@sotun/kit";
import { useCamera } from "@sotun/kit/react";
import { Camera, ImagePlus, ImageOff, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "../ui/dialog";
import { useKitLabels } from "./labels";

/** One picture of a record: show it (tap for full size), pick a file, use the camera, remove. */
export function PhotoField({
  url,
  alt,
  busy = false,
  onChange,
  onError,
}: {
  /** The stored picture as a URL; null or undefined when there is none. */
  url: string | null | undefined;
  alt: string;
  busy?: boolean;
  onChange: (photo: PhotoUpload | null) => void;
  /** The picked file could not be read as a picture. */
  onError: (error: unknown) => void;
}) {
  const l = useKitLabels();
  const file = useRef<HTMLInputElement>(null);
  const [view, setView] = useState(false);
  const [shooting, setShooting] = useState(false);
  const { attach, ready, failed, capture } = useCamera(shooting);

  const pick = (picked: File | undefined) => {
    if (picked) readPhoto(picked).then(onChange, onError);
  };
  const take = () => {
    const photo = capture();
    if (!photo) return;
    setShooting(false);
    onChange(photo);
  };

  return (
    <div className="flex flex-wrap items-center gap-3" data-testid="photo-field">
      {url ? (
        <button
          type="button"
          className="size-24 overflow-hidden rounded-md border focus-visible:ring-2 focus-visible:ring-ring"
          aria-label={l.photoView}
          onClick={() => setView(true)}
        >
          <img src={url} alt={alt} className="size-full object-cover" />
        </button>
      ) : (
        <div className="flex size-24 flex-col items-center justify-center gap-1 rounded-md border border-dashed text-muted-foreground text-xs">
          <ImageOff aria-hidden className="size-5" />
          {l.photoNone}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <input
          ref={file}
          type="file"
          accept="image/*"
          className="hidden"
          data-testid="photo-file"
          onChange={(e) => {
            pick(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
        <Button type="button" variant="outline" disabled={busy} onClick={() => file.current?.click()}>
          <ImagePlus aria-hidden />
          {l.photoChoose}
        </Button>
        <Button type="button" variant="outline" disabled={busy} onClick={() => setShooting(true)}>
          <Camera aria-hidden />
          {l.photoCamera}
        </Button>
        {url ? (
          <Button type="button" variant="ghost" disabled={busy} onClick={() => onChange(null)}>
            <Trash2 aria-hidden />
            {l.photoRemove}
          </Button>
        ) : null}
      </div>
      <Dialog open={view} onOpenChange={setView}>
        <DialogContent className="sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>{alt}</DialogTitle>
          </DialogHeader>
          {url ? <img src={url} alt={alt} className="max-h-[75vh] w-full object-contain" /> : null}
        </DialogContent>
      </Dialog>
      <Dialog open={shooting} onOpenChange={setShooting}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{l.photoCamera}</DialogTitle>
          </DialogHeader>
          {failed ? <p role="alert">{l.cameraFailed}</p> : null}
          <video
            ref={attach}
            autoPlay
            muted
            playsInline
            className={failed ? "hidden" : "max-h-[60vh] w-full rounded-md bg-muted"}
          />
          <Button type="button" disabled={!ready} onClick={take}>
            <Camera aria-hidden />
            {l.photoTake}
          </Button>
        </DialogContent>
      </Dialog>
    </div>
  );
}
