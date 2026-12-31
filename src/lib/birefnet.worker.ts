// BiRefNet uses a newer ORT than IMG.LY's pinned peer dependency; 1.31.1 fixes
// WebGPU WGSL validation failures that silently produced empty masks on Chromium 159.
import * as ort from "onnxruntime-web-birefnet/webgpu";
import {
  BIREFNET_ASSET_BYTES,
  BIREFNET_MODEL,
  BIREFNET_MODEL_REVISION,
  BIREFNET_PRECISION,
  BIREFNET_RUNTIME_FILES,
  BIREFNET_RUNTIME_VERSION,
  BIREFNET_SIZE,
  modelCachePath,
  modelChunkUrls,
  runtimeAssetUrls,
  runtimeCachePath,
  runtimePublicUrls,
} from "./birefnet.config";
import {
  assetCacheKey,
  deleteStaleAssetCaches,
  openAssetCache,
  pruneAssetCache,
  sha256Hex,
} from "./birefnet.cache";
import type {
  BiRefNetBackend,
  BiRefNetCacheDiagnostics,
  BiRefNetDiagnostics,
  BiRefNetProgress,
  BiRefNetStage,
  BiRefNetWorkerMessage,
  BiRefNetWorkerRequest,
} from "./birefnet.types";

const SIZE = BIREFNET_SIZE;
const PIXELS = SIZE * SIZE;
const HEADER_TIMEOUT_MS = 8_000;
const STALL_TIMEOUT_MS = 20_000;
const MEAN = [0.485, 0.456, 0.406];
const STD = [0.229, 0.224, 0.225];

interface AssetSource {
  label: string;
  urls: string[];
}

interface AssetSpec {
  cachePath: string;
  sources: AssetSource[];
  bytes: number;
  sha256: string;
  contentType: string;
  label: string;
}

interface LoadedAssets {
  model: ArrayBuffer;
  runtime: ArrayBuffer[];
  cache: BiRefNetCacheDiagnostics;
  downloaded: number;
  fromCache: number;
}

interface RunState {
  stage: BiRefNetStage;
}

let busy = false;
let assets: LoadedAssets | null = null;
let runtimeConfigured = false;
let gpuSession: ort.InferenceSession | null = null;
let wasmSession: ort.InferenceSession | null = null;
let gpuUnavailable: string | undefined;

function errorText(error: unknown): string {
  if (error instanceof Error) return error.message || error.name;
  return String(error);
}

function emitProgress(id: number, progress: BiRefNetProgress) {
  const message: BiRefNetWorkerMessage = { type: "progress", id, progress };
  self.postMessage(message);
}

function createDiagnostics(): BiRefNetDiagnostics {
  return {
    engine: "birefnet",
    model: {
      revision: BIREFNET_MODEL_REVISION,
      precision: BIREFNET_PRECISION,
      inputSize: SIZE,
    },
    runtimeVersion: BIREFNET_RUNTIME_VERSION,
    input: { width: 0, height: 0 },
    backend: null,
    requestedBackend: "gpu" in navigator ? "webgpu" : "wasm",
    cache: { persistent: false, model: "miss", runtime: "miss" },
    bytes: {
      downloaded: 0,
      fromCache: 0,
      expected: BIREFNET_ASSET_BYTES,
    },
    timings: {
      downloadMs: 0,
      prepareMs: 0,
      sessionMs: 0,
      inferenceMs: 0,
      encodeMs: 0,
      totalMs: 0,
    },
    workerReused: false,
    sessionReused: false,
  };
}

