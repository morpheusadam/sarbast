import { decDiv, decMul } from "@sarbast/client-core";

/** Grams in one mazaneh (the Iranian mithqal) of 750 purity (D9: default of the company profile). */
export const MAZANEH_GRAMS = "4.3318";
/** The purity, per mille, a mazaneh weight is told in. */
export const MAZANEH_PERMILLE = 750;
/** Grams in a troy ounce. */
export const OUNCE_GRAMS = "31.1035";
/** One ounce price as a price per kilogram of 995 gold: ounce x this (D9). */
export const KG_995_FACTOR = "31.99";

const perMille = (karat: number) => String(Math.round((karat / 24) * 1000));

/** Grams of the given purity (per mille) in a number of mazaneh: mazaneh x 4.3318 x (750 / purity). */
export function mazanehToGrams(mazaneh: string, purity = MAZANEH_PERMILLE, mazanehGrams = MAZANEH_GRAMS): string {
  return decDiv(decMul(decMul(mazaneh, mazanehGrams, 6), String(MAZANEH_PERMILLE), 6), String(purity), 3);
}

/** The inverse: how many mazaneh a weight of the given purity makes. */
export function gramsToMazaneh(grams: string, purity = MAZANEH_PERMILLE, mazanehGrams = MAZANEH_GRAMS): string {
  return decDiv(decMul(grams, String(purity), 6), decMul(mazanehGrams, String(MAZANEH_PERMILLE), 6), 4);
}

/** A voucher weight told in mazaneh of a karat, as grams of that karat. */
export const mazanehOfKaratToGrams = (mazaneh: string, karat: number, mazanehGrams = MAZANEH_GRAMS) =>
  mazanehToGrams(mazaneh, Number(perMille(karat)), mazanehGrams);

/** A price per mazaneh as a price per gram (price / 4.3318). */
export function perGramFromMazaneh(price: string, mazanehGrams = MAZANEH_GRAMS, scale = 2): string {
  return decDiv(price, mazanehGrams, scale);
}

/** Weight of one purity as the weight of another with the same fine gold. */
export function convertPurity(grams: string, fromPermille: number, toPermille: number): string {
  return decDiv(decMul(grams, String(fromPermille), 6), String(toPermille), 3);
}

/** USD per gram of 999.9 gold from an ounce price. */
export const ounceToUsdPerGram = (ounce: string) => decDiv(ounce, OUNCE_GRAMS, 4);

/** USD per kilogram of 995 gold from an ounce price. */
export const ounceToKg995 = (ounce: string) => decMul(ounce, KG_995_FACTOR, 2);

/** The weight a total buys at a price per gram. */
export const weightFromTotal = (total: string, pricePerGram: string) => decDiv(total, pricePerGram, 3);
