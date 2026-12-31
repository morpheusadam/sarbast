import { staffReach } from "@sarbast/client-core";
import { useParams } from "@tanstack/react-router";
import type { ComponentType } from "react";
import { useCoreQuery } from "../lib";
import { SettingsScreen } from "../screens/settings";
import { useClassic } from "../shop";
import { ClassicCompanies } from "./office-companies";
import { ClassicAccount, ClassicBackup } from "./office-data";
import { ClassicGeneral, ClassicPrint, ClassicRates } from "./office-settings";
import { ClassicSms } from "./office-sms";

const SECTIONS: Record<string, ComponentType> = {
  company: ClassicGeneral,
  rates: ClassicRates,
  print: ClassicPrint,
  sms: ClassicSms,
  backup: ClassicBackup,
  account: ClassicAccount,
  companies: ClassicCompanies,
};

/**
 * The settings address in the simple shop: the full list of sections, with the old program's forms in the
 * sections it had. Staff with a limited role get only their own account.
 */
export function ClassicSettings() {
  const classic = useClassic();
  const restricted = staffReach(useCoreQuery("core.session.me", {}).data?.roles ?? []) !== null;
  if (classic && restricted) return <ClassicAccount />;
  return <SettingsScreen pages={classic ? SECTIONS : undefined} />;
}
