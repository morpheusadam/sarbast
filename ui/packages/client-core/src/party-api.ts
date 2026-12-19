import { useMemo } from "react";
import { capCall, useCoreClient } from "./client";
import type { PartySearchHit, PartySearchInput } from "./draft/core";

/** The two person-search calls bound to the app client, for the `PartyPicker`. */
export function usePartyApi() {
  const client = useCoreClient();
  return useMemo(
    () => ({
      search: (input: PartySearchInput): Promise<{ items: PartySearchHit[]; total_matches: number }> =>
        capCall(client, "core.party.search", input),
      count: (input: Omit<PartySearchInput, "q" | "limit" | "ids">): Promise<{ total: number }> =>
        capCall(client, "core.party.count", input),
    }),
    [client],
  );
}
