// The local runtime needs a newer ORT than IMG.LY's pinned peer dependency;
// 1.31.1 fixes WebGPU WGSL validation failures that silently produced empty masks.
import type * as OrtTypes from "onnxruntime-web-birefnet/webgpu";
import {
  getModelAsset,
  getModelFirstDownloadBytes,
  getModelInputSize,
  isLocalModelId,
  LOCAL_MODEL_LIST,
  LOCAL_MODELS,
  LOCAL_RUNTIME_FILES,
  LOCAL_RUNTIME_VERSION,
  modelCachePath,
  modelChunkUrls,
  modelRemoteUrls,
  runtimeAssetUrls,
  runtimeCachePath,
  runtimePublicUrls,
} from "./local-models";
import type { LocalModelOutputSpec, LocalModelSpec } from "./local-models";
import {
  assetCacheKey,
  deleteStaleAssetCaches,
  openAssetCache,
  pruneAssetCache,
  sha256Hex,
} from "./local-model.cache";
import type {
  LocalBackend,
  LocalModelDiagnostics,
  LocalModelId,
  LocalModelProgress,
  LocalModelWorkerMessage,
  LocalModelWorkerRequest,
  LocalStage,
} from "./local-model.types";

const HEADER_TIMEOUT_MS = 8_000;
const STALL_TIMEOUT_MS = 20_000;

// Load ORT's self-hosted WebGPU bundle at runtime instead of letting webpack
// emit the 27.4 MiB asyncify wasm into Next's static/media output, which
// exceeds Cloudflare Pages's 25 MiB per-file limit.
type OrtModule = typeof OrtTypes;
let ort!: OrtModule;
let ortPromise: Promise<OrtModule> | null = null;

async function ensureOrt(): Promise<OrtModule> {
  if (ort) return ort;
  ortPromise ??= import(
    /* webpackIgnore: true */
    new URL(
      `/ort/onnxruntime/${LOCAL_RUNTIME_VERSION}/ort.webgpu.bundle.min.mjs`,
      self.location.origin,
    ).href
  ) as Promise<OrtModule>;
  ort = await ortPromise;
  return ort;
}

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
  cache: LocalModelDiagnostics["cache"];
  downloaded: number;
  fromCache: number;
}

interface RunState {
  stage: LocalStage;
}

let busy = false;
let assets: LoadedAssets | null = null;
let loadedModelId: LocalModelId | null = null;
let runtimeConfigured = false;
let gpuSession: OrtTypes.InferenceSession | null = null;
let wasmSession: OrtTypes.InferenceSession | null = null;
let gpuUnavailable: string | undefined;

function errorText(error: unknown): string {
  if (error instanceof Error) return error.message || error.name;
  return String(error);
}

function emitProgress(id: number, progress: LocalModelProgress) {
  const message: LocalModelWorkerMessage = { type: "progress", id, progress };
  self.postMessage(message);
}