function getAssetSpecs(): AssetSpec[] {
  const runtimeSpecs = BIREFNET_RUNTIME_FILES.map((file) => {
    const [jsDelivr, unpkg] = runtimeAssetUrls(file.name);
    return {
      cachePath: runtimeCachePath(file.name),
      sources: [
        {
          label: "站点静态资源",
          urls: runtimePublicUrls(file.name, self.location.origin),
        },
        { label: "jsDelivr", urls: [jsDelivr] },
        { label: "unpkg", urls: [unpkg] },
      ],
      bytes: file.bytes,
      sha256: file.sha256,
      contentType: file.contentType,
      label: `运行库 ${file.name}`,
    };
  });
  return [
    ...runtimeSpecs,
    {
      cachePath: modelCachePath(),
      sources: [
        {
          label: "站点静态资源",
          urls: modelChunkUrls(self.location.origin),
        },
        { label: "Hugging Face", urls: [...BIREFNET_MODEL.remoteUrls] },
      ],
      bytes: BIREFNET_MODEL.bytes,
      sha256: BIREFNET_MODEL.sha256,
      contentType: "application/octet-stream",
      label: "BiRefNet 模型",
    },
  ];
}

async function readCached(spec: AssetSpec, key: string, cache: Cache) {
  try {
    const response = await cache.match(key);
    if (!response) return null;
    const data = await response.arrayBuffer();
    if (
      data.byteLength === spec.bytes &&
      (await sha256Hex(data)) === spec.sha256
    ) {
      return data;
    }
    await cache.delete(key).catch(() => undefined);
  } catch {
    // A broken or unreadable entry is treated as a miss and downloaded again.
  }
  return null;
}

async function downloadVerified(
  spec: AssetSpec,
  cache: Cache | null,
  key: string,
  onProgress: (received: number) => void,
  onSource: (source: string) => void,
  onCacheWriteFailure: (message: string) => void,
): Promise<ArrayBuffer> {
  let lastError: unknown;
  const attempts: string[] = [];
  for (const source of spec.sources) {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const arm = (ms: number) => {
      if (timer !== undefined) clearTimeout(timer);
      timer = setTimeout(() => controller.abort(), ms);
    };
    try {
      onSource(source.label);
      let received = 0;
      const chunks: Uint8Array[] = [];
      for (const url of source.urls) {
        arm(HEADER_TIMEOUT_MS);
        const response = await fetch(url, {
          signal: controller.signal,
          mode: "cors",
          cache: "no-store",
        });
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }
        arm(STALL_TIMEOUT_MS);
        if (response.body) {
          const reader = response.body.getReader();
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            if (!value?.byteLength) continue;
            chunks.push(value);
            received += value.byteLength;
            arm(STALL_TIMEOUT_MS);
            onProgress(received);
          }
        } else {
          const value = new Uint8Array(await response.arrayBuffer());
          chunks.push(value);
          received += value.byteLength;
          onProgress(received);
        }
      }
      if (timer !== undefined) clearTimeout(timer);
      if (received !== spec.bytes) {
        throw new Error(`下载不完整（${received}/${spec.bytes} 字节）`);
      }
      const merged = new Uint8Array(received);
      let offset = 0;
      for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.byteLength;
      }
      const data = merged.buffer;
      if ((await sha256Hex(data)) !== spec.sha256) {
        throw new Error("文件完整性校验失败");
      }
      if (cache) {
        try {
          await cache.put(
            key,
            new Response(data, {
              headers: {
                "content-type": spec.contentType,
                "content-length": String(spec.bytes),
                "x-content-sha256": spec.sha256,
              },
            }),
          );
        } catch (error) {
          onCacheWriteFailure(errorText(error));
        }
      }
      return data;
    } catch (error) {
      if (timer !== undefined) clearTimeout(timer);
      lastError = error;
      attempts.push(`${source.label}: ${errorText(error)}`);
    }
  }
  throw new Error(
    `${spec.label}下载失败：${lastError ? attempts.join("；") : "网络错误"}`,
  );
}

