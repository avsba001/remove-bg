import type { BiRefNetStage } from "./birefnet.types";

export const BIREFNET_SIZE = 512;
export const BIREFNET_MODEL_REVISION =
  "a1ef059c89d8982b4b5f801915024d8e2d55ea87";
export const BIREFNET_PRECISION = "fp16";
export const BIREFNET_RUNTIME_VERSION = "1.31.1";

const MODEL_PATH = `shozebDev/birefnet-lite-512-onnx/resolve/${BIREFNET_MODEL_REVISION}/onnx/model_fp16.onnx`;

export const BIREFNET_MODEL = {
  bytes: 98451949,
  sha256: "cdcc278ab17011c8507c83f368935527a7cde826dec4dff7f3dc6e18474f4a81",
  // The same-origin chunks built from public/ are preferred; Hugging Face is the fallback.
  remoteUrls: [`https://huggingface.co/${MODEL_PATH}`],
} as const;

// Cloudflare Pages rejects assets over 25 MiB, so the model is shipped as 24 MiB parts.
export const BIREFNET_MODEL_CHUNK_BYTES = 24 * 1024 * 1024;
export const BIREFNET_MODEL_CHUNK_COUNT = Math.ceil(
  BIREFNET_MODEL.bytes / BIREFNET_MODEL_CHUNK_BYTES,
);
export const BIREFNET_MODEL_PUBLIC_PREFIX = `/models/birefnet-lite-512-fp16/${BIREFNET_MODEL_REVISION.slice(0, 12)}`;

export function modelChunkUrls(origin: string): string[] {
  return Array.from(
    { length: BIREFNET_MODEL_CHUNK_COUNT },
    (_, index) =>
      `${origin}${BIREFNET_MODEL_PUBLIC_PREFIX}/model_fp16.part-${String(index).padStart(3, "0")}.bin`,
  );
}

export const BIREFNET_RUNTIME_FILES = [
  {
    name: "ort-wasm-simd-threaded.asyncify.mjs",
    bytes: 53457,
    sha256: "59cf781530e1a16df2a291d78798e3ec1152467edaec402d6f9599d85047c302",
    contentType: "text/javascript",
  },
  {
    name: "ort-wasm-simd-threaded.asyncify.wasm",
    bytes: 28747738,
    sha256: "ca319e9539cd0f1e291cf56074760121eaf39650f5dbf84b6e52c07f4b2944ec",
    contentType: "application/wasm",
  },
] as const;

export function runtimeAssetUrls(name: string): string[] {
  return [
    `https://cdn.jsdelivr.net/npm/onnxruntime-web@${BIREFNET_RUNTIME_VERSION}/dist/${name}`,
    `https://unpkg.com/onnxruntime-web@${BIREFNET_RUNTIME_VERSION}/dist/${name}`,
  ];
}

// The ORT WASM binary is 28.7 MB, above Cloudflare Pages' 25 MiB file limit.
export const BIREFNET_RUNTIME_WASM_CHUNK_BYTES = 16 * 1024 * 1024;
export const BIREFNET_RUNTIME_PUBLIC_PREFIX = `/ort/birefnet/${BIREFNET_RUNTIME_VERSION}`;

export function runtimePublicUrls(fileName: string, origin: string): string[] {
  const spec = BIREFNET_RUNTIME_FILES.find((file) => file.name === fileName);
  if (!spec) return [];
  if (!fileName.endsWith(".wasm")) {
    return [`${origin}${BIREFNET_RUNTIME_PUBLIC_PREFIX}/${fileName}`];
  }
  const count = Math.ceil(spec.bytes / BIREFNET_RUNTIME_WASM_CHUNK_BYTES);
  return Array.from(
    { length: count },
    (_, index) =>
      `${origin}${BIREFNET_RUNTIME_PUBLIC_PREFIX}/${fileName}.part-${String(index).padStart(3, "0")}.bin`,
  );
}

export const BIREFNET_ASSET_BYTES =
  BIREFNET_MODEL.bytes +
  BIREFNET_RUNTIME_FILES.reduce((sum, file) => sum + file.bytes, 0);

export const BIREFNET_CACHE_PREFIX = "remove-bg-birefnet-";
export const BIREFNET_CACHE_NAME = `${BIREFNET_CACHE_PREFIX}assets-v1`;
export const BIREFNET_CACHE_PATH_PREFIX = "/__remove-bg-assets/";

// Keys carry every input that can change the bytes: revision, precision, size and runtime version.
export function modelCachePath(): string {
  return `model/${BIREFNET_MODEL_REVISION}/${BIREFNET_PRECISION}/${BIREFNET_SIZE}`;
}

export function runtimeCachePath(name: string): string {
  return `runtime/${BIREFNET_RUNTIME_VERSION}/${name}`;
}

export const BIREFNET_STAGE_LABELS: Record<BiRefNetStage, string> = {
  download: "下载模型与运行库",
  session: "初始化会话",
  inference: "推理",
  encode: "编码 PNG",
};
