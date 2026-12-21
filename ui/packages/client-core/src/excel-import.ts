import { type TypedClient, capCall } from "./client";
import type { CoreCapabilities, ExcelChangesetDetail } from "./draft";
/** Base64 of raw bytes (the server takes the workbook inside the JSON body). */
export function bytesToB64(bytes: Uint8Array): string {
  let bin = "";
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) bin += String.fromCharCode(...bytes.subarray(i, i + step));
  return btoa(bin);
}
/** The last part of a file path, either separator. */
export function baseName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}
/**
 * Stage one Excel file for review. Used by the manual import button and by the desktop folder
 * watcher (X4): both end in the same changeset; nothing is applied here.
 */
export function ingestExcelFile(
  client: TypedClient<CoreCapabilities>,
  bytes: Uint8Array,
  path: string,
): Promise<ExcelChangesetDetail> {
  return capCall(client, "core.excel.ingest", { bytes_b64: bytesToB64(bytes), file_name: baseName(path) });
}
