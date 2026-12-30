/**
 * Adapters of the `stock` area package. Owner: the `stock` package (not glue).
 *
 * UI capability ids (docs/DECISIONS.md, "Capability ownership"):
 *   - core.item.list
 *   - core.item.create
 *   - core.item.update, core.item.query/get/picture/delete
 *   - core.barcode.assign, core.price.*, core.reorder.*
 *   - core.stock.moves, core.stock.levels
 *   - core.warehouse.*, core.stocktransfer.*
 *   - core.stockcount.*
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
  "core.item.query": (input, api) => api.cap("sb_stock.item.query", input ?? {}),
  "core.item.get": (input, api) => api.cap("sb_stock.item.get", input ?? {}),
  "core.item.picture": (input, api) => api.cap("sb_stock.item.picture", input ?? {}),
  "core.item.delete": (input, api) => api.cap("sb_stock.item.delete", input ?? {}),
  "core.stock.journal": (input, api) => api.cap("sb_stock.stock.journal", input ?? {}),
  "core.stock.move_get": (input, api) => api.cap("sb_stock.stock.move_get", input ?? {}),
  "core.warehouse.goods": (input, api) => api.cap("sb_stock.warehouse.goods", input ?? {}),
  "core.warehouse.delete": (input, api) => api.cap("sb_stock.warehouse.delete", input ?? {}),
  "core.barcode.assign": (input, api) => api.cap("sb_stock.barcode.assign", input ?? {}),
  "core.price.settings_get": (input, api) => api.cap("sb_stock.price.settings_get", input ?? {}),
  "core.price.settings_save": (input, api) => api.cap("sb_stock.price.settings_save", input ?? {}),
  "core.price.levels": (input, api) => api.cap("sb_stock.price.levels", input ?? {}),
  "core.price.level_set": (input, api) => api.cap("sb_stock.price.level_set", input ?? {}),
  "core.price.bulk": (input, api) => api.cap("sb_stock.price.bulk", input ?? {}),
  "core.price.batches": (input, api) => api.cap("sb_stock.price.batches", input ?? {}),
  "core.price.undo": (input, api) => api.cap("sb_stock.price.undo", input ?? {}),
  "core.reorder.suggest": (input, api) => api.cap("sb_stock.reorder.suggest", input ?? {}),
  "core.reorder.idle": (input, api) => api.cap("sb_stock.reorder.idle", input ?? {}),
  "core.stock.moves": (input, api) => api.cap("sb_stock.stock.moves", input ?? {}),
  "core.stock.levels": (_input, api) => api.cap("sb_stock.stock.levels", {}),
  "core.warehouse.list": (_input, api) => api.cap("sb_stock.warehouse.list", {}),
  "core.warehouse.save": (input, api) => api.cap("sb_stock.warehouse.save", input),
  "core.stocktransfer.list": (_input, api) => api.cap("sb_stock.transfer.list", {}),
  "core.stocktransfer.save": (input, api) => api.cap("sb_stock.transfer.save", input),
  "core.stocktransfer.void": (input, api) => api.cap("sb_stock.transfer.void", input),
  "core.stockcount.get": (input, api) => api.cap("sb_stock.count.get", input ?? {}),
  "core.stockcount.list": (_input, api) => api.cap("sb_stock.count.list", {}),
  "core.stockcount.quick": (input, api) => api.cap("sb_stock.count.quick", input),
  "core.stockcount.save": (input, api) => api.cap("sb_stock.count.save", input),
  "core.import.preview": (input: ImportInput, api) => importCap(input, "preview", api),
  "core.import.commit": (input: ImportInput, api) => importCap(input, "commit", api),
};
