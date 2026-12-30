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
  rates: ClassicRates,
  print: ClassicPrint,
  sms: ClassicSms,
  backup: ClassicBackup,
  account: ClassicAccount,
  companies: ClassicCompanies,
};

/**
 * The settings address in the simple shop: each of the old pages alone, without the long side list; every
 * other section stays the full one. Staff with a limited role get only their own account.
 */
export function ClassicSettings() {
  const { section } = useParams({ strict: false }) as { section?: string };
  const classic = useClassic();
  const restricted = staffReach(useCoreQuery("core.session.me", {}).data?.roles ?? []) !== null;
  const Page = section ? SECTIONS[section] : restricted ? ClassicAccount : ClassicGeneral;
  return classic && Page && (!restricted || Page === ClassicAccount) ? <Page /> : <SettingsScreen />;
}
