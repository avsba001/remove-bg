import type {
  BiRefNetDiagnostics,
  BiRefNetProgress,
  BiRefNetRunOptions,
  BiRefNetRunResult,
  BiRefNetStage,
  BiRefNetWorkerMessage,
  BiRefNetWorkerRequest,
} from "./birefnet.types";

// Reuse one worker and its ORT sessions across images, but never more than one task at a time.
const IDLE_TIMEOUT_MS = 60_000;

interface PendingRun {
  id: number;
  resolve: (result: BiRefNetRunResult) => void;
  reject: (reason?: unknown) => void;
  onProgress?: (progress: BiRefNetProgress) => void;
  signal: AbortSignal;
  abort: () => void;
  workerReused: boolean;
}

export class BiRefNetError extends Error {
  readonly stage?: BiRefNetStage;
  readonly diagnostics?: BiRefNetDiagnostics;

  constructor(
    message: string,
    options: { stage?: BiRefNetStage; diagnostics?: BiRefNetDiagnostics } = {},
  ) {
    super(message);
    this.name = "BiRefNetError";
    this.stage = options.stage;
    this.diagnostics = options.diagnostics;
  }
}

let worker: Worker | null = null;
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
  const next = new Worker(new URL("./birefnet.worker.ts", import.meta.url));

  const fail = (
    message: string,
    stage?: BiRefNetStage,
    diagnostics?: BiRefNetDiagnostics,
  ) => {
    const current = pending;
    terminateWorker();
    finishPending();
    current?.reject(new BiRefNetError(message, { stage, diagnostics }));
  };

  next.onmessage = (event: MessageEvent<BiRefNetWorkerMessage>) => {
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
    fail(event.message || "BiRefNet Worker 异常");
  };
  next.onmessageerror = () => {
    fail("BiRefNet Worker 返回了无法读取的数据");
  };
  return next;
}

export function runBiRefNet(
  file: File,
  { signal, onProgress }: BiRefNetRunOptions,
): Promise<BiRefNetRunResult> {
  if (signal.aborted) {
    return Promise.reject(new DOMException("已取消", "AbortError"));
  }
  if (pending) {
    return Promise.reject(new BiRefNetError("已有 BiRefNet 任务正在处理"));
  }
  clearIdleTimer();
  const workerReused = worker !== null;
  if (!worker) worker = createWorker();
  const id = ++nextId;

  return new Promise<BiRefNetRunResult>((resolve, reject) => {
    const abort = () => {
      if (!pending || pending.id !== id) return;
      terminateWorker();
      const current = finishPending();
      current?.reject(new DOMException("已取消", "AbortError"));
    };
    pending = { id, resolve, reject, onProgress, signal, abort, workerReused };
    signal.addEventListener("abort", abort, { once: true });
    const request: BiRefNetWorkerRequest = { type: "run", id, file };
    worker!.postMessage(request);
  });
}

export function disposeBiRefNet() {
  if (pending) {
    const current = finishPending();
    terminateWorker();
    current?.reject(new DOMException("已取消", "AbortError"));
    return;
  }
  terminateWorker();
}
