/**
 * Desktop adapter for the Live Excel Folder watcher (Excel live sync P3).
 *
 * The Tauri shell injects a `DesktopBridge` (invoke + listen). On the web and in the mock build
 * there is no bridge, so every call is a harmless no-op that reports `unsupported`.
 * Command and event names mirror `server/crates/sarbast-excel-watch` (commands.rs / service.rs).
 */

export const EXCEL_EVENT_CHANGED = "excel-sync://changed";
export const EXCEL_EVENT_STATUS = "excel-sync://status";

export type ExcelWatchState = "stopped" | "watching" | "paused" | "error";

export interface ExcelLastChange {
  path: string;
  model: string;
  /** Milliseconds since the Unix epoch. */
  atMs: number;
}

export interface ExcelWatchStatus {
  state: ExcelWatchState;
  folder: string | null;
  lastChange: ExcelLastChange | null;
  error: string | null;
  warnings: string[];
  pendingRetry: number;
}

/** One settled workbook, already copied to the app-private staging dir. */
export interface ExcelChangedEvent {
  path: string;
  model: string;
  sha256: string;
  size: number;
  mtime: number;
  stagedPath: string;
  workbookId: string | null;
  metaOk: boolean;
}

export type Unlisten = () => void;

export interface DesktopBridge {
  invoke<T>(command: string, args?: Record<string, unknown>): Promise<T>;
  listen<T>(event: string, handler: (payload: T) => void): Promise<Unlisten>;
  /** Native folder picker (Tauri dialog plugin); resolves to the chosen path or null when cancelled. */
  pickFolder?(): Promise<string | null>;
}

/** Status reported when there is no desktop shell (web, mock). */
export const UNSUPPORTED_STATUS: ExcelWatchStatus = {
  state: "stopped",
  folder: null,
  lastChange: null,
  error: null,
  warnings: [],
  pendingRetry: 0,
};

export interface ExcelFolderWatcher {
  /** False on the web/mock twin: callers hide or disable the controls. */
  readonly supported: boolean;
  status(): Promise<ExcelWatchStatus>;
  setFolder(folder: string | null): Promise<ExcelWatchStatus>;
  start(): Promise<ExcelWatchStatus>;
  stop(): Promise<ExcelWatchStatus>;
  /** Subscribe to status changes. */
  onStatus(handler: (status: ExcelWatchStatus) => void): Promise<Unlisten>;
  /** Bytes of a staged workbook, or null when unsupported or already gone. */
  readStaged(stagedPath: string): Promise<Uint8Array | null>;
  /** Delete a staged copy once its changeset exists. */
  releaseStaged(stagedPath: string): Promise<boolean>;
  /** Subscribe to settled workbooks (the X3 review screen listens here). */
  onFileChanged(handler: (event: ExcelChangedEvent) => void): Promise<Unlisten>;
  /** Open the native folder picker. Null when cancelled or when the shell has no picker (web, mock). */
  pickFolder(): Promise<string | null>;
}

/** Web/mock twin: no folder access, nothing to watch, nothing ever fires. */
export const noopExcelWatcher: ExcelFolderWatcher = {
  supported: false,
  status: async () => UNSUPPORTED_STATUS,
  setFolder: async () => UNSUPPORTED_STATUS,
  start: async () => UNSUPPORTED_STATUS,
  stop: async () => UNSUPPORTED_STATUS,
  onStatus: async () => () => undefined,
  readStaged: async () => null,
  releaseStaged: async () => false,
  onFileChanged: async () => () => undefined,
  pickFolder: async () => null,
};

/** Watcher backed by the Tauri commands; pass the shell's bridge. */
export function createExcelWatcher(bridge: DesktopBridge | null | undefined): ExcelFolderWatcher {
  if (!bridge) return noopExcelWatcher;
  return {
    supported: true,
    status: () => bridge.invoke<ExcelWatchStatus>("excel_watch_status"),
    setFolder: (folder) => bridge.invoke<ExcelWatchStatus>("excel_watch_set_folder", { folder }),
    start: () => bridge.invoke<ExcelWatchStatus>("excel_watch_start"),
    stop: () => bridge.invoke<ExcelWatchStatus>("excel_watch_stop"),
    readStaged: async (stagedPath) => {
      const raw = await bridge.invoke<number[] | null>("excel_watch_read_staged", { stagedPath });
      return raw ? Uint8Array.from(raw) : null;
    },
    releaseStaged: (stagedPath) => bridge.invoke<boolean>("excel_watch_release_staged", { stagedPath }),
    onStatus: (handler) => bridge.listen<ExcelWatchStatus>(EXCEL_EVENT_STATUS, handler),
    onFileChanged: (handler) => bridge.listen<ExcelChangedEvent>(EXCEL_EVENT_CHANGED, handler),
    pickFolder: async () => (bridge.pickFolder ? bridge.pickFolder() : null),
  };
}

/** The bridge the Tauri shell installs on `window.__SARBAST_DESKTOP__`; absent on the web. */
export function windowDesktopBridge(): DesktopBridge | null {
  const w = globalThis as { __SARBAST_DESKTOP__?: DesktopBridge };
  return w.__SARBAST_DESKTOP__ ?? null;
}

/** Default adapter for the running platform. */
export function defaultExcelWatcher(): ExcelFolderWatcher {
  return createExcelWatcher(windowDesktopBridge());
}

/** Convenience: choose/start watching a folder. Returns the new status. */
export async function watchExcelFolder(
  folder: string,
  watcher: ExcelFolderWatcher = defaultExcelWatcher(),
): Promise<ExcelWatchStatus> {
  await watcher.setFolder(folder);
  return watcher.start();
}

/** Convenience: subscribe to settled workbooks. */
export function onExcelFileChanged(
  handler: (event: ExcelChangedEvent) => void,
  watcher: ExcelFolderWatcher = defaultExcelWatcher(),
): Promise<Unlisten> {
  return watcher.onFileChanged(handler);
}

/** A newer signed version of the installed program. */
export interface DesktopUpdate {
  version: string;
  current: string;
  notes: string | null;
}

/** Updates of the installed program; null on the web, where there is nothing to install. */
export function desktopUpdater(bridge: DesktopBridge | null = windowDesktopBridge()) {
  if (!bridge) return null;
  return {
    check: () => bridge.invoke<DesktopUpdate | null>("update_check"),
    /** Ends the program when it works: the installer opens the new version. */
    install: () => bridge.invoke<void>("update_install"),
    onProgress: (handler: (p: { done: number; total: number | null }) => void) =>
      bridge.listen<{ done: number; total: number | null }>("update://progress", handler),
  };
}

/** The door for phones on the shop's network, as this computer keeps it. */
export interface PhonesStatus {
  on: boolean;
  port: number;
  /** This computer's addresses on private networks; the likeliest first. */
  addresses: string[];
  /** `added` is in seconds since 1970. */
  phones: { id: string; name: string; added: number }[];
}

/** Letting phones in is done on the computer itself; null everywhere else. */
export function desktopPhones(bridge: DesktopBridge | null = windowDesktopBridge()) {
  if (!bridge) return null;
  return {
    status: () => bridge.invoke<PhonesStatus>("phones_status"),
    set: (on: boolean) => bridge.invoke<PhonesStatus>("phones_set", { on }),
    /** Pairs one phone, once, within ten minutes; `picture` is the same link as a QR code (SVG). */
    link: (address: string) => bridge.invoke<{ url: string; picture: string }>("phones_link", { address }),
    forget: (id: string) => bridge.invoke<PhonesStatus>("phones_forget", { id }),
  };
}
