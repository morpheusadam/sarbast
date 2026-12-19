import { queryOptions } from "@tanstack/react-query";
import { createContext, createElement, type ReactNode, useContext } from "react";
import type { CallOptions, CapabilityMap, CoreCapabilities, ErrorEnvelope, Result, Transport } from "./draft";

/** Stable JSON: object keys sorted, so equal inputs give equal query keys. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) => {
    if (v && typeof v === "object" && !Array.isArray(v)) {
      return Object.fromEntries(
        Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
      );
    }
    return v;
  });
}

/** Thrown inside TanStack Query functions so error boundaries see the envelope. */
export class CapabilityError extends Error {
  readonly envelope: ErrorEnvelope;
  constructor(envelope: ErrorEnvelope) {
    super(envelope.code);
    this.name = "CapabilityError";
    this.envelope = envelope;
  }
}

export interface TypedClient<M extends CapabilityMap> {
  readonly transport: Transport;
  call<K extends keyof M & string>(id: K, input: M[K]["input"], options?: CallOptions): Promise<Result<M[K]["output"]>>;
}

export function createClient<M extends CapabilityMap>(transport: Transport): TypedClient<M> {
  return {
    transport,
    call: (id, input, options) => transport.call(id, input, options) as never,
  };
}

/** Query options for a read capability; key = ["cap", id, canonicalJson(input)]. */
export function capQuery<M extends CapabilityMap, K extends keyof M & string>(
  client: TypedClient<M>,
  id: K,
  input: M[K]["input"],
) {
  return queryOptions({
    queryKey: ["cap", id, canonicalJson(input)] as const,
    // The abort signal is deliberately not passed on: when it is, TanStack Query
    // cancels the fetch the moment the last observer unmounts and reverts the query
    // to "pending". On a route change the next screen subscribes to the same key in
    // that very tick, joins the doomed fetch and then sits on a skeleton forever.
    queryFn: async (): Promise<M[K]["output"]> => {
      const result = await client.call(id, input);
      if (!result.ok) throw new CapabilityError(result.error);
      return result.value;
    },
  });
}

/** Run a capability and unwrap the result; throws CapabilityError (for useMutation). */
export async function capCall<M extends CapabilityMap, K extends keyof M & string>(
  client: TypedClient<M>,
  id: K,
  input: M[K]["input"],
  options?: CallOptions,
): Promise<M[K]["output"]> {
  const result = await client.call(id, input, options);
  if (!result.ok) throw new CapabilityError(result.error);
  return result.value;
}

const TransportContext = createContext<Transport | null>(null);

export function TransportProvider({ transport, children }: { transport: Transport; children: ReactNode }) {
  return createElement(TransportContext.Provider, { value: transport }, children);
}

export function useTransport(): Transport {
  const transport = useContext(TransportContext);
  if (!transport) throw new Error("TransportProvider is missing");
  return transport;
}

export function useCoreClient(): TypedClient<CoreCapabilities> {
  return createClient<CoreCapabilities>(useTransport());
}