function createDiagnostics(model: LocalModelSpec): LocalModelDiagnostics {
  return {
    model: {
      id: model.id,
      name: model.name,
      revision: model.revision,
      precision: model.precision,
    },
    runtimeVersion: LOCAL_RUNTIME_VERSION,
    input: { width: 0, height: 0 },
    inferenceInput: {
      width: 0,
      height: 0,
      profile: model.inputProfile,
    },
    backend: null,
    requestedBackend: "gpu" in navigator ? "webgpu" : "wasm",
    cache: { persistent: false, model: "miss", runtime: "miss" },
    bytes: {
      downloaded: 0,
      fromCache: 0,
      expected: getModelFirstDownloadBytes(model.id),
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

function getAssetSpecs(model: LocalModelSpec): AssetSpec[] {
  const runtimeSpecs = LOCAL_RUNTIME_FILES.map((file) => {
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
  const asset = getModelAsset(model.id);
  return [
    ...runtimeSpecs,
    {
      cachePath: modelCachePath(model.id),
      sources: [
        {
          label: "站点静态资源",
          urls: modelChunkUrls(model.id, self.location.origin),
        },
        { label: "Hugging Face", urls: modelRemoteUrls(model.id) },
      ],
      bytes: asset.bytes,
      sha256: asset.sha256,
      contentType: "application/octet-stream",
      label: `${model.name} 模型`,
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
  model: LocalModelSpec,
  diagnostics: LocalModelDiagnostics,
  emit: (progress: LocalModelProgress) => void,
): Promise<void> {
  if (assets && loadedModelId !== model.id) {
    throw new Error("Worker 正在处理其他模型，请重建 Worker");
  }
  const specs = getAssetSpecs(model);
  const cache = await openAssetCache();
  let cacheWritable = cache !== null;
  let cacheNote = cache ? undefined : "此环境不可用持久缓存，本次直接下载";
  const origin = self.location.origin;
  const loaded = new Map<string, ArrayBuffer>();
  const cachedPaths = new Set<string>();
  let fromCache = 0;
  const modelPath = modelCachePath(model.id);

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
    model: cachedPaths.has(modelPath) ? "hit" : "miss",
    runtime: LOCAL_RUNTIME_FILES.every((file) =>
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

  const runtime = LOCAL_RUNTIME_FILES.map(
    (file) => loaded.get(runtimeCachePath(file.name))!,
  );
  const modelData = loaded.get(modelPath)!;
  if (!modelData || runtime.some((item) => !item)) {
    throw new Error("模型或运行库资源缺失");
  }

  if (cache) {
    const keepKeys = [
      ...LOCAL_RUNTIME_FILES.map((file) =>
        assetCacheKey(runtimeCachePath(file.name), origin),
      ),
      ...LOCAL_MODEL_LIST.map((item) =>
        assetCacheKey(modelCachePath(item.id), origin),
      ),
    ];
    await pruneAssetCache(cache, keepKeys);
  }
  await deleteStaleAssetCaches();

  const runtimeFromCache = LOCAL_RUNTIME_FILES.every((file) =>
    cachedPaths.has(runtimeCachePath(file.name)),
  );
  const modelFromCache = cachedPaths.has(modelPath);
  assets = {
    runtime,
    model: modelData,
    cache: {
      persistent: cacheWritable,
      model: modelFromCache ? "hit" : "miss",
      runtime: runtimeFromCache ? "hit" : "miss",
      note: cacheNote,
    },
    downloaded,
    fromCache,
  };
  loadedModelId = model.id;
  diagnostics.cache = assets.cache;
  diagnostics.bytes = {
    downloaded,
    fromCache,
    expected: getModelFirstDownloadBytes(model.id),
  };
}

async function configureRuntime() {
  if (runtimeConfigured || !assets) return;
  ort = await ensureOrt();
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

async function ensureSession(diagnostics: LocalModelDiagnostics): Promise<{
  session: OrtTypes.InferenceSession;
  backend: LocalBackend;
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
        graphOptimizationLevel: "all",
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
    graphOptimizationLevel: "all",
    executionProviders: ["wasm"],
  });
  diagnostics.timings.sessionMs += performance.now() - started;
  return { session: wasmSession, backend: "wasm", reused: false };
}

function createCanvas(width: number, height: number) {
  const ctx = new OffscreenCanvas(width, height).getContext("2d", {
    willReadFrequently: true,
  });
  if (!ctx) throw new Error("无法创建画布");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  return ctx;
}

function prepareInput(
  image: ImageBitmap,
  target: { width: number; height: number },
  model: LocalModelSpec,
) {
  const mask = createCanvas(target.width, target.height);
  mask.drawImage(image, 0, 0, target.width, target.height);
  const frame = mask.getImageData(0, 0, target.width, target.height);
  const pixels = target.width * target.height;
  const input = new Float32Array(3 * pixels);
  for (let channel = 0; channel < 3; channel++) {
    for (let i = 0; i < pixels; i++) {
      input[channel * pixels + i] =
        (frame.data[4 * i + channel] / 255 - model.input.mean[channel]) /
        model.input.std[channel];
    }
  }
  return { mask, frame, input, pixels };
}

function clamp01(value: number) {
  return value <= 0 ? 0 : value >= 1 ? 1 : value;
}

function transformMatte(
  raw: Float32Array,
  output: LocalModelOutputSpec,
): Float32Array {
  const result = new Float32Array(raw.length);
  if (output.transform === "sigmoid") {
    for (let i = 0; i < raw.length; i++) {
      result[i] = 1 / (1 + Math.exp(-raw[i]));
    }
    return result;
  }
  if (output.transform === "probability") {
    for (let i = 0; i < raw.length; i++) {
      result[i] = clamp01(raw[i]);
    }
    return result;
  }

  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] < min) min = raw[i];
    if (raw[i] > max) max = raw[i];
  }
  const span = max - min;
  if (!Number.isFinite(span) || span < 1e-6) {
    return result;
  }
  for (let i = 0; i < raw.length; i++) {
    result[i] = clamp01((raw[i] - min) / span);
  }
  return result;
}

function applyMatte(
  mask: OffscreenCanvasRenderingContext2D,
  frame: ImageData,
  alpha: Float32Array,
) {
  for (let i = 0; i < alpha.length; i++) {
    frame.data[4 * i + 3] = Math.round(clamp01(alpha[i]) * 255);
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

function extractOutput(
  outputs: Record<string, OrtTypes.Tensor>,
  model: LocalModelSpec,
  pixels: number,
) {
  const tensor = outputs[model.output.tensorName] ?? Object.values(outputs)[0];
  const data = tensor?.data;
  if (!(data instanceof Float32Array) || data.length !== pixels) {
    throw new Error(
      `遮罩格式错误（期望 ${pixels} 个值，实际 ${Array.isArray(data) ? data.length : "未知"}）`,
    );
  }
  return data;
}

async function remove(
  file: File,
  model: LocalModelSpec,
  id: number,
  diagnostics: LocalModelDiagnostics,
  run: RunState,
): Promise<Blob> {
  const started = performance.now();
  const emit = (progress: LocalModelProgress) => emitProgress(id, progress);
  let image: ImageBitmap | null = null;

  try {
    if (!assets) {
      run.stage = "download";
      const assetStarted = performance.now();
      try {
        await loadAssets(model, diagnostics, emit);
      } finally {
        diagnostics.timings.downloadMs = performance.now() - assetStarted;
      }
      await configureRuntime();
    } else {
      diagnostics.cache = {
        ...assets.cache,
        model: "hit",
        runtime: "hit",
      };
      diagnostics.bytes = {
        downloaded: 0,
        fromCache: 0,
        expected: getModelFirstDownloadBytes(model.id),
      };
    }

    run.stage = "session";
    emit({ stage: "session", detail: "准备输入图片" });
    const prepareStarted = performance.now();
    image = await createImageBitmap(file);
    diagnostics.input = { width: image.width, height: image.height };
    const target = getModelInputSize(model, image.width, image.height);
    diagnostics.inferenceInput = {
      width: target.width,
      height: target.height,
      profile: target.profile,
    };
    const { mask, frame, input, pixels } = prepareInput(image, target, model);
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
    const feeds: Record<string, OrtTypes.Tensor> = {
      [model.input.tensorName]: new ort.Tensor("float32", input, [
        1,
        3,
        target.height,
        target.width,
      ]),
    };
    const runOnce = async (activeSession: OrtTypes.InferenceSession) => {
      const startedAt = performance.now();
      try {
        return await activeSession.run(feeds);
      } finally {
        diagnostics.timings.inferenceMs += performance.now() - startedAt;
      }
    };
    let outputs: Record<string, OrtTypes.Tensor>;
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

    const raw = extractOutput(outputs, model, pixels);
    const alpha = transformMatte(raw, model.output);
    run.stage = "encode";
    emit({ stage: "encode", detail: "生成透明 PNG" });
    const encodeStarted = performance.now();
    applyMatte(mask, frame, alpha);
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

async function handleRun(id: number, file: File, modelId: LocalModelId) {
  const model = isLocalModelId(modelId)
    ? LOCAL_MODELS[modelId]
    : LOCAL_MODELS["birefnet-lite-512"];
  if (busy) {
    const diagnostics = createDiagnostics(model);
    diagnostics.failureStage = "session";
    diagnostics.failure = "已有任务正在运行";
    const message: LocalModelWorkerMessage = {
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
  const diagnostics = createDiagnostics(model);
  const run: RunState = { stage: "download" };
  try {
    const blob = await remove(file, model, id, diagnostics, run);
    const message: LocalModelWorkerMessage = {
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
    console.error(`${model.name} 处理失败`, error);
    const payload: LocalModelWorkerMessage = {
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

self.onmessage = (event: MessageEvent<LocalModelWorkerRequest>) => {
  if (event.data?.type !== "run") return;
  void handleRun(event.data.id, event.data.file, event.data.modelId);
};
