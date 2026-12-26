import { fitSize, toJpeg } from "@sotun/kit";
import { bytesToBase64, sha256Hex } from "./hash";

/** Long edge of a stored photo, and of the small preview shown in lists. */
export const PHOTO_EDGE = 2000;
export const THUMB_EDGE = 320;
/** The server's per-file limit (settings default, 10 MB). */
export const MAX_FILE_BYTES = 10 * 1024 * 1024;

/** A file ready for `core.attachment.add`, with its content hash computed here (used for the offline queue and dedupe hints). */
export interface PreparedFile {
  name: string;
  content_type: string;
  data_base64: string;
  thumb_base64?: string;
  width?: number;
  height?: number;
  sha256: string;
  size: number;
}

export class AttachmentFileError extends Error {
  constructor(readonly code: "type_not_allowed" | "too_large") {
    super(code);
    this.name = "AttachmentFileError";
  }
}

const isPdf = (f: Blob & { name?: string }) => f.type === "application/pdf" || /\.pdf$/i.test(f.name ?? "");
const isImage = (f: Blob & { name?: string }) =>
  f.type.startsWith("image/") || /\.(jpe?g|png|webp|heic|heif)$/i.test(f.name ?? "");

/** Whether the browser should even try this file (the server checks the real type from the bytes). */
export const isAcceptable = (f: Blob & { name?: string }) => isPdf(f) || isImage(f);

const decode = (b64: string): Uint8Array => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

/**
 * Shrink a photo to 2000 px on the long edge and re-encode it as JPEG. Re-encoding through a canvas also drops
 * EXIF (GPS, device) so nothing private rides along. A PDF is sent unchanged. HEIC works where the browser can decode it.
 */
export async function prepareFile(file: File): Promise<PreparedFile> {
  if (!isAcceptable(file)) throw new AttachmentFileError("type_not_allowed");
  if (isPdf(file)) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.byteLength > MAX_FILE_BYTES) throw new AttachmentFileError("too_large");
    return {
      name: file.name || "document.pdf",
      content_type: "application/pdf",
      data_base64: bytesToBase64(bytes),
      sha256: await sha256Hex(bytes),
      size: bytes.byteLength,
    };
  }
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new AttachmentFileError("type_not_allowed");
  }
  try {
    const stem = (file.name || "photo").replace(/\.[^.]*$/, "");
    const photo = toJpeg(bitmap, bitmap.width, bitmap.height, `${stem}.jpg`, PHOTO_EDGE);
    const thumb = toJpeg(bitmap, bitmap.width, bitmap.height, "thumb.jpg", THUMB_EDGE);
    const bytes = decode(photo.data_base64);
    if (bytes.byteLength > MAX_FILE_BYTES) throw new AttachmentFileError("too_large");
    const size = fitSize(bitmap.width, bitmap.height, PHOTO_EDGE);
    return {
      name: photo.name,
      content_type: photo.content_type,
      data_base64: photo.data_base64,
      thumb_base64: thumb.data_base64,
      width: size.width,
      height: size.height,
      sha256: await sha256Hex(bytes),
      size: bytes.byteLength,
    };
  } finally {
    bitmap.close();
  }
}
