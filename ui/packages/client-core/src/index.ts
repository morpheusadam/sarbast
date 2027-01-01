export type { TypedClient } from "./client";
export {
  CapabilityError,
  capCall,
  canonicalJson,
  capQuery,
  createClient,
  TransportProvider,
  useCoreClient,
  useTransport,
} from "./client";
export * from "./desktop";
export * from "./draft";
export * from "./lock";
export * from "./staff";
export { baseName, bytesToB64, ingestExcelFile, ingestStagedWorkbook } from "./excel-import";
export { usePartyApi } from "./party-api";
export { errorEnvelope, HttpTransport, TauriTransport } from "./transports";
export {
  decAbs,
  decAdd,
  decCmp,
  decDiv,
  decIsZero,
  decMul,
  decNeg,
  decRound,
  decSub,
  decSum,
  decToMinorExact,
  isDecimal,
  parseUserDecimal,
  setDecimalMark,
  toUserDecimal,
  vatOf,
} from "./decimal";
export { isOverLimit, isRateStale } from "./draft/core";
export {
  FakeStt,
  type OfflineEngine,
  offlineStt,
  pickStt,
  registerOfflineStt,
  type SpeechToText,
  type SttListenOptions,
  webSpeechStt,
} from "./voice/stt";
export {
  createVoskEngine,
  installVoskModelFromFile,
  installVoskModelFromUrl,
  removeVoskModel,
  VOSK_MODEL,
  voskInstalled,
  zipToTarGz,
} from "./voice/vosk";
export { type DemoRun, runShopDemo, shopDemo, shopDemoSteps, shopDemoYearStart } from "./shop-demo";
