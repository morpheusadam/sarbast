/**
 * Speech to text for voice entry. The UI only talks to `SpeechToText`; the engine behind it is replaceable.
 * Nothing here posts anything: the transcript is shown, edited by the person, parsed, and reviewed.
 *
 * Adapters:
 * - `FakeStt`: scripted transcripts, used by tests (no microphone, no network).
 * - `webSpeechStt()`: the browser Web Speech API, only when the browser has it (it may send audio to the
 *   browser vendor, so it stays optional and is shown only when available).
 * - `offlineStt()`: the local engine (Vosk + small Persian model, see `vosk.ts`), used only once its model is installed.
 */

export interface SttListenOptions {
  /** BCP-47 tag, e.g. `fa-IR`, `en-GB`, `ar-IQ`, `ckb-IQ`. */
  lang: string;
  /** Called with the best transcript so far while the person is still speaking. */
  onPartial?: (text: string) => void;
  signal?: AbortSignal;
}

export interface SpeechToText {
  readonly id: string;
  /** True when this engine can run here (browser support, model installed). */
  available(lang?: string): boolean;
  /** Listen until the person stops (or the signal aborts) and resolve with the final transcript. */
  listen(options: SttListenOptions): Promise<string>;
}

/** Scripted transcripts for tests: each `listen` call returns the next one (the last one repeats). */
export class FakeStt implements SpeechToText {
  readonly id = "fake";
  private index = 0;
  constructor(private readonly transcripts: readonly string[]) {}
  available(): boolean {
    return true;
  }
  async listen(options: SttListenOptions): Promise<string> {
    const text = this.transcripts[Math.min(this.index, this.transcripts.length - 1)] ?? "";
    this.index += 1;
    options.onPartial?.(text);
    return text;
  }
}

interface RecognitionResultLike {
  readonly length: number;
  readonly isFinal: boolean;
  [index: number]: { transcript: string };
}
interface RecognitionEventLike {
  readonly resultIndex: number;
  readonly results: { readonly length: number; [index: number]: RecognitionResultLike };
}
interface RecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onresult: ((event: RecognitionEventLike) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type RecognitionCtor = new () => RecognitionLike;

function recognitionCtor(): RecognitionCtor | undefined {
  const g = globalThis as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return g.SpeechRecognition ?? g.webkitSpeechRecognition;
}

/** Browser Web Speech API. Unavailable (and hidden by the UI) in browsers that do not have it. */
export function webSpeechStt(): SpeechToText {
  return {
    id: "web-speech",
    available: () => recognitionCtor() !== undefined,
    listen(options) {
      const Ctor = recognitionCtor();
      if (!Ctor) return Promise.reject(new Error("speech_unavailable"));
      return new Promise<string>((resolve, reject) => {
        const rec = new Ctor();
        rec.lang = options.lang;
        rec.interimResults = true;
        rec.continuous = false;
        rec.maxAlternatives = 1;
        let text = "";
        rec.onresult = (event) => {
          let line = "";
          for (let i = 0; i < event.results.length; i++) line += event.results[i]?.[0]?.transcript ?? "";
          text = line.trim();
          options.onPartial?.(text);
        };
        rec.onerror = (event) => reject(new Error(event.error ?? "speech_error"));
        rec.onend = () => resolve(text);
        options.signal?.addEventListener("abort", () => rec.stop(), { once: true });
        rec.start();
      });
    },
  };
}

/**
 * A local recognition engine behind `offlineStt`. An implementation records audio and returns text without any
 * network call. `ready()` is true once its model files are installed.
 *
 * The shipped engine is `createVoskEngine()` (see `vosk.ts`): Vosk compiled to WebAssembly with the small Persian
 * model, which the person installs from Settings (no model ships with the app and none is downloaded on its own).
 * `registerOfflineStt(engine)` is called once at start-up; voice entry then uses it before the browser engine,
 * but only for languages the engine `supports`. Until a model is installed, `offlineStt()` reports itself unavailable.
 */
export interface OfflineEngine {
  readonly name: string;
  ready(): boolean;
  /** Which languages the installed model can recognise (default: all). */
  supports?(lang: string): boolean;
  transcribe(options: SttListenOptions): Promise<string>;
}

let registered: OfflineEngine | undefined;

export function registerOfflineStt(engine: OfflineEngine | undefined): void {
  registered = engine;
}

export function offlineStt(): SpeechToText {
  return {
    id: "offline",
    available: (lang) => registered?.ready() === true && (!lang || registered.supports?.(lang) !== false),
    listen(options) {
      if (!registered?.ready()) return Promise.reject(new Error("speech_unavailable"));
      return registered.transcribe(options);
    },
  };
}

/** Test seam, like the OCR stub: when set on `globalThis`, it replaces every real engine. Never set in production. */
function injectedStt(): SpeechToText | undefined {
  return (globalThis as { __sarbastSttStub?: SpeechToText }).__sarbastSttStub;
}

/** The engine to use here: an injected one, else the offline engine, else the browser's, else none. */
export function pickStt(lang?: string): SpeechToText | undefined {
  const fake = injectedStt();
  if (fake) return fake;
  return [offlineStt(), webSpeechStt()].find((e) => e.available(lang));
}
