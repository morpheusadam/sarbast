import { DirectionProvider } from "@base-ui/react/direction-provider";
import { TransportProvider } from "@sarbast/client-core";
import { dirOf, useDigitSet, useLocale } from "@sarbast/i18n";
import type { Transport } from "@sarbast/sdk";
import { useLookPrefs } from "@sarbast/ui-kit";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { type ReactNode, useEffect, useState } from "react";
import { KitProviders } from "./kit-labels";
import { usePrefs } from "./prefs";

/** Keeps <html lang dir data-theme data-density data-text data-digits data-ui data-edition> in step with the stores. */
function DocumentAttributes() {
  const locale = useLocale();
  const digits = useDigitSet();
  const theme = usePrefs((s) => s.theme);
  const density = usePrefs((s) => s.density);
  const textSize = usePrefs((s) => s.textSize);
  const classic = usePrefs((s) => s.classicLayout);
  const edition = usePrefs((s) => s.editionProfile);
  useLookPrefs();
  useEffect(() => {
    const root = document.documentElement;
    root.lang = locale;
    root.dir = dirOf(locale);
    root.dataset.digits = digits;
    root.dataset.theme = theme;
    root.dataset.density = density;
    root.dataset.text = textSize;
    root.dataset.ui = classic ? "classic" : "current";
    root.dataset.edition = edition;
  }, [locale, digits, theme, density, textSize, classic, edition]);
  return null;
}

export function AppProviders({ transport, children }: { transport: Transport; children: ReactNode }) {
  const locale = useLocale();
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          // the server may be this very computer: "no internet" must not hold its answers back
          queries: { staleTime: 30_000, retry: 1, networkMode: "always" },
          mutations: { networkMode: "always" },
        },
      }),
  );
  return (
    <QueryClientProvider client={queryClient}>
      <TransportProvider transport={transport}>
        <DirectionProvider direction={dirOf(locale)}>
          <DocumentAttributes />
          <KitProviders>{children}</KitProviders>
        </DirectionProvider>
      </TransportProvider>
    </QueryClientProvider>
  );
}
