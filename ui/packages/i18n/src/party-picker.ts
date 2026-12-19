import { useT } from "./translate";

/** The words of the person picker, in the live language. */
export function usePartyPickerTexts() {
  const t = useT();
  return {
    typeMore: (count: number) => t("kit.party_picker.type_more", { count }),
    searching: t("kit.party_picker.searching"),
    failed: t("kit.party_picker.failed"),
    empty: t("kit.party_picker.empty"),
    name: t("core.invoice.name"),
    phone: t("core.invoice.phone"),
    balance: t("core.invoice.party_balance"),
  };
}
