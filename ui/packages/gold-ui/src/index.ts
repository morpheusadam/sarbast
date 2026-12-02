import type { UiModule } from "@sarbast/sdk";
import { Store } from "lucide-react";
import { CounterScreen } from "./counter";

/** Gold/Jewelry module manifest; only composition.ts in the app imports it. */
export const goldModule: UiModule = {
  id: "gold",
  nav: [{ id: "counter", path: "/counter", labelKey: "gold.nav.counter", icon: Store, order: 5, placement: "primary" }],
  routes: [{ path: "/counter", component: CounterScreen, layout: "counter", titleKey: "gold.nav.counter" }],
};
