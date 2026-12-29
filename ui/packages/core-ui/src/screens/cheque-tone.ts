import type { ChequeStatus } from "@sarbast/client-core";
import type { Tone } from "@sarbast/ui-kit";

export const CHEQUE_TONE: Record<ChequeStatus, Tone> = {
  on_hand: "info",
  deposited: "warning",
  cleared: "profit",
  bounced: "loss",
  issued: "info",
  paid: "profit",
  endorsed: "neutral",
  returned: "neutral",
};
