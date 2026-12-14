import type { MenuNode } from "@sarbast/sdk";

/** Small builders so the profile trees read as a table of contents. */
export const section = (id: string, labelKey: string, children: MenuNode[]): MenuNode => ({
  id: `group-${id}`,
  labelKey,
  children,
});

/** A screen with a module nav item (the shell takes its icon from there). */
export const route = (id: string, path: string, labelKey = `core.nav.${id.replace("-", "_")}`): MenuNode => ({
  id,
  labelKey,
  target: { kind: "route", path },
});

/** A command-palette action (carries its own icon and path). */
export const cmd = (id: string, labelKey: string): MenuNode => ({
  id: `cmd-${id}`,
  labelKey,
  target: { kind: "command", id },
});

/** An entry of the reports hub. */
export const rep = (id: string): MenuNode => ({
  id: `report-${id}`,
  labelKey: `core.report.name.${id}`,
  target: { kind: "report", id },
});

export const reportGroup = (groupId: string, ids: string[]): MenuNode =>
  section(`reports-${groupId}`, `core.report.group.${groupId}`, ids.map(rep));
