import { describe, expect, it, vi } from "vitest";
import {
  type DesktopBridge,
  EXCEL_EVENT_CHANGED,
  type ExcelChangedEvent,
  createExcelWatcher,
  noopExcelWatcher,
  onExcelFileChanged,
  watchExcelFolder,
} from "./desktop";

const STATUS = { state: "watching", folder: "C:/live", lastChange: null, error: null, warnings: [], pendingRetry: 0 };

function fakeBridge() {
  const calls: Array<[string, Record<string, unknown> | undefined]> = [];
  const handlers = new Map<string, (p: unknown) => void>();
  const bridge: DesktopBridge = {
    invoke: async <T>(command: string, args?: Record<string, unknown>) => {
      calls.push([command, args]);
      return STATUS as T;
    },
    listen: async <T>(event: string, handler: (payload: T) => void) => {
      handlers.set(event, handler as (p: unknown) => void);
      return () => handlers.delete(event);
    },
  };
  return { bridge, calls, handlers };
}

describe("desktop excel watcher adapter", () => {
  it("is a no-op twin without a bridge", async () => {
    const w = createExcelWatcher(null);
    expect(w).toBe(noopExcelWatcher);
    expect(w.supported).toBe(false);
    expect((await w.start()).state).toBe("stopped");
    expect((await w.setFolder("x")).folder).toBeNull();
    const off = await w.onFileChanged(() => {
      throw new Error("never fires");
    });
    off();
  });

  it("calls the Tauri commands with the right names and args", async () => {
    const { bridge, calls } = fakeBridge();
    const w = createExcelWatcher(bridge);
    expect(w.supported).toBe(true);
    await w.status();
    await w.setFolder("C:/live");
    await w.setFolder(null);
    await w.start();
    await w.stop();
    expect(calls).toEqual([
      ["excel_watch_status", undefined],
      ["excel_watch_set_folder", { folder: "C:/live" }],
      ["excel_watch_set_folder", { folder: null }],
      ["excel_watch_start", undefined],
      ["excel_watch_stop", undefined],
    ]);
  });

  it("watchExcelFolder sets the folder then starts", async () => {
    const { bridge, calls } = fakeBridge();
    const status = await watchExcelFolder("D:/books", createExcelWatcher(bridge));
    expect(status.state).toBe("watching");
    expect(calls.map((c) => c[0])).toEqual(["excel_watch_set_folder", "excel_watch_start"]);
  });

  it("onExcelFileChanged receives the changed event and can unsubscribe", async () => {
    const { bridge, handlers } = fakeBridge();
    const seen = vi.fn();
    const off = await onExcelFileChanged(seen, createExcelWatcher(bridge));
    const ev: ExcelChangedEvent = {
      path: "C:/live/party.xlsx",
      model: "party",
      sha256: "ab",
      size: 3,
      mtime: 1,
      stagedPath: "C:/stage/ab-party.xlsx",
      workbookId: null,
      metaOk: true,
    };
    handlers.get(EXCEL_EVENT_CHANGED)?.(ev);
    expect(seen).toHaveBeenCalledWith(ev);
    off();
    expect(handlers.has(EXCEL_EVENT_CHANGED)).toBe(false);
  });
});

describe("desktop folder picker", () => {
  it("returns the bridge's choice, or null when the shell has no picker", async () => {
    const { bridge } = fakeBridge();
    expect(await createExcelWatcher(bridge).pickFolder()).toBeNull();
    const withPicker: DesktopBridge = { ...bridge, pickFolder: async () => "C:/live" };
    expect(await createExcelWatcher(withPicker).pickFolder()).toBe("C:/live");
    expect(await noopExcelWatcher.pickFolder()).toBeNull();
  });
});
