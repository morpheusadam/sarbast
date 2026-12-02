import { createClient, type TypedClient, useTransport } from "@sarbast/client-core";
import type { GoldCapabilities } from "./draft";

export type * from "./draft";

export function useGoldClient(): TypedClient<GoldCapabilities> {
  return createClient<GoldCapabilities>(useTransport());
}
