import type { MessageKey } from "./catalog";

type Params = Readonly<Record<string, string | number>>;

/** The parts of a capability error envelope the resolver reads. */
export interface ErrorShape {
  code: string;
  params?: Params;
  issues?: readonly { code: string; params?: Params }[];
}

export interface ResolvedError {
  key: MessageKey;
  params?: Params;
}

const clean = (code: string) => code.replace(/[^a-z0-9_.]/g, "_");

/** Message keys tried for one error code, most specific first. */
export function errorKeyCandidates(code: string): string[] {
  const c = clean(code);
  const bare = c.replace(/^gold\./, "");
  const out = [`core.error.${c}`, `gold.error.${bare}`];
  if (/(^|\.)party_required$/.test(bare)) out.push("core.error.party.required");
  return out;
}

/**
 * Error resolver chain (FAM-9): the first issue's code, then the top-level code, each tried against
 * the core then gold error catalogues; null means "use the generic message".
 */
export function resolveErrorKey(error: ErrorShape, isKey: (key: string) => key is MessageKey): ResolvedError | null {
  const first = error.code === "validation" ? error.issues?.[0] : undefined;
  const chain = first ? [first, error] : [error];
  for (const link of chain) {
    for (const key of errorKeyCandidates(link.code)) {
      if (isKey(key)) return { key, params: link.params };
    }
  }
  return null;
}
