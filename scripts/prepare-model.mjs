#!/usr/bin/env node
// Fetch, verify and split the BiRefNet Lite FP16 model into <25 MiB static parts.
// Cloudflare Pages rejects larger files and browsers in some networks cannot reach
// Hugging Face directly. Existing valid parts are reused without any network access.
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REVISION = "a1ef059c89d8982b4b5f801915024d8e2d55ea87";
const MODEL = {
  bytes: 98451949,
  sha256: "cdcc278ab17011c8507c83f368935527a7cde826dec4dff7f3dc6e18474f4a81",
};
const CHUNK_BYTES = 24 * 1024 * 1024;
const CHUNK_COUNT = Math.ceil(MODEL.bytes / CHUNK_BYTES);
const PART_PREFIX = "model_fp16.part-";
const PUBLIC_REL = path.join(
  "public",
  "models",
  "birefnet-lite-512-fp16",
  REVISION.slice(0, 12),
);
const OUT_DIR = path.join(ROOT, PUBLIC_REL);
const PART_PATHS = Array.from({ length: CHUNK_COUNT }, (_, index) =>
  path.join(OUT_DIR, `${PART_PREFIX}${String(index).padStart(3, "0")}.bin`),
);
const REMOTE_PATH = `shozebDev/birefnet-lite-512-onnx/resolve/${REVISION}/onnx/model_fp16.onnx`;
const REMOTE_URLS = (process.env.BIREFNET_MODEL_URLS || "")
  .split(",")
  .map((value) => value.trim())
  .filter(Boolean);
if (!REMOTE_URLS.length) {
  REMOTE_URLS.push(
    `https://huggingface.co/${REMOTE_PATH}`,
    `https://hf-mirror.com/${REMOTE_PATH}`,
  );
}
const LOCAL_FILE =
  process.env.BIREFNET_MODEL_FILE ||
  path.join(ROOT, ".cache", "model_fp16.onnx");
const STRICT =
  process.argv.includes("--strict") ||
  process.env.BIREFNET_MODEL_STRICT === "1";

function sha256(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

function verify(buffer) {
  if (buffer.byteLength !== MODEL.bytes) {
    throw new Error(
      `unexpected size ${buffer.byteLength}, wanted ${MODEL.bytes}`,
    );
  }
  if (sha256(buffer) !== MODEL.sha256) {
    throw new Error("SHA-256 mismatch");
  }
}

function readValidParts() {
  if (!PART_PATHS.every((file) => existsSync(file))) return null;
  try {
    const buffer = Buffer.concat(PART_PATHS.map((file) => readFileSync(file)));
    verify(buffer);
    return buffer;
  } catch (error) {
    console.warn(
      `[prepare-model] existing parts are invalid: ${error.message}`,
    );
    return null;
  }
}

function writeParts(buffer) {
  verify(buffer);
  mkdirSync(OUT_DIR, { recursive: true });
  const temporary = PART_PATHS.map((file) => `${file}.tmp`);
  for (let index = 0; index < CHUNK_COUNT; index++) {
    const start = index * CHUNK_BYTES;
    const end = Math.min(start + CHUNK_BYTES, buffer.byteLength);
    writeFileSync(temporary[index], buffer.subarray(start, end));
  }
  for (let index = 0; index < CHUNK_COUNT; index++) {
    renameSync(temporary[index], PART_PATHS[index]);
  }
  for (const name of readdirSync(OUT_DIR)) {
    if (
      name.startsWith(PART_PREFIX) &&
      (name.endsWith(".bin") || name.endsWith(".tmp")) &&
      !PART_PATHS.some((file) => path.basename(file) === name)
    ) {
      rmSync(path.join(OUT_DIR, name), { force: true });
    }
  }
}

function readLocal(file) {
  const buffer = readFileSync(file);
  verify(buffer);
  return buffer;
}

async function fetchModel(url) {
  console.log(`[prepare-model] downloading ${url}`);
  const response = await fetch(url, {
    redirect: "follow",
    signal: AbortSignal.timeout(300_000),
    headers: { "user-agent": "remove-bg-prepare-model/1.0" },
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const buffer = Buffer.from(await response.arrayBuffer());
  verify(buffer);
  return buffer;
}

async function main() {
  if (readValidParts()) {
    console.log(
      `[prepare-model] ready: ${CHUNK_COUNT} parts, ${(MODEL.bytes / 1_000_000).toFixed(1)} MB in ${PUBLIC_REL}`,
    );
    return;
  }

  let buffer = null;
  let source = "";
  const errors = [];

  if (LOCAL_FILE && existsSync(LOCAL_FILE)) {
    try {
      buffer = readLocal(LOCAL_FILE);
      source = LOCAL_FILE;
    } catch (error) {
      errors.push(`${LOCAL_FILE}: ${error.message}`);
    }
  }
  if (!buffer) {
    for (const url of REMOTE_URLS) {
      try {
        buffer = await fetchModel(url);
        source = url;
        break;
      } catch (error) {
        errors.push(`${url}: ${error.message}`);
      }
    }
  }
  if (!buffer) {
    throw new Error(`could not obtain the model:\n  ${errors.join("\n  ")}`);
  }

  writeParts(buffer);
  console.log(
    `[prepare-model] wrote ${CHUNK_COUNT} parts (${(statSync(PART_PATHS[0]).size / 1_000_000).toFixed(1)} MB max each) from ${source}`,
  );
}

main().catch((error) => {
  console.warn(`[prepare-model] ${error.message}`);
  console.warn(
    "[prepare-model] model chunks are unavailable; the app will fall back to Hugging Face at runtime.",
  );
  if (STRICT) process.exitCode = 1;
});
