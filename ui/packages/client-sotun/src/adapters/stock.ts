/**
 * Adapters of the `stock` area package. Owner: the `stock` package (not glue).
 *
 * UI capability ids (docs/DECISIONS.md, "Capability ownership"):
 *   - core.item.list
 *   - core.item.create
 *   - core.item.update
 *   - core.stock.moves
 *   - core.stockcount.get
 *   - core.stockcount.save
 *   - core.import.preview
 *   - core.import.commit
 *
 * The `sb_stock.*` capabilities answer in the UI contract's shapes (`Item`, `StockMove`,
 * `StockCount`, `ImportPreview`). The import ids are shared by two areas: `target: "parties"`
 * goes to `sb_party.import.*`, `target: "items"` to `sb_stock.import.*`.
 */
import { errorEnvelope } from "@sarbast/client-core";
import { SotunError } from "../errors";
import type { AdapterMap, Api } from "../registry";

type ImportInput = { target?: string; text?: string };

function importCap(input: ImportInput | undefined, step: "preview" | "commit", api: Api): Promise<unknown> {
  const target = input?.target;
  const area = target === "parties" ? "sb_party" : target === "items" ? "sb_stock" : null;
  if (!area) {
    const error = errorEnvelope("validation", "validation", { retryable: false });
    error.issues = [{ path: "target", code: "validation", params: { value: String(target) } }];
    throw new SotunError(error);
  }
  return api.cap(`${area}.import.${step}`, { text: input?.text ?? "" });
}

export const adapters: AdapterMap = {
  "core.item.list": (_input, api) => api.cap("sb_stock.item.list", {}),
  "core.item.create": (input, api) => api.cap("sb_stock.item.create", input),
  "core.item.update": (input, api) => api.cap("sb_stock.item.update", input),
  "core.stock.moves": (_input, api) => api.cap("sb_stock.stock.moves", {}),
  "core.stockcount.get": (_input, api) => api.cap("sb_stock.count.get", {}),
  "core.stockcount.save": (input, api) => api.cap("sb_stock.count.save", input),
  "core.import.preview": (input: ImportInput, api) => importCap(input, "preview", api),
  "core.import.commit": (input: ImportInput, api) => importCap(input, "commit", api),
};
