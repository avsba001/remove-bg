import manifestJson from "./local-models.manifest.json";
import type { LocalModelId, LocalStage } from "./local-model.types";

interface RuntimeFileManifest {
  name: string;
  bytes: number;
  sha256: string;
  contentType: string;
  split: boolean;
}

interface ModelAssetManifest {
  repo: string;
  revision: string;
  precision: string;
  file: string;
  bytes: number;
  sha256: string;
  publicPrefix: string;
}

interface LocalModelsManifest {
  chunkBytes: number;
  runtime: {
    version: string;
    publicPrefix: string;
    wasmChunkBytes: number;
    files: RuntimeFileManifest[];
  };
  models: Record<LocalModelId, ModelAssetManifest>;
}

const manifest = manifestJson as LocalModelsManifest;

export type ModelTag = "通用" | "高清" | "人像";

export type ModelSizingPolicy =
  | { kind: "fixed"; width: number; height: number }
  | { kind: "long-side-buckets"; buckets: number[]; multiple: number }
  | { kind: "shortest-edge"; shortestEdge: number; multiple: number };

export type ModelOutputTransform =
  | "sigmoid"
  | "probability"
  | "probability-minmax";

export interface LocalModelInputSpec {
  tensorName: string;
  sizing: ModelSizingPolicy;
  mean: [number, number, number];
  std: [number, number, number];
}

export interface LocalModelOutputSpec {
  tensorName: string;
  transform: ModelOutputTransform;
}

export interface LocalModelSpec {
  id: LocalModelId;
  name: string;
  tag: ModelTag;
  description: string;
  precision: string;
  revision: string;
  /** Part of the cache key; encodes how the image is sized before inference. */
  inputProfile: string;
  input: LocalModelInputSpec;
  output: LocalModelOutputSpec;
}

export interface ModelInputDimensions {
  width: number;
  height: number;
  profile: string;
}

export const LOCAL_MODEL_IDS = [
  "birefnet-lite-512",
  "birefnet-lite-2k",
  "isnet-general",
  "modnet-portrait",
] as const satisfies readonly LocalModelId[];

export const DEFAULT_LOCAL_MODEL_ID: LocalModelId = "birefnet-lite-512";

const RAW_MODELS: Record<LocalModelId, Omit<LocalModelSpec, "revision">> = {
  "birefnet-lite-512": {
    id: "birefnet-lite-512",
    name: "BiRefNet Lite 512",
    tag: "通用",
    description: "通用抠图，均衡细节与速度",
    precision: manifest.models["birefnet-lite-512"].precision,
    inputProfile: "512x512",
    input: {
      tensorName: "input_image",
      sizing: { kind: "fixed", width: 512, height: 512 },
      mean: [0.485, 0.456, 0.406],
      std: [0.229, 0.224, 0.225],
    },
    output: { tensorName: "output_image", transform: "sigmoid" },
  },
  "birefnet-lite-2k": {
    id: "birefnet-lite-2k",
    name: "BiRefNet Lite 2K",
    tag: "高清",
    description: "高分辨率图片，按原图长边选择 1024/1536 输入",
    precision: manifest.models["birefnet-lite-2k"].precision,
    inputProfile: "dynamic-64-up-to-1536",
    input: {
      tensorName: "input_image",
      sizing: {
        kind: "long-side-buckets",
        buckets: [1024, 1536],
        multiple: 64,
      },
      mean: [0.485, 0.456, 0.406],
      std: [0.229, 0.224, 0.225],
    },
    output: { tensorName: "output_image", transform: "sigmoid" },
  },
  "isnet-general": {
    id: "isnet-general",
    name: "IS-Net",
    tag: "通用",
    description: "通用抠图，兼容优先",
    precision: manifest.models["isnet-general"].precision,
    inputProfile: "1024x1024",
    input: {
      tensorName: "input_image",
      sizing: { kind: "fixed", width: 1024, height: 1024 },
      mean: [0.5, 0.5, 0.5],
      std: [1, 1, 1],
    },
    output: { tensorName: "output_image", transform: "probability-minmax" },
  },
  "modnet-portrait": {
    id: "modnet-portrait",
    name: "MODNet",
    tag: "人像",
    description: "人像与发丝专用，其他题材效果可能较差",
    precision: manifest.models["modnet-portrait"].precision,
    inputProfile: "shortest-512-multiple-32",
    input: {
      tensorName: "input",
      sizing: { kind: "shortest-edge", shortestEdge: 512, multiple: 32 },
      mean: [0.5, 0.5, 0.5],
      std: [0.5, 0.5, 0.5],
    },
    output: { tensorName: "output", transform: "probability" },
  },
};

export const LOCAL_MODELS = Object.fromEntries(
  LOCAL_MODEL_IDS.map((id) => [
    id,
    { ...RAW_MODELS[id], revision: manifest.models[id].revision },
  ]),
) as Record<LocalModelId, LocalModelSpec>;

export const LOCAL_MODEL_LIST: LocalModelSpec[] = LOCAL_MODEL_IDS.map(
  (id) => LOCAL_MODELS[id],
);

