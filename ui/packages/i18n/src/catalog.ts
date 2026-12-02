/**
 * Raw message catalogs. Used by tooling (feature-check page, i18n check, tests);
 * screens use the typed `useT()` hook instead.
 */
import ckb from "../messages/ckb.json" with { type: "json" };
import en from "../messages/en.json" with { type: "json" };
import fa from "../messages/fa.json" with { type: "json" };

export type Catalog = Readonly<Record<string, string>>;

export const catalogs: Readonly<Record<"en" | "fa" | "ckb", Catalog>> = { en, fa, ckb };

/** Every user-facing message key (the English catalog is the source of truth). */
export type MessageKey = Exclude<keyof typeof en, "$schema">;
