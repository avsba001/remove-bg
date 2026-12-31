#!/usr/bin/env node
// Copy the ORT WebGPU runtime from node_modules into same-origin static assets.
// The WASM binary is split so every file stays below Cloudflare Pages' 25 MiB limit.
// If node_modules is unavailable, existing valid chunks are reused or the app falls
// back to jsDelivr/unpkg at runtime.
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
const VERSION = "1.31.1";
const FILES = [
  {
    name: "ort-wasm-simd-threaded.asyncify.mjs",
    bytes: 53457,
    sha256: "59cf781530e1a16df2a291d78798e3ec1152467edaec402d6f9599d85047c302",
  },
  {
    name: "ort-wasm-simd-threaded.asyncify.wasm",
    bytes: 28747738,
    sha256: "ca319e9539cd0f1e291cf56074760121eaf39650f5dbf84b6e52c07f4b2944ec",
  },
];
const WASM_CHUNK_BYTES = 16 * 1024 * 1024;
const SOURCE_DIR = path.join(
  ROOT,
  "node_modules",
  "onnxruntime-web-birefnet",
  "dist",
);
const OUT_DIR = path.join(ROOT, "public", "ort", "birefnet", VERSION);
const STRICT =
  process.argv.includes("--strict") ||
  process.env.BIREFNET_RUNTIME_STRICT === "1";

function sha256(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

function verify(file, buffer) {
  if (buffer.byteLength !== file.bytes) {
    throw new Error(
      `${file.name}: unexpected size ${buffer.byteLength}, wanted ${file.bytes}`,
    );
  }
  if (sha256(buffer) !== file.sha256) {
    throw new Error(`${file.name}: SHA-256 mismatch`);
  }
}

function outputNames(file) {
  if (!file.name.endsWith(".wasm")) return [file.name];
  const count = Math.ceil(file.bytes / WASM_CHUNK_BYTES);
  return Array.from(
    { length: count },
    (_, index) => `${file.name}.part-${String(index).padStart(3, "0")}.bin`,
  );
}

function readValidOutputs(file) {
  const names = outputNames(file);
  const paths = names.map((name) => path.join(OUT_DIR, name));
  if (!paths.every((filePath) => existsSync(filePath))) return null;
  try {
    const buffer = Buffer.concat(
      paths.map((filePath) => readFileSync(filePath)),
    );
    verify(file, buffer);
    return buffer;
  } catch (error) {
    console.warn(
      `[prepare-runtime] existing ${file.name} chunks are invalid: ${error.message}`,
    );
    return null;
  }
}

function writeOutputs(file, buffer) {
  verify(file, buffer);
  mkdirSync(OUT_DIR, { recursive: true });
  const names = outputNames(file);
  const temporary = names.map((name) => path.join(OUT_DIR, `${name}.tmp`));
  const targets = names.map((name) => path.join(OUT_DIR, name));
  names.forEach((_, index) => {
    const chunk = file.name.endsWith(".wasm")
      ? buffer.subarray(
          index * WASM_CHUNK_BYTES,
          (index + 1) * WASM_CHUNK_BYTES,
        )
      : buffer;
    writeFileSync(temporary[index], chunk);
  });
  targets.forEach((target, index) => renameSync(temporary[index], target));
  for (const name of readdirSync(OUT_DIR)) {
    if (
      name.startsWith(file.name) &&
      (name.endsWith(".bin") || name.endsWith(".tmp")) &&
      !names.includes(name)
    ) {
      rmSync(path.join(OUT_DIR, name), { force: true });
    }
  }
}

function main() {
  let ready = 0;
  let copied = 0;
  const errors = [];
  for (const file of FILES) {
    if (readValidOutputs(file)) {
      ready++;
      continue;
    }
    const source = path.join(SOURCE_DIR, file.name);
    if (!existsSync(source)) {
      errors.push(`${file.name}: missing ${source}`);
      continue;
    }
    try {
      const buffer = readFileSync(source);
      verify(file, buffer);
      writeOutputs(file, buffer);
      copied++;
    } catch (error) {
      errors.push(`${file.name}: ${error.message}`);
    }
  }
  if (errors.length) {
    throw new Error(errors.join("\n  "));
  }
  const total = FILES.reduce((sum, file) => sum + file.bytes, 0);
  console.log(
    `[prepare-runtime] ready: ${FILES.length} files (${(total / 1_000_000).toFixed(1)} MB), ${ready} cached, ${copied} written${copied ? ` in ${path.relative(ROOT, OUT_DIR)}` : ""}`,
  );
}

try {
  main();
} catch (error) {
  console.warn(`[prepare-runtime] ${error.message}`);
  console.warn(
    "[prepare-runtime] self-hosted runtime assets are unavailable; the app will fall back to jsDelivr/unpkg.",
  );
  if (STRICT) process.exitCode = 1;
}
