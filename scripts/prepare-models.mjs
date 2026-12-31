#!/usr/bin/env node
// Verify and, when needed, fetch/split the self-hosted local model weights.
// Existing valid chunks are reused without network access. Source order for a
// missing model: local .cache/models files, then Hugging Face, then hf-mirror.
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MANIFEST = JSON.parse(
  readFileSync(
    path.join(ROOT, "src", "lib", "local-models.manifest.json"),
    "utf8",
  ),
);
const CHUNK_BYTES = MANIFEST.chunkBytes;
const LOCAL_CACHE_DIR = path.resolve(ROOT, "..", ".cache", "models");
const LEGACY_LOCAL_FILE = path.resolve(ROOT, "..", ".cache", "model_fp16.onnx");
const STRICT =
  process.argv.includes("--strict") ||
  process.env.LOCAL_MODELS_STRICT === "1" ||
  process.env.BIREFNET_MODEL_STRICT === "1";

function sha256(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

function verify(buffer, model, id) {
  if (buffer.byteLength !== model.bytes) {
    throw new Error(
      `${id}: unexpected size ${buffer.byteLength}, wanted ${model.bytes}`,
    );
  }
  if (sha256(buffer) !== model.sha256) {
    throw new Error(`${id}: SHA-256 mismatch`);
  }
}

function publicDirFor(prefix) {
  return path.join(ROOT, "public", prefix.replace(/^\/+/, ""));
}

function chunkStem(model) {
  return (model.file.split("/").pop() ?? "model.onnx").replace(/\.onnx$/i, "");
}

function chunkCount(model) {
  return Math.ceil(model.bytes / CHUNK_BYTES);
}

function chunkPaths(id, model) {
  const dir = publicDirFor(model.publicPrefix);
  const stem = chunkStem(model);
  return Array.from({ length: chunkCount(model) }, (_, index) =>
    path.join(dir, `${stem}.part-${String(index).padStart(3, "0")}.bin`),
  );
}

function readValidParts(id, model) {
  const paths = chunkPaths(id, model);
  if (!paths.every((file) => existsSync(file))) return null;
  try {
    const buffer = Buffer.concat(paths.map((file) => readFileSync(file)));
    verify(buffer, model, id);
    return buffer;
  } catch (error) {
    console.warn(
      `[prepare-models] existing parts for ${id} are invalid: ${error.message}`,
    );
    return null;
  }
}

function writeParts(id, model, buffer) {
  verify(buffer, model, id);
  const paths = chunkPaths(id, model);
  const dir = path.dirname(paths[0]);
  mkdirSync(dir, { recursive: true });
  const temporary = paths.map((file) => `${file}.tmp`);
  for (let index = 0; index < paths.length; index++) {
    const start = index * CHUNK_BYTES;
    const end = Math.min(start + CHUNK_BYTES, buffer.byteLength);
    writeFileSync(temporary[index], buffer.subarray(start, end));
  }
  paths.forEach((target, index) => renameSync(temporary[index], target));
  const stem = chunkStem(model);
  for (const name of readdirSync(dir)) {
    if (
      name.startsWith(`${stem}.part-`) &&
      (name.endsWith(".bin") || name.endsWith(".tmp")) &&
      !paths.some((file) => path.basename(file) === name)
    ) {
      rmSync(path.join(dir, name), { force: true });
    }
  }
}

function localCandidates(id, model) {
  const base = model.file.split("/").pop() ?? "model_fp16.onnx";
  const candidates = [];
  const key = `LOCAL_MODEL_FILE_${id.toUpperCase().replace(/-/g, "_")}`;
  if (process.env[key]) candidates.push(process.env[key]);
  if (id === "birefnet-lite-512" && process.env.BIREFNET_MODEL_FILE) {
    candidates.push(process.env.BIREFNET_MODEL_FILE);
  }
  candidates.push(path.join(LOCAL_CACHE_DIR, id, base));
  if (existsSync(LOCAL_CACHE_DIR)) {
    for (const entry of readdirSync(LOCAL_CACHE_DIR, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        candidates.push(path.join(LOCAL_CACHE_DIR, entry.name, base));
      }
    }
  }
  if (id === "birefnet-lite-512") candidates.push(LEGACY_LOCAL_FILE);
  return Array.from(new Set(candidates)).filter((file) => existsSync(file));
}

function remoteUrls(id, model) {
  const key = `LOCAL_MODEL_URLS_${id.toUpperCase().replace(/-/g, "_")}`;
  const configured = process.env[key] || process.env.LOCAL_MODEL_URLS;
  if (configured) {
    return configured
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean);
  }
  return [
    `https://huggingface.co/${model.repo}/resolve/${model.revision}/${model.file}`,
    `https://hf-mirror.com/${model.repo}/resolve/${model.revision}/${model.file}`,
  ];
}

async function fetchModel(url, id, model) {
  console.log(`[prepare-models] ${id}: downloading ${url}`);
  const response = await fetch(url, {
    redirect: "follow",
    signal: AbortSignal.timeout(300_000),
    headers: { "user-agent": "remove-bg-prepare-models/1.0" },
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const buffer = Buffer.from(await response.arrayBuffer());
  verify(buffer, model, id);
  return buffer;
}

async function prepareOne(id, model) {
  if (readValidParts(id, model)) {
    return { id, cached: true };
  }

  const errors = [];
  let buffer = null;
  let source = "";
  for (const file of localCandidates(id, model)) {
    try {
      const candidate = readFileSync(file);
      verify(candidate, model, id);
      buffer = candidate;
      source = file;
      break;
    } catch (error) {
      errors.push(`${file}: ${error.message}`);
    }
  }
  if (!buffer) {
    for (const url of remoteUrls(id, model)) {
      try {
        buffer = await fetchModel(url, id, model);
        source = url;
        break;
      } catch (error) {
        errors.push(`${url}: ${error.message}`);
      }
    }
  }
  if (!buffer) {
    throw new Error(
      `could not obtain the model; tried:\n    ${errors.join("\n    ")}`,
    );
  }
  writeParts(id, model, buffer);
  return {
    id,
    cached: false,
    parts: chunkCount(model),
    source,
    maxChunkMb: (Math.min(CHUNK_BYTES, model.bytes) / 1_000_000).toFixed(1),
  };
}

async function main() {
  const ids = Object.keys(MANIFEST.models);
  const results = [];
  const failures = [];
  for (const id of ids) {
    try {
      results.push(await prepareOne(id, MANIFEST.models[id]));
    } catch (error) {
      failures.push(`${id}: ${error.message}`);
    }
  }

  for (const result of results) {
    if (result.cached) {
      console.log(
        `[prepare-models] ready: ${result.id} (${(MANIFEST.models[result.id].bytes / 1_000_000).toFixed(1)} MB, existing parts)`,
      );
    } else {
      console.log(
        `[prepare-models] wrote ${result.id}: ${result.parts} part(s), max ${result.maxChunkMb} MB each, from ${result.source}`,
      );
    }
  }
  if (failures.length) {
    throw new Error(failures.join("\n  "));
  }
  console.log(
    `[prepare-models] ready: ${results.length}/${ids.length} models (${(Object.values(MANIFEST.models).reduce((sum, model) => sum + model.bytes, 0) / 1_000_000).toFixed(1)} MB weights total)`,
  );
}

main().catch((error) => {
  console.warn(`[prepare-models] ${error.message}`);
  console.warn(
    "[prepare-models] model chunks are unavailable for at least one model; the app will fall back to Hugging Face for that model at runtime.",
  );
  if (STRICT) process.exitCode = 1;
});
