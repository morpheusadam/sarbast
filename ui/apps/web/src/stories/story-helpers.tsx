import { type Locale, setAppLocale } from "@sarbast/i18n";
import { MockTransport } from "@sarbast/mock-backend";
import { App, type Theme, usePrefs } from "@sarbast/shell";
import { useLayoutEffect } from "react";
import { modules } from "../composition";

/** The full shell on MockTransport, in a fixed locale and theme. */
export function ShellStory({ locale, theme, path = "/" }: { locale: Locale; theme: Theme; path?: string }) {
  useLayoutEffect(() => {
    setAppLocale(locale);
    usePrefs.getState().setTheme(theme);
  }, [locale, theme]);
  return (
    <App
      key={path}
      transport={new MockTransport({ latencyMs: 0 })}
      modules={modules}
      history="memory"
      initialPath={path}
    />
  );
}