async function loadAssets(
  diagnostics: BiRefNetDiagnostics,
  emit: (progress: BiRefNetProgress) => void,
): Promise<void> {
  const specs = getAssetSpecs();
  const cache = await openAssetCache();
  let cacheWritable = cache !== null;
  let cacheNote = cache ? undefined : "此环境不可用持久缓存，本次直接下载";
  const origin = self.location.origin;
  const loaded = new Map<string, ArrayBuffer>();
  const cachedPaths = new Set<string>();
  let fromCache = 0;

  emit({
    stage: "download",
    receivedBytes: 0,
    totalBytes: 0,
    detail: "检查本地缓存",
  });

  if (cache) {
    for (const spec of specs) {
      const key = assetCacheKey(spec.cachePath, origin);
      const data = await readCached(spec, key, cache);
      if (data) {
        loaded.set(spec.cachePath, data);
        cachedPaths.add(spec.cachePath);
        fromCache += spec.bytes;
      }
    }
  }

  const pending = specs.filter((spec) => !loaded.has(spec.cachePath));
  const pendingBytes = pending.reduce((sum, spec) => sum + spec.bytes, 0);
  let downloaded = 0;
  diagnostics.bytes.fromCache = fromCache;
  diagnostics.cache = {
    persistent: cacheWritable,
    model: cachedPaths.has(modelCachePath()) ? "hit" : "miss",
    runtime: BIREFNET_RUNTIME_FILES.every((file) =>
      cachedPaths.has(runtimeCachePath(file.name)),
    )
      ? "hit"
      : "miss",
    note: cacheNote,
  };

  for (const spec of pending) {
    const key = assetCacheKey(spec.cachePath, origin);
    const completed = downloaded;
    let source = spec.sources[0]?.label ?? "";
    let lastReport = 0;
    const report = (received: number, force = false) => {
      const now = performance.now();
      if (!force && now - lastReport < 100) return;
      lastReport = now;
      diagnostics.bytes.downloaded = completed + received;
      emit({
        stage: "download",
        receivedBytes: completed + received,
        totalBytes: pendingBytes,
        detail: `${spec.label} · ${source}`,
      });
    };
    emit({
      stage: "download",
      receivedBytes: completed,
      totalBytes: pendingBytes,
      detail: `${spec.label} · ${source}`,
    });
    const data = await downloadVerified(
      spec,
      cacheWritable ? cache : null,
      key,
      report,
      (nextSource) => {
        source = nextSource;
        report(0, true);
      },
      () => {
        cacheWritable = false;
        cacheNote = "缓存写入失败（可能空间不足），之后将直接下载";
        diagnostics.cache = {
          ...diagnostics.cache,
          persistent: false,
          note: cacheNote,
        };
      },
    );
    loaded.set(spec.cachePath, data);
    downloaded += spec.bytes;
    diagnostics.bytes.downloaded = downloaded;
  }

  const runtime = BIREFNET_RUNTIME_FILES.map(
    (file) => loaded.get(runtimeCachePath(file.name))!,
  );
  const model = loaded.get(modelCachePath())!;
  if (!model || runtime.some((item) => !item)) {
    throw new Error("模型或运行库资源缺失");
  }

  if (cache) {
    const keepKeys = specs.map((spec) => assetCacheKey(spec.cachePath, origin));
    await pruneAssetCache(cache, keepKeys);
  }
  await deleteStaleAssetCaches();

  const runtimeFromCache = BIREFNET_RUNTIME_FILES.every((file) =>
    cachedPaths.has(runtimeCachePath(file.name)),
  );
  const modelFromCache = cachedPaths.has(modelCachePath());
  assets = {
    runtime,
    model,
    cache: {
      persistent: cacheWritable,
      model: modelFromCache ? "hit" : "miss",
      runtime: runtimeFromCache ? "hit" : "miss",
      note: cacheNote,
    },
    downloaded,
    fromCache,
  };
  diagnostics.cache = assets.cache;
  diagnostics.bytes = {
    downloaded,
    fromCache,
    expected: BIREFNET_ASSET_BYTES,
  };
}

function configureRuntime() {
  if (runtimeConfigured || !assets) return;
  const [mjs, wasm] = assets.runtime;
  const mjsUrl = URL.createObjectURL(
    new Blob([mjs], { type: "text/javascript" }),
  );
  const wasmUrl = URL.createObjectURL(
    new Blob([wasm], { type: "application/wasm" }),
  );
  ort.env.wasm.wasmPaths = { mjs: mjsUrl, wasm: wasmUrl };
  // The runtime is loaded from verified blobs, so pthread workers resolve the same files.
  ort.env.wasm.numThreads = self.crossOriginIsolated
    ? Math.min(navigator.hardwareConcurrency || 2, 4)
    : 1;
  runtimeConfigured = true;
}

