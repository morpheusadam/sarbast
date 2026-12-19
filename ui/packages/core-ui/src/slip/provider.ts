import { type OcrProgress, recognizeSlip } from "./ocr";
import { parseSlip, type SlipFields } from "./parser";

/** Anything that can turn a slip image into suggested fields. The fields are always reviewed by a person. */
export interface SlipReaderProvider {
  readonly id: string;
  read(image: string, onProgress?: OcrProgress): Promise<SlipFields>;
}

/** On-device OCR plus the rule parser. The default and the only provider that ships enabled. */
export const localOcrProvider: SlipReaderProvider = {
  id: "local-ocr",
  async read(image, onProgress) {
    return parseSlip(await recognizeSlip(image, onProgress));
  },
};

/** A stand-in for a future AI reader: canned fields, no network. */
export function fakeAiProvider(fields: SlipFields = {}): SlipReaderProvider {
  return {
    id: "fake-ai",
    async read(_image, onProgress) {
      onProgress?.(1);
      return fields;
    },
  };
}

export interface SlipProviderOptions {
  /** Off unless a setting turns it on. */
  aiEnabled?: boolean;
  ai?: SlipReaderProvider;
}

/**
 * Chooses the reader. AI is OFF by default. When it is on and fails, the error surfaces: the image is never
 * quietly re-sent anywhere or silently swapped for another reader.
 */
export function slipProvider(options: SlipProviderOptions = {}): SlipReaderProvider {
  return options.aiEnabled && options.ai ? options.ai : localOcrProvider;
}
