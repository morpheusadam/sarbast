import type { MessageKey } from "@sarbast/i18n";
import type { ModuleRoute, NavItem, UiModule } from "@sarbast/sdk";
import { ArrowLeftRight, BarChart3, House, Inbox, Package, Settings, ShoppingCart, Users } from "lucide-react";
import { HomeScreen } from "./screens/home";
import { placeholderScreen } from "./screens/placeholder";

export { HomeScreen } from "./screens/home";

interface Destination {
  id: string;
  path: string;
  key: MessageKey;
  icon: NavItem["icon"];
  order: number;
  placement: NavItem["placement"];
  bottomBar?: boolean;
  short?: MessageKey;
}

const destinations: readonly Destination[] = [
  { id: "home", path: "/", key: "shell.nav.home", icon: House, order: 0, placement: "primary", bottomBar: true },
  {
    id: "sell",
    path: "/sell",
    key: "shell.nav.sell",
    icon: ShoppingCart,
    order: 10,
    placement: "primary",
    bottomBar: true,
  },
  {
    id: "contacts",
    path: "/contacts",
    key: "shell.nav.contacts",
    icon: Users,
    order: 20,
    placement: "primary",
    bottomBar: true,
  },
  { id: "stock", path: "/stock", key: "shell.nav.stock", icon: Package, order: 30, placement: "primary" },
  {
    id: "money",
    path: "/money",
    key: "shell.nav.money",
    short: "shell.nav.money_short",
    icon: ArrowLeftRight,
    order: 40,
    placement: "primary",
    bottomBar: true,
  },
  { id: "reports", path: "/reports", key: "shell.nav.reports", icon: BarChart3, order: 50, placement: "primary" },
  { id: "inbox", path: "/inbox", key: "shell.nav.inbox", icon: Inbox, order: 60, placement: "secondary" },
  { id: "settings", path: "/settings", key: "shell.nav.settings", icon: Settings, order: 90, placement: "secondary" },
];

const nav: NavItem[] = destinations.map((d) => ({
  id: d.id,
  path: d.path,
  labelKey: d.key,
  shortLabelKey: d.short,
  icon: d.icon,
  order: d.order,
  placement: d.placement,
  bottomBar: d.bottomBar,
}));

const routes: ModuleRoute[] = destinations.map((d) => ({
  path: d.path,
  titleKey: d.key,
  component: d.id === "home" ? HomeScreen : placeholderScreen(d.key),
}));

/** The core module: home and the empty M0 destinations. */
export const coreModule: UiModule = { id: "core", nav, routes };
