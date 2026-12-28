import { CapabilityError, errorEnvelope, TransportProvider } from "@sarbast/client-core";
import type { Transport } from "@sarbast/client-core/contract";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, it } from "vitest";
import { useServerLost } from "./offline";

it("says the server is lost after a failed read and clears itself once it answers", async () => {
  let up = false;
  const transport = {
    kind: "http",
    call: async () =>
      up ? { ok: true, value: {} } : { ok: false, error: errorEnvelope("transport.offline", "unavailable") },
  } as unknown as Transport;
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queries}>
      <TransportProvider transport={transport}>{children}</TransportProvider>
    </QueryClientProvider>
  );
  const { result } = renderHook(() => useServerLost(20), { wrapper });
  expect(result.current).toBe(false);
  await act(async () => {
    await queries
      .fetchQuery({
        queryKey: ["x"],
        queryFn: () => Promise.reject(new CapabilityError(errorEnvelope("transport.offline", "unavailable"))),
      })
      .catch(() => {});
  });
  expect(result.current).toBe(true);
  await new Promise((r) => setTimeout(r, 60));
  expect(result.current).toBe(true);
  up = true;
  await waitFor(() => expect(result.current).toBe(false));
});
