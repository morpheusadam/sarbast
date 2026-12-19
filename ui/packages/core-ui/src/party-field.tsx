import { type PartySearchHit, type PartySearchInput, usePartyApi } from "@sarbast/client-core";
import { usePartyPickerTexts } from "@sarbast/i18n";
import { Amount, PartyPicker } from "@sarbast/ui-kit";
import type { ComponentProps } from "react";
import { moneyTone, useMoney } from "./lib";

type Filter = Pick<PartySearchInput, "kind" | "staff" | "role" | "all">;
/**
 * The person box of the entry screens: searches the people on the server (most recently used first)
 * and shows each one's phone and balance.
 */
export function PartyField({
  filter,
  ...rest
}: { filter?: Filter } & Omit<
  ComponentProps<typeof PartyPicker<PartySearchHit, Filter>>,
  "api" | "filter" | "texts" | "balance"
>) {
  const api = usePartyApi();
  const texts = usePartyPickerTexts();
  const money = useMoney();
  return (
    <PartyPicker<PartySearchHit, Filter>
      {...rest}
      api={api}
      filter={filter ?? {}}
      texts={texts}
      balance={(p) => <Amount value={money.amount(p.balance)} tone={moneyTone(p.balance)} />}
    />
  );
}
