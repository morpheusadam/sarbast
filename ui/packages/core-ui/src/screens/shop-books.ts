/** Where the document behind a figure opens. */
export function bookPath(docType: string, docId: string, number: string) {
  if (docId && docType.startsWith("sale")) return { to: `/sales/${docId}` };
  if (docId && docType.startsWith("purchase")) return { to: `/purchases/${docId}` };
  return { to: "/documents", search: { number } };
}
