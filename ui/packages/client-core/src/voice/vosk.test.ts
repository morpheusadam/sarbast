import { gunzipSync, zipSync } from "fflate";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createVoskEngine, type VoskParts, voskInstalled, zipToTarGz } from "./vosk";

const text = (u: Uint8Array) => new TextDecoder().decode(u);

/** Minimal ustar reader: [name, bytes] for files only. */
function readTar(tar: Uint8Array): Array<[string, Uint8Array]> {
  const out: Array<[string, Uint8Array]> = [];
  for (let at = 0; at + 512 <= tar.length && tar[at] !== 0; ) {
    const head = tar.subarray(at, at + 512);
    const field = (from: number, len: number) => text(head.subarray(from, from + len)).replace(/\0.*$/s, "");
    const name = field(345, 155) ? `${field(345, 155)}/${field(0, 100)}` : field(0, 100);
    const size = Number.parseInt(field(124, 12), 8);
    let sum = 0;
    for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : (head[i] as number);
    expect(Number.parseInt(field(148, 8), 8)).toBe(sum); // valid checksum
    if (String.fromCharCode(head[156] as number) === "0") out.push([name, tar.subarray(at + 512, at + 512 + size)]);
    at += 512 + Math.ceil(size / 512) * 512;
  }
  return out;
}

describe("zipToTarGz", () => {
  it("repacks a model zip as tar.gz with the same files", async () => {
    const enc = new TextEncoder();
    const zip = zipSync({
      "m/am/final.mdl": enc.encode("MODEL"),
      "m/conf/mfcc.conf": enc.encode("--sample-frequency=16000"),
      [`m/graph/${"d".repeat(60)}/${"f".repeat(60)}.fst`]: enc.encode("long name"),
    });
    const blob = await zipToTarGz(zip);
    const files = readTar(gunzipSync(new Uint8Array(await blob.arrayBuffer())));
    const byName = new Map(files.map(([n, b]) => [n, text(b)]));
    expect(byName.get("m/am/final.mdl")).toBe("MODEL");
    expect(byName.get("m/conf/mfcc.conf")).toBe("--sample-frequency=16000");
    expect(byName.get(`m/graph/${"d".repeat(60)}/${"f".repeat(60)}.fst`)).toBe("long name");
  });

  it("rejects an archive that is not a Vosk model", async () => {
    const zip = zipSync({ "readme.txt": new TextEncoder().encode("hi") });
    await expect(zipToTarGz(zip)).rejects.toThrow("model_invalid");
  });
});

type Listener = (m: never) => void;

function fakeParts(opts: { installed?: boolean; utterance?: string }) {
  const listeners = new Map<string, Listener>();
  const calls = { chunks: 0, removed: false, final: 0, stopped: false };
  let feed: ((s: Float32Array, sr: number) => void) | undefined;
  const parts: VoskParts = {
    modelUrl: async () => (opts.installed === false ? undefined : "blob:fake"),
    loadVosk: async () => ({
      createModel: async () => ({
        terminate() {},
        KaldiRecognizer: class {
          on(event: string, fn: Listener) {
            listeners.set(event, fn);
          }
          acceptWaveformFloat() {
            calls.chunks += 1;
            if (calls.chunks === 1)
              (listeners.get("partialresult") as Listener)({ result: { partial: "سلام" } } as never);
            if (calls.chunks === 2 && opts.utterance)
              (listeners.get("result") as Listener)({ result: { text: opts.utterance } } as never);
          }
          retrieveFinalResult() {
            calls.final += 1;
          }
          remove() {
            calls.removed = true;
          }
        },
      }),
    }),
    capture: async (onChunk) => {
      feed = onChunk;
      return () => {
        calls.stopped = true;
      };
    },
  };
  return {
    parts,
    calls,
    feed: (n = 1) => {
      for (let i = 0; i < n; i++) feed?.(new Float32Array(8), 16000);
    },
  };
}

describe("createVoskEngine", () => {
  beforeEach(() => {
    const mem = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => void mem.set(k, v),
      removeItem: (k: string) => void mem.delete(k),
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("is not ready until the model is installed, and supports Persian only", () => {
    const engine = createVoskEngine(fakeParts({}).parts);
    expect(engine.ready()).toBe(false);
    expect(voskInstalled()).toBe(false);
    localStorage.setItem("sarbast.stt.vosk", "vosk-model-small-fa-0.42");
    expect(engine.ready()).toBe(true);
    expect(engine.supports?.("fa-IR")).toBe(true);
    expect(engine.supports?.("en-GB")).toBe(false);
  });

  it("stops at the first finished utterance and returns its text", async () => {
    const f = fakeParts({ utterance: "پانصد هزار تومان" });
    const engine = createVoskEngine(f.parts);
    const partials: string[] = [];
    const done = engine.transcribe({ lang: "fa-IR", onPartial: (t) => partials.push(t) });
    await new Promise((r) => setTimeout(r, 0));
    f.feed(2);
    expect(await done).toBe("پانصد هزار تومان");
    expect(partials).toEqual(["سلام", "پانصد هزار تومان"]);
    expect(f.calls.stopped).toBe(true);
    expect(f.calls.removed).toBe(true);
  });

  it("on abort asks for the final result and falls back to the partial text", async () => {
    const f = fakeParts({});
    const engine = createVoskEngine(f.parts);
    const ctl = new AbortController();
    const done = engine.transcribe({ lang: "fa-IR", signal: ctl.signal });
    await new Promise((r) => setTimeout(r, 0));
    f.feed(1);
    ctl.abort();
    expect(await done).toBe("سلام");
    expect(f.calls.final).toBe(1);
    expect(f.calls.removed).toBe(true);
  });

  it("rejects with speech_unavailable when no model is stored", async () => {
    const engine = createVoskEngine(fakeParts({ installed: false }).parts);
    await expect(engine.transcribe({ lang: "fa-IR" })).rejects.toThrow("speech_unavailable");
  });
});
