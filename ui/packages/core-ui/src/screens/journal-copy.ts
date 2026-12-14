import type { JournalDetail } from "@sarbast/client-core";

let seed: JournalDetail | null = null;

/** Hand a posted entry to the manual-journal form, which takes it once when it opens. */
export function copyAsNewJournal(detail: JournalDetail): void {
  seed = detail;
}

/** The entry waiting to be copied, if any; reading it clears it. */
export function takeJournalSeed(): JournalDetail | null {
  const taken = seed;
  seed = null;
  return taken;
}
