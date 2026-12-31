import type {
  LocalModelDiagnostics,
  LocalModelId,
  LocalModelProgress,
  LocalModelRunOptions,
  LocalModelRunResult,
  LocalStage,
  LocalModelWorkerMessage,
  LocalModelWorkerRequest,
} from "./local-model.types";

// Reuse one worker and its ORT sessions across images of the same model, never
// more than one task at a time. A model switch terminates the worker so the old
// session and model bytes are released before the next model is loaded.
const IDLE_TIMEOUT_MS = 60_000;

interface PendingRun {
  id: number;
  resolve: (result: LocalModelRunResult) => void;
  reject: (reason?: unknown) => void;
  onProgress?: (progress: LocalModelProgress) => void;
  signal: AbortSignal;
  abort: () => void;
  workerReused: boolean;
}

export class LocalModelError extends Error {
  readonly stage?: LocalStage;
  readonly diagnostics?: LocalModelDiagnostics;

  constructor(
    message: string,
    options: {
      stage?: LocalStage;
      diagnostics?: LocalModelDiagnostics;
    } = {},
  ) {
    super(message);
    this.name = "LocalModelError";
    this.stage = options.stage;
    this.diagnostics = options.diagnostics;
  }
}

let worker: Worker | null = null;
let workerModelId: LocalModelId | null = null;
let pending: PendingRun | null = null;
let nextId = 0;
let idleTimer: ReturnType<typeof setTimeout> | null = null;

function clearIdleTimer() {
  if (idleTimer !== null) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
}

function terminateWorker() {
  clearIdleTimer();
  workerModelId = null;
  if (!worker) return;
  worker.onmessage = null;
  worker.onerror = null;
  worker.onmessageerror = null;
  worker.terminate();
  worker = null;
}

function scheduleIdleTermination() {
  clearIdleTimer();
  idleTimer = setTimeout(() => {
    idleTimer = null;
    if (!pending) terminateWorker();
  }, IDLE_TIMEOUT_MS);
}

function finishPending(): PendingRun | null {
  const current = pending;
  if (!current) return null;
  pending = null;
  current.signal.removeEventListener("abort", current.abort);
  return current;
}

function createWorker(): Worker {
  const next = new Worker(new URL("./local-model.worker.ts", import.meta.url));

  const fail = (
    message: string,
    stage?: LocalStage,
    diagnostics?: LocalModelDiagnostics,
  ) => {
    const current = pending;
    terminateWorker();
    finishPending();
    current?.reject(new LocalModelError(message, { stage, diagnostics }));
  };

  next.onmessage = (event: MessageEvent<LocalModelWorkerMessage>) => {
    const message = event.data;
    if (!pending || message.id !== pending.id) return;
    if (message.type === "progress") {
      pending.onProgress?.(message.progress);
      return;
    }
    if (message.type === "error") {
      fail(message.message, message.stage, {
        ...message.diagnostics,
        workerReused: pending.workerReused,
      });
      return;
    }
    const current = finishPending();
    if (!current) return;
    const url = URL.createObjectURL(message.blob);
    scheduleIdleTermination();
    current.resolve({
      url,
      diagnostics: {
        ...message.diagnostics,
        workerReused: current.workerReused,
      },
    });
  };
  next.onerror = (event) => {
    fail(event.message || "本地模型 Worker 异常");
  };
  next.onmessageerror = () => {
    fail("本地模型 Worker 返回了无法读取的数据");
  };
  return next;
}

export function runLocalModel(
  file: File,
  modelId: LocalModelId,
  { signal, onProgress }: LocalModelRunOptions,
): Promise<LocalModelRunResult> {
  if (signal.aborted) {
    return Promise.reject(new DOMException("已取消", "AbortError"));
  }
  if (pending) {
    return Promise.reject(new LocalModelError("已有本地模型任务正在处理"));
  }
  clearIdleTimer();
  if (worker && workerModelId !== modelId) {
    terminateWorker();
  }
  const workerReused = worker !== null;
  if (!worker) {
    worker = createWorker();
    workerModelId = modelId;
  }
  const id = ++nextId;

  return new Promise<LocalModelRunResult>((resolve, reject) => {
    const abort = () => {
      if (!pending || pending.id !== id) return;
      terminateWorker();
      const current = finishPending();
      current?.reject(new DOMException("已取消", "AbortError"));
    };
    pending = { id, resolve, reject, onProgress, signal, abort, workerReused };
    signal.addEventListener("abort", abort, { once: true });
    const request: LocalModelWorkerRequest = { type: "run", id, file, modelId };
    worker!.postMessage(request);
  });
}

export function disposeLocalModel() {
  if (pending) {
    const current = finishPending();
    terminateWorker();
    current?.reject(new DOMException("已取消", "AbortError"));
    return;
  }
  terminateWorker();
}
