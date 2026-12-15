import { type DecStr, decAdd, decCmp, decDiv, decMul, decSub } from "@sarbast/client-core";

export interface AlloyIn {
  lines: readonly { weight: DecStr; purity: DecStr }[];
  /** Purity every melt must reach, per mille (Tahesab: 750). */
  base: DecStr;
  /** Purity of the ingot in stock, per mille (Tahesab: 995). */
  ingot: DecStr;
  /** Share of the alloy load that is silver, in percent; the rest is copper. */
  silverShare: DecStr;
}

export interface AlloyOut {
  totalWeight: DecStr;
  fine: DecStr;
  /** Weighted mean purity of the lines, per mille. */
  average: DecStr;
  /** Ingot to add when the mean is below the base. */
  ingotLoad: DecStr;
  /** Copper plus silver to add when the mean is above the base. */
  alloyLoad: DecStr;
  silverLoad: DecStr;
  copperLoad: DecStr;
  /** Fine weight expressed at the base purity. */
  atBase: DecStr;
  /** Weight of the melt once the load is added. */
  finalWeight: DecStr;
}

const ZERO = "0" as DecStr;

/** Alloy sums in decimals (no floats): how much ingot, copper and silver bring a melt to the base purity. */
export function alloyCalc(input: AlloyIn): AlloyOut {
  let totalWeight: string = ZERO;
  let fine: string = ZERO;
  for (const l of input.lines) {
    totalWeight = decAdd(totalWeight, l.weight);
    fine = decAdd(fine, decDiv(decMul(l.weight, l.purity, 6), "1000", 3));
  }
  const empty = decCmp(totalWeight, "0") <= 0;
  const average = empty ? ZERO : decDiv(decMul(fine, "1000", 3), totalWeight, 1);
  let ingotLoad: string = ZERO;
  let alloyLoad: string = ZERO;
  const baseOk = decCmp(input.base, "0") > 0;
  if (!empty && baseOk) {
    const cmp = decCmp(average, input.base);
    if (cmp < 0 && decCmp(input.ingot, input.base) > 0) {
      const need = decSub(decMul(input.base, totalWeight, 3), decMul(fine, "1000", 3));
      ingotLoad = decDiv(need, decSub(input.ingot, input.base), 3);
    } else if (cmp > 0) {
      alloyLoad = decSub(decDiv(decMul(fine, "1000", 3), input.base, 3), totalWeight);
    }
  }
  const silverLoad = decDiv(decMul(alloyLoad, input.silverShare, 3), "100", 3);
  const copperLoad = decSub(alloyLoad, silverLoad);
  const atBase = baseOk ? decDiv(decMul(fine, "1000", 3), input.base, 3) : ZERO;
  return {
    totalWeight: totalWeight as DecStr,
    fine: fine as DecStr,
    average: average as DecStr,
    ingotLoad: ingotLoad as DecStr,
    alloyLoad: alloyLoad as DecStr,
    silverLoad: silverLoad as DecStr,
    copperLoad: copperLoad as DecStr,
    atBase: atBase as DecStr,
    finalWeight: decAdd(decAdd(totalWeight, ingotLoad), alloyLoad) as DecStr,
  };
}