async function ensureSession(diagnostics: BiRefNetDiagnostics): Promise<{
  session: ort.InferenceSession;
  backend: BiRefNetBackend;
  reused: boolean;
}> {
  if (gpuSession) {
    return { session: gpuSession, backend: "webgpu", reused: true };
  }
  if (wasmSession) {
    return { session: wasmSession, backend: "wasm", reused: true };
  }
  if (!assets) throw new Error("模型资源尚未加载");

  if ("gpu" in navigator && !gpuUnavailable) {
    const started = performance.now();
    try {
      gpuSession = await ort.InferenceSession.create(assets.model, {
        executionProviders: ["webgpu"],
      });
      diagnostics.timings.sessionMs += performance.now() - started;
      return { session: gpuSession, backend: "webgpu", reused: false };
    } catch (error) {
      diagnostics.timings.sessionMs += performance.now() - started;
      gpuUnavailable = errorText(error);
      diagnostics.webgpuFallback = gpuUnavailable;
      gpuSession = null;
      console.warn("WebGPU 会话创建失败，改用 WASM", error);
    }
  }

  const started = performance.now();
  wasmSession = await ort.InferenceSession.create(assets.model, {
    graphOptimizationLevel: "disabled",
    executionProviders: ["wasm"],
  });
  diagnostics.timings.sessionMs += performance.now() - started;
  return { session: wasmSession, backend: "wasm", reused: false };
}

function createCanvas(width: number, height: number) {
  const ctx = new OffscreenCanvas(width, height).getContext("2d");
  if (!ctx) throw new Error("无法创建画布");
  return ctx;
}

function prepareInput(image: ImageBitmap) {
  const mask = createCanvas(SIZE, SIZE);
  mask.drawImage(image, 0, 0, SIZE, SIZE);
  const frame = mask.getImageData(0, 0, SIZE, SIZE);
  const input = new Float32Array(3 * PIXELS);
  for (let channel = 0; channel < 3; channel++) {
    for (let i = 0; i < PIXELS; i++) {
      input[channel * PIXELS + i] =
        (frame.data[4 * i + channel] / 255 - MEAN[channel]) / STD[channel];
    }
  }
  return { mask, frame, input };
}

function applyMask(
  mask: OffscreenCanvasRenderingContext2D,
  frame: ImageData,
  logits: Float32Array,
) {
  for (let i = 0; i < PIXELS; i++) {
    frame.data[4 * i + 3] = 255 / (1 + Math.exp(-logits[i]));
  }
  mask.putImageData(frame, 0, 0);
}

function composite(
  image: ImageBitmap,
  mask: OffscreenCanvasRenderingContext2D,
) {
  const result = createCanvas(image.width, image.height);
  result.drawImage(image, 0, 0);
  result.globalCompositeOperation = "destination-in";
  result.drawImage(mask.canvas, 0, 0, image.width, image.height);
  return result.canvas.convertToBlob({ type: "image/png" });
}

function extractLogits(outputs: Record<string, ort.Tensor>) {
  const logits = outputs.output_image?.data;
  if (!(logits instanceof Float32Array) || logits.length !== PIXELS) {
    throw new Error("遮罩格式错误");
  }
  return logits;
}

