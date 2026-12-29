/** The shop edition's answers: a small copy of the server's question kinds over the mock books. */
import type { AssistantAnswer } from "@sarbast/client-core";
import { type Store } from "./store";
import { big } from "./util";

export function shopAnswer(store: Store, question: string): AssistantAnswer | null {
  const q = question.replace(/ي/g, "ی").replace(/ك/g, "ک").toLowerCase();
  const item = store.items.find((i) => q.includes(i.name.toLowerCase()));
  if (item && /چند تا|چندتا|موجودی|how many|stock/.test(q))
    return { key: "item_stock", params: { name: item.name, count: item.on_hand }, rows: [], link: "/stock" };
  if (/بدهکار|owes/.test(q)) {
    const debtors = store.parties
      .filter((p) => big(p.balance) > 0n)
      .sort((a, b) => (big(b.balance) > big(a.balance) ? 1 : -1));
    const top = debtors[0];
    if (!top) return null;
    return {
      key: "top_debtor",
      params: { name: top.name, amount: top.balance.minor },
      rows: debtors.slice(0, 5).map((p) => ({ label: p.name, amount: p.balance.minor, link: `/contacts/${p.id}` })),
      link: `/contacts/${top.id}`,
    };
  }
  return null;
}
