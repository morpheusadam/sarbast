import { type Company, type CountryProfile, type EditionProfileId } from "@sarbast/client-core";
import { type useDynamicT } from "../lib";
import { type CORE_COA_TEMPLATES, defaultTemplate, resolveCoa, templatesFor } from "./coa-templates";
import { coreSystemNames, goldSystemNames } from "./setup-defaults";

/** What `core.setup.complete` is sent for a new company: the wizard's answers, or the sample company's. */
export function setupInput(
  t: Parameters<typeof coreSystemNames>[0],
  dt: ReturnType<typeof useDynamicT>,
  id: string,
  company: Company,
  profile: CountryProfile,
  coaAll: typeof CORE_COA_TEMPLATES,
  picked?: (typeof CORE_COA_TEMPLATES)[number],
) {
  const fits = templatesFor(coaAll, id);
  return {
    company,
    profile,
    gold: false,
    edition_profile: id as EditionProfileId,
    cash_box_name: t("core.setup.cash_box_name"),
    system_names: {
      ...coreSystemNames(t),
      fx_clearing: t("core.setup.sys.fx_clearing"),
      cheques_on_hand: t("core.setup.sys.cheques_on_hand"),
      cheques_payable: t("core.setup.sys.cheques_payable"),
      general_expense: t("core.setup.sys.general_expense"),
      other_income: t("core.setup.sys.other_income"),
      fx_gain_loss: t("core.setup.sys.fx_gain_loss"),
      ...(id === "gold" ? goldSystemNames(t) : {}),
    },
    coa: resolveCoa(picked && fits.includes(picked) ? picked : defaultTemplate(coaAll, id), (k) => dt(k)),
  };
}
