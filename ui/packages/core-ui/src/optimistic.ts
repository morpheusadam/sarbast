import type { QueryClient } from "@tanstack/react-query";

/** The part of a posted document the lists need to show a row. */
interface Posted {
  id: string;
  number: string;
  type: string;
}

function isPosted(value: unknown): value is Posted {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return typeof v.id === "string" && typeof v.number === "string" && typeof v.type === "string";
}

/**
 * RD-6: put a just-saved document at the top of the cached document lists so it shows before the
 * refetch returns. Only unfiltered lists (or ones filtered by this document type) are touched; the
 * invalidation that follows replaces the row with the server's version.
 */
export function insertPostedDocument(queryClient: QueryClient, result: unknown): boolean {
  if (!isPosted(result)) return false;
  let touched = false;
  for (const [key, data] of queryClient.getQueriesData<unknown[]>({ queryKey: ["cap", "core.document.list"] })) {
    if (!Array.isArray(data)) continue;
    const filter = (key[2] ?? {}) as Record<string, unknown>;
    const names = Object.keys(filter).filter((k) => filter[k] !== undefined);
    if (names.some((k) => k !== "type") || (filter.type !== undefined && filter.type !== result.type)) continue;
    if (data.some((row) => (row as { id?: string }).id === result.id)) continue;
    queryClient.setQueryData(key, [result, ...data]);
    touched = true;
  }
  return touched;
}
