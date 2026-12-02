/**
 * L1 contracts shared by every UI package. Modules (core-ui, gold-ui, later
 * vertical modules) describe themselves with a UiModule; the shell turns the
 * list into navigation and routes. Nothing here imports a module.
 */
import type { ComponentType, SVGProps } from "react";

export type { CallOptions, ErrorEnvelope, Result, Transport } from "@sarbast/client-core/contract";

export type IconComponent = ComponentType<SVGProps<SVGSVGElement>>;

/** Where a destination shows: always visible, or under "More" on phones. */
export type NavPlacement = "primary" | "secondary";

export interface NavItem {
  id: string;
  path: string;
  /** Message key (validated by a unit test against the catalog). */
  labelKey: string;
  /** Shorter label for the phone bottom bar, when the full one is long. */
  shortLabelKey?: string;
  icon: IconComponent;
  placement: NavPlacement;
  /** Order in the rail and bottom bar; lower first. */
  order: number;
  /** Shown in the phone bottom bar (max 4 + More). */
  bottomBar?: boolean;
  /** Mirror the icon in RTL (direction-bearing icons only, UXR-R08). */
  mirrorInRtl?: boolean;
}

/** `default` = rail + top bar; `counter` = full-width POS layout (UX-Blueprint §6.4). */
export type RouteLayout = "default" | "counter";

export interface ModuleRoute {
  path: string;
  component: ComponentType;
  layout?: RouteLayout;
  /** Message key of the page title. */
  titleKey: string;
}

export interface UiModule {
  id: string;
  nav: readonly NavItem[];
  routes: readonly ModuleRoute[];
}
