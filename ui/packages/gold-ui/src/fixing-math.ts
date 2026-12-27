/** F56: the rate shown after switching karat. A missing or zero table rate must never wipe what the user already typed. */
export function rateAfterKaratChange(current: string, tableRate: string | undefined): string {
  return tableRate && !/^0+$/.test(tableRate) ? tableRate : current;
}
