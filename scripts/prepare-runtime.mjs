#!/usr/bin/env node
// Copy the ORT WebGPU runtime from node_modules into same-origin static assets.
// The WASM binary is split so every output stays below Cloudflare Pages' 25 MiB limit.
// If node_modules is unavailable, existing valid chunks are reused; otherwise the
// app falls back to jsDelivr/unpkg at runtime.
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
const RUNTIME = MANIFEST.runtime;
const FILES = RUNTIME.files;
const WASM_CHUNK_BYTES = RUNTIME.wasmChunkBytes;
const SOURCE_DIR = path.join(
  ROOT,
  "node_modules",
  "onnxruntime-web-birefnet",
  "dist",
);
const OUT_DIR = path.join(ROOT, "public", RUNTIME.publicPrefix);
const BUNDLE_NAME = "ort.webgpu.bundle.min.mjs";
const STRICT =
  process.argv.includes("--strict") ||
  process.env.LOCAL_RUNTIME_STRICT === "1" ||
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
  if (!file.split) return [file.name];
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
    const chunk = file.split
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
  const bundleSource = path.join(SOURCE_DIR, BUNDLE_NAME);
  const bundleTarget = path.join(OUT_DIR, BUNDLE_NAME);
  if (existsSync(bundleSource)) {
    const bundle = readFileSync(bundleSource);
    if (
      !existsSync(bundleTarget) ||
      !readFileSync(bundleTarget).equals(bundle)
    ) {
      mkdirSync(OUT_DIR, { recursive: true });
      writeFileSync(bundleTarget, bundle);
    }
  } else if (!existsSync(bundleTarget)) {
    errors.push(`${BUNDLE_NAME}: missing ${bundleSource}`);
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
