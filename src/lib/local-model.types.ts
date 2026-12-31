export type LocalModelId =
  | "birefnet-lite-512"
  | "birefnet-lite-2k"
  | "isnet-general"
  | "modnet-portrait";

export type LocalStage = "download" | "session" | "inference" | "encode";

export type LocalBackend = "webgpu" | "wasm";

export interface LocalModelProgress {
  stage: LocalStage;
  /** Bytes received for the current stage; only meaningful for downloads. */
  receivedBytes?: number;
  /** Unknown totals are left undefined and the UI shows received bytes only. */
  totalBytes?: number;
  detail?: string;
}

export interface LocalModelCacheDiagnostics {
  persistent: boolean;
  model: "hit" | "miss";
  runtime: "hit" | "miss";
  note?: string;
}

export interface LocalModelTimings {
  downloadMs: number;
  prepareMs: number;
  sessionMs: number;
  inferenceMs: number;
  encodeMs: number;
  totalMs: number;
}

export interface LocalModelDiagnostics {
  model: {
    id: LocalModelId;
    name: string;
    revision: string;
    precision: string;
  };
  runtimeVersion: string;
  /** Original image size. */
  input: { width: number; height: number };
  /** Tensor size chosen for the model, including the sizing profile. */
  inferenceInput: { width: number; height: number; profile: string };
  backend: LocalBackend | null;
  requestedBackend: LocalBackend;
  webgpuFallback?: string;
  cache: LocalModelCacheDiagnostics;
  bytes: { downloaded: number; fromCache: number; expected: number };
  timings: LocalModelTimings;
  workerReused: boolean;
  sessionReused: boolean;
  failureStage?: LocalStage;
  failure?: string;
}

export interface LocalModelRunResult {
  url: string;
  diagnostics: LocalModelDiagnostics;
}

export interface LocalModelRunFailure {
  stage?: LocalStage;
  message: string;
  diagnostics?: LocalModelDiagnostics;
}

export interface LocalModelRunOptions {
  signal: AbortSignal;
  onProgress?: (progress: LocalModelProgress) => void;
}

export type LocalModelWorkerRequest = {
  type: "run";
  id: number;
  file: File;
  modelId: LocalModelId;
};

export type LocalModelWorkerMessage =
  | { type: "progress"; id: number; progress: LocalModelProgress }
  | {
      type: "result";
      id: number;
      blob: Blob;
      diagnostics: LocalModelDiagnostics;
    }
  | {
      type: "error";
      id: number;
      stage: LocalStage;
      message: string;
      diagnostics: LocalModelDiagnostics;
    };
