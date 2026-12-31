export type BiRefNetStage = "download" | "session" | "inference" | "encode";

export type BiRefNetBackend = "webgpu" | "wasm";

export interface BiRefNetProgress {
  stage: BiRefNetStage;
  /** Bytes received for the current stage; only meaningful for downloads. */
  receivedBytes?: number;
  /** Unknown totals are left undefined and the UI shows received bytes only. */
  totalBytes?: number;
  detail?: string;
}

export interface BiRefNetCacheDiagnostics {
  persistent: boolean;
  model: "hit" | "miss";
  runtime: "hit" | "miss";
  note?: string;
}

export interface BiRefNetTimings {
  downloadMs: number;
  prepareMs: number;
  sessionMs: number;
  inferenceMs: number;
  encodeMs: number;
  totalMs: number;
}

export interface BiRefNetDiagnostics {
  engine: "birefnet";
  model: { revision: string; precision: string; inputSize: number };
  runtimeVersion: string;
  input: { width: number; height: number };
  backend: BiRefNetBackend | null;
  requestedBackend: BiRefNetBackend;
  webgpuFallback?: string;
  cache: BiRefNetCacheDiagnostics;
  bytes: { downloaded: number; fromCache: number; expected: number };
  timings: BiRefNetTimings;
  workerReused: boolean;
  sessionReused: boolean;
  failureStage?: BiRefNetStage;
  failure?: string;
}

export interface BiRefNetRunResult {
  url: string;
  diagnostics: BiRefNetDiagnostics;
}

export interface BiRefNetRunFailure {
  stage?: BiRefNetStage;
  message: string;
  diagnostics?: BiRefNetDiagnostics;
}

export interface BiRefNetRunOptions {
  signal: AbortSignal;
  onProgress?: (progress: BiRefNetProgress) => void;
}

export type BiRefNetWorkerRequest = { type: "run"; id: number; file: File };

export type BiRefNetWorkerMessage =
  | { type: "progress"; id: number; progress: BiRefNetProgress }
  | { type: "result"; id: number; blob: Blob; diagnostics: BiRefNetDiagnostics }
  | {
      type: "error";
      id: number;
      stage: BiRefNetStage;
      message: string;
      diagnostics: BiRefNetDiagnostics;
    };
