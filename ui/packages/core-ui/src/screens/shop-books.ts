/** Where the document behind a figure opens. */
export function bookPath(docType: string, docId: string, number: string) {
  if (docId && docType.startsWith("sale")) return { to: `/sales/${docId}` };
  if (docId && docType.startsWith("purchase")) return { to: `/purchases/${docId}` };
  return { to: "/documents", search: { number } };
}

/** Every page of a listing, one after another: print and Excel must not stop at the server's page size. */
export async function allPages<R, P extends { rows: R[]; total: number }>(fetch: (offset: number) => Promise<P>) {
  const first = await fetch(0);
  const rows = [...first.rows];
  while (rows.length < first.total) {
    const next = await fetch(rows.length);
    if (!next.rows.length) break;
    rows.push(...next.rows);
  }
  return { ...first, rows };
}

/** Below 600px a table row becomes a card: its cells wrap instead of the table scrolling sideways. */
export const PHONE_CARDS =
  "max-md:[&_table]:block max-md:[&_thead]:hidden max-md:[&_tbody]:block max-md:[&_tfoot]:block max-md:[&_tr]:flex max-md:[&_tr]:h-auto max-md:[&_tr]:flex-wrap max-md:[&_tr]:items-baseline max-md:[&_tr]:gap-x-4 max-md:[&_tr]:px-3 max-md:[&_tr]:py-2 max-md:[&_td]:block max-md:[&_td]:h-auto max-md:[&_td]:w-auto max-md:[&_td]:min-w-0 max-md:[&_td]:max-w-full max-md:[&_td]:p-0 max-md:[&_td]:whitespace-normal max-md:[&_td:empty]:hidden";
