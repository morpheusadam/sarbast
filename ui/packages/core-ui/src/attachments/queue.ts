import type { AttachmentAddInput } from "@sarbast/client-core";

/**
 * Offline upload queue: a file is saved on this device first, then sent. If the network is down it stays and is
 * retried later; nothing is lost. Each item keeps one id that is also used as the idempotency key, so a retry after a
 * lost reply cannot attach the file twice.
 */
export interface QueuedUpload {
  id: string;
  input: AttachmentAddInput;
  queuedAt: number;
  tries: number;
  /** Set when the server refused it for good (wrong type, too many...): kept so the user sees it, never retried by itself. */
  error?: string;
}

export interface QueueStore {
  all(): Promise<QueuedUpload[]>;
  put(item: QueuedUpload): Promise<void>;
  remove(id: string): Promise<void>;
}

export function memoryStore(): QueueStore {
  const items = new Map<string, QueuedUpload>();
  return {
    all: async () => [...items.values()].sort((a, b) => a.queuedAt - b.queuedAt),
    put: async (item) => {
      items.set(item.id, structuredClone(item));
    },
    remove: async (id) => {
      items.delete(id);
    },
  };
}

const DB = "sarbast-attachment-queue";
const STORE = "uploads";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "id" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const req = fn(db.transaction(STORE, mode).objectStore(STORE));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      }),
  );
}

/** IndexedDB when the browser has it (survives a reload), memory otherwise. */
export function defaultStore(): QueueStore {
  if (typeof indexedDB === "undefined") return memoryStore();
  return {
    all: async () =>
      ((await run("readonly", (s) => s.getAll())) as QueuedUpload[]).sort((a, b) => a.queuedAt - b.queuedAt),
    put: async (item) => {
      await run("readwrite", (s) => s.put(item));
    },
    remove: async (id) => {
      await run("readwrite", (s) => s.delete(id));
    },
  };
}

/** A network or server hiccup (try later) as opposed to a refusal (will never work). */
export type Classify = (error: unknown) => "retry" | "refuse";

export interface UploadQueue {
  /** Save, then try to send: sent, kept for later (offline), or refused for good (with the error to show). */
  enqueue(input: AttachmentAddInput): Promise<{ state: "sent" | "queued" | "refused"; error?: unknown }>;
  /** Try everything waiting; refused items are marked, not dropped. */
  flush(): Promise<{ sent: number; waiting: number; refused: number }>;
  list(): Promise<QueuedUpload[]>;
  /** Forget a queued item on this device only (the user gave up on it). */
  discard(id: string): Promise<void>;
  /** Clear a refusal so the item is tried again. */
  retry(id: string): Promise<void>;
  subscribe(fn: () => void): () => void;
  setSend(send: Sender): void;
}

export type Sender = (input: AttachmentAddInput, key: string) => Promise<unknown>;

export function createUploadQueue(store: QueueStore, send: Sender, classify: Classify): UploadQueue {
  let sender = send;
  let flushing: Promise<{ sent: number; waiting: number; refused: number }> | null = null;
  const listeners = new Set<() => void>();
  const refusals = new Map<string, unknown>();
  const notify = () => listeners.forEach((fn) => fn());

  const attempt = async (item: QueuedUpload): Promise<"sent" | "waiting" | "refused"> => {
    try {
      await sender(item.input, item.id);
      await store.remove(item.id);
      return "sent";
    } catch (e) {
      if (classify(e) === "retry") {
        await store.put({ ...item, tries: item.tries + 1 });
        return "waiting";
      }
      refusals.set(item.id, e);
      await store.put({ ...item, tries: item.tries + 1, error: e instanceof Error ? e.message : "refused" });
      return "refused";
    }
  };

  const flush = () => {
    flushing ??= (async () => {
      const out = { sent: 0, waiting: 0, refused: 0 };
      for (const item of await store.all()) {
        if (item.error) {
          out.refused++;
          continue;
        }
        const r = await attempt(item);
        out[r === "sent" ? "sent" : r]++;
        // The network is down: stop here, the rest would fail the same way.
        if (r === "waiting") {
          out.waiting = (await store.all()).filter((x) => !x.error).length;
          break;
        }
      }
      return out;
    })().finally(() => {
      flushing = null;
      notify();
    });
    return flushing;
  };

  return {
    async enqueue(input) {
      const item: QueuedUpload = { id: crypto.randomUUID(), input, queuedAt: Date.now(), tries: 0 };
      await store.put(item);
      notify();
      await flush();
      const left = (await store.all()).find((x) => x.id === item.id);
      if (!left) return { state: "sent" };
      return left.error
        ? { state: "refused", error: refusals.get(item.id) ?? new Error(left.error) }
        : { state: "queued" };
    },
    flush,
    list: () => store.all(),
    async discard(id) {
      await store.remove(id);
      notify();
    },
    async retry(id) {
      const item = (await store.all()).find((x) => x.id === id);
      if (item) await store.put({ ...item, error: undefined });
      notify();
      await flush();
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    setSend(next) {
      sender = next;
    },
  };
}
