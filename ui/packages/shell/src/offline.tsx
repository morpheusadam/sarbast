import { CapabilityError, useCoreClient } from "@sarbast/client-core";
import { useT } from "@sarbast/i18n";
import { useQueryClient } from "@tanstack/react-query";
import { WifiOff } from "lucide-react";
import { useEffect, useState } from "react";

const RETRY_MS = 5000;
const unreachable = (e: unknown) => e instanceof CapabilityError && e.envelope.code === "transport.offline";

/** True from the first call that could not reach the server until it answers again. */
export function useServerLost(retryMs = RETRY_MS): boolean {
  const queries = useQueryClient();
  const client = useCoreClient();
  const [lost, setLost] = useState(false);

  useEffect(() => {
    const seen = (error: unknown) => {
      if (unreachable(error)) setLost(true);
    };
    const offQueries = queries.getQueryCache().subscribe((e) => {
      if (e.type === "updated" && (e.action.type === "error" || e.action.type === "failed")) seen(e.action.error);
    });
    const offMutations = queries.getMutationCache().subscribe((e) => {
      if (e.type === "updated" && e.action.type === "error") seen(e.action.error);
    });
    return () => {
      offQueries();
      offMutations();
    };
  }, [queries]);

  useEffect(() => {
    if (!lost) return;
    let live = true;
    const ask = async () => {
      const r = await client.call("core.system.hello", {});
      if (!live || (!r.ok && r.error.code === "transport.offline")) return;
      setLost(false);
      // what failed or grew old meanwhile is read again
      void queries.invalidateQueries();
    };
    const timer = setInterval(() => void ask(), retryMs);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [lost, client, queries, retryMs]);

  return lost;
}

/** The strip under the header while the server cannot be reached; it leaves by itself. */
export function OfflineBanner() {
  const t = useT();
  const lost = useServerLost();
  return (
    <div role="status">
      {lost ? (
        <p
          className="flex items-center gap-2 border-b border-warning bg-card px-4 py-2 text-small"
          data-testid="offline-banner"
        >
          <WifiOff aria-hidden className="size-4 shrink-0 text-warning" />
          {t("shell.offline.banner")}
        </p>
      ) : null}
    </div>
  );
}