async function remove(
  file: File,
  id: number,
  diagnostics: BiRefNetDiagnostics,
  run: RunState,
): Promise<Blob> {
  const started = performance.now();
  const emit = (progress: BiRefNetProgress) => emitProgress(id, progress);
  let image: ImageBitmap | null = null;

  try {
    if (!assets) {
      run.stage = "download";
      const assetStarted = performance.now();
      try {
        await loadAssets(diagnostics, emit);
      } finally {
        diagnostics.timings.downloadMs = performance.now() - assetStarted;
      }
      configureRuntime();
    } else {
      diagnostics.cache = {
        ...assets.cache,
        model: "hit",
        runtime: "hit",
      };
      diagnostics.bytes = {
        downloaded: 0,
        fromCache: 0,
        expected: BIREFNET_ASSET_BYTES,
      };
    }

    run.stage = "session";
    emit({ stage: "session", detail: "准备输入图片" });
    const prepareStarted = performance.now();
    image = await createImageBitmap(file);
    diagnostics.input = { width: image.width, height: image.height };
    const { mask, frame, input } = prepareInput(image);
    diagnostics.timings.prepareMs = performance.now() - prepareStarted;

    emit({
      stage: "session",
      detail:
        gpuUnavailable || "gpu" in navigator
          ? "初始化 WebGPU 会话"
          : "初始化 WASM 会话",
    });
    const initial = await ensureSession(diagnostics);
    diagnostics.backend = initial.backend;
    diagnostics.sessionReused = initial.reused;
    let session = initial.session;
    let backend = initial.backend;

    run.stage = "inference";
    emit({ stage: "inference", detail: "推理中" });
    const feeds = {
      input_image: new ort.Tensor("float32", input, [1, 3, SIZE, SIZE]),
    };
    const runOnce = async (activeSession: ort.InferenceSession) => {
      const started = performance.now();
      try {
        return await activeSession.run(feeds);
      } finally {
        diagnostics.timings.inferenceMs += performance.now() - started;
      }
    };
    let outputs: Record<string, ort.Tensor>;
    try {
      outputs = await runOnce(session);
    } catch (error) {
      if (backend !== "webgpu") throw error;
      gpuUnavailable = errorText(error);
      diagnostics.webgpuFallback = gpuUnavailable;
      console.warn("WebGPU 推理失败，改用 WASM", error);
      await gpuSession?.release().catch(() => undefined);
      gpuSession = null;
      run.stage = "session";
      emit({ stage: "session", detail: "WebGPU 不可用，切换 WASM" });
      session = (await ensureSession(diagnostics)).session;
      backend = "wasm";
      diagnostics.backend = backend;
      diagnostics.sessionReused = false;
      run.stage = "inference";
      emit({ stage: "inference", detail: "使用 WASM 推理" });
      outputs = await runOnce(session);
    }

    const logits = extractLogits(outputs);
    run.stage = "encode";
    emit({ stage: "encode", detail: "生成透明 PNG" });
    const encodeStarted = performance.now();
    applyMask(mask, frame, logits);
    const blob = await composite(image, mask);
    diagnostics.timings.encodeMs = performance.now() - encodeStarted;
    diagnostics.timings.totalMs = performance.now() - started;
    return blob;
  } catch (error) {
    diagnostics.timings.totalMs = performance.now() - started;
    throw error;
  } finally {
    image?.close();
  }
}

async function handleRun(id: number, file: File) {
  if (busy) {
    const diagnostics = createDiagnostics();
    diagnostics.failureStage = "session";
    diagnostics.failure = "已有任务正在运行";
    const message: BiRefNetWorkerMessage = {
      type: "error",
      id,
      stage: "session",
      message: diagnostics.failure,
      diagnostics,
    };
    self.postMessage(message);
    return;
  }
  busy = true;
  const diagnostics = createDiagnostics();
  const run: RunState = { stage: "download" };
  try {
    const blob = await remove(file, id, diagnostics, run);
    const message: BiRefNetWorkerMessage = {
      type: "result",
      id,
      blob,
      diagnostics,
    };
    self.postMessage(message);
  } catch (error) {
    const message = errorText(error);
    diagnostics.failureStage = run.stage;
    diagnostics.failure = message;
    console.error("BiRefNet 处理失败", error);
    const payload: BiRefNetWorkerMessage = {
      type: "error",
      id,
      stage: run.stage,
      message,
      diagnostics,
    };
    self.postMessage(payload);
  } finally {
    busy = false;
  }
}

self.onmessage = (event: MessageEvent<BiRefNetWorkerRequest>) => {
  if (event.data?.type !== "run") return;
  void handleRun(event.data.id, event.data.file);
};