export const LOCAL_RUNTIME_VERSION = manifest.runtime.version;
export const LOCAL_RUNTIME_FILES = manifest.runtime.files;
export const LOCAL_RUNTIME_PUBLIC_PREFIX = manifest.runtime.publicPrefix;
export const LOCAL_RUNTIME_BYTES = LOCAL_RUNTIME_FILES.reduce(
  (sum, file) => sum + file.bytes,
  0,
);

export function isLocalModelId(value: unknown): value is LocalModelId {
  return (
    typeof value === "string" &&
    (LOCAL_MODEL_IDS as readonly string[]).includes(value)
  );
}

export function getModelAsset(id: LocalModelId): ModelAssetManifest {
  return manifest.models[id];
}

export function getModelBytes(id: LocalModelId): number {
  return manifest.models[id].bytes;
}

export function getModelFirstDownloadBytes(id: LocalModelId): number {
  return manifest.models[id].bytes + LOCAL_RUNTIME_BYTES;
}

export function modelChunkCount(id: LocalModelId): number {
  return Math.ceil(manifest.models[id].bytes / manifest.chunkBytes);
}

function modelChunkStem(id: LocalModelId): string {
  const fileName = manifest.models[id].file.split("/").pop() ?? "model.onnx";
  return fileName.replace(/\.onnx$/i, "");
}

export function modelChunkUrls(id: LocalModelId, origin: string): string[] {
  const asset = manifest.models[id];
  const stem = modelChunkStem(id);
  return Array.from(
    { length: modelChunkCount(id) },
    (_, index) =>
      `${origin}${asset.publicPrefix}/${stem}.part-${String(index).padStart(3, "0")}.bin`,
  );
}

/** Browser-side fallback; the same-origin chunks are always tried first. */
export function modelRemoteUrls(id: LocalModelId): string[] {
  const asset = manifest.models[id];
  return [
    `https://huggingface.co/${asset.repo}/resolve/${asset.revision}/${asset.file}`,
  ];
}

export function runtimeAssetUrls(name: string): string[] {
  return [
    `https://cdn.jsdelivr.net/npm/onnxruntime-web@${LOCAL_RUNTIME_VERSION}/dist/${name}`,
    `https://unpkg.com/onnxruntime-web@${LOCAL_RUNTIME_VERSION}/dist/${name}`,
  ];
}

export function runtimePublicUrls(name: string, origin: string): string[] {
  const spec = LOCAL_RUNTIME_FILES.find((file) => file.name === name);
  if (!spec) return [];
  if (!spec.split) {
    return [`${origin}${LOCAL_RUNTIME_PUBLIC_PREFIX}/${name}`];
  }
  const count = Math.ceil(spec.bytes / manifest.runtime.wasmChunkBytes);
  return Array.from(
    { length: count },
    (_, index) =>
      `${origin}${LOCAL_RUNTIME_PUBLIC_PREFIX}/${name}.part-${String(index).padStart(3, "0")}.bin`,
  );
}

export function modelCachePath(id: LocalModelId): string {
  const spec = LOCAL_MODELS[id];
  const asset = manifest.models[id];
  return `model/${id}/${asset.revision}/${asset.precision}/${spec.inputProfile}`;
}

export function runtimeCachePath(name: string): string {
  return `runtime/${LOCAL_RUNTIME_VERSION}/${name}`;
}

export const LOCAL_CACHE_PREFIX = "remove-bg-local-";
export const LOCAL_CACHE_NAME = `${LOCAL_CACHE_PREFIX}assets-v1`;
export const LEGACY_CACHE_PREFIX = "remove-bg-birefnet-";
export const LOCAL_CACHE_PATH_PREFIX = "/__remove-bg-assets/";

export const LOCAL_STAGE_LABELS: Record<LocalStage, string> = {
  download: "下载模型与运行库",
  session: "初始化会话",
  inference: "推理",
  encode: "编码 PNG",
};

export function getModelInputSize(
  spec: LocalModelSpec,
  sourceWidth: number,
  sourceHeight: number,
): ModelInputDimensions {
  const width = Math.max(1, Math.round(sourceWidth));
  const height = Math.max(1, Math.round(sourceHeight));
  const sizing = spec.input.sizing;

  if (sizing.kind === "fixed") {
    return {
      width: sizing.width,
      height: sizing.height,
      profile: spec.inputProfile,
    };
  }

  if (sizing.kind === "long-side-buckets") {
    const multiple = sizing.multiple;
    const longSide = Math.max(width, height);
    const shortSide = Math.min(width, height);
    const bucket =
      sizing.buckets.find((candidate) => longSide <= candidate) ??
      sizing.buckets[sizing.buckets.length - 1];
    const scaledShort = Math.max(
      multiple,
      Math.round((shortSide * bucket) / longSide / multiple) * multiple,
    );
    const short = Math.min(bucket, scaledShort);
    return width >= height
      ? { width: bucket, height: short, profile: spec.inputProfile }
      : { width: short, height: bucket, profile: spec.inputProfile };
  }

  const multiple = sizing.multiple;
  const shortest = Math.min(width, height);
  const scale = sizing.shortestEdge / shortest;
  const targetWidth = Math.max(
    multiple,
    Math.round((width * scale) / multiple) * multiple,
  );
  const targetHeight = Math.max(
    multiple,
    Math.round((height * scale) / multiple) * multiple,
  );
  return {
    width: targetWidth,
    height: targetHeight,
    profile: spec.inputProfile,
  };
}
