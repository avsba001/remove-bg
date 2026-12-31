import * as ort from "onnxruntime-web/webgpu";

const size = 512;
const pixels = size * size;
const model =
  "https://huggingface.co/shozebDev/birefnet-lite-512-onnx/resolve/a1ef059c89d8982b4b5f801915024d8e2d55ea87/onnx/model_fp16.onnx";
ort.env.wasm.wasmPaths =
  "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.21.0-dev.20250206-d981b153d3/dist/";
ort.env.wasm.numThreads = self.crossOriginIsolated
  ? Math.min(navigator.hardwareConcurrency || 2, 4)
  : 1;

async function predict(input: ort.Tensor) {
  const response = await fetch(model);
  if (!response.ok) throw new Error("模型下载失败");
  const bytes = await response.arrayBuffer();
  const feeds = { input_image: input };
  if ("gpu" in navigator) {
    let gpu: ort.InferenceSession | undefined;
    try {
      gpu = await ort.InferenceSession.create(bytes, {
        executionProviders: ["webgpu"],
      });
      return await gpu.run(feeds);
    } catch (error) {
      console.warn("WebGPU 不可用，切换至 WASM", error);
      await gpu?.release();
    }
  }
  const cpu = await ort.InferenceSession.create(bytes, {
    graphOptimizationLevel: "disabled",
    executionProviders: ["wasm"],
  });
  return cpu.run(feeds);
}

function context(width: number, height: number) {
  const ctx = new OffscreenCanvas(width, height).getContext("2d");
  if (!ctx) throw new Error("无法创建画布");
  return ctx;
}

async function remove(file: File) {
  const image = await createImageBitmap(file);
  const { width, height } = image;
  const mask = context(size, size);
  mask.drawImage(image, 0, 0, size, size);
  const frame = mask.getImageData(0, 0, size, size);
  const input = new Float32Array(3 * pixels);
  const mean = [0.485, 0.456, 0.406];
  const std = [0.229, 0.224, 0.225];
  for (let c = 0; c < 3; c++) {
    for (let i = 0; i < pixels; i++) {
      input[c * pixels + i] = (frame.data[4 * i + c] / 255 - mean[c]) / std[c];
    }
  }
  const { output_image: logits } = await predict(
    new ort.Tensor("float32", input, [1, 3, size, size]),
  );
  const values = logits.data;
  if (!(values instanceof Float32Array) || values.length !== pixels) {
    throw new Error("遮罩格式错误");
  }
  for (let i = 0; i < pixels; i++) {
    frame.data[4 * i + 3] = 255 / (1 + Math.exp(-values[i]));
  }
  mask.putImageData(frame, 0, 0);
  const result = context(width, height);
  result.drawImage(image, 0, 0);
  image.close();
  result.globalCompositeOperation = "destination-in";
  result.drawImage(mask.canvas, 0, 0, width, height);
  return result.canvas.convertToBlob({ type: "image/png" });
}

self.onmessage = async ({ data }: MessageEvent<File>) => {
  try {
    self.postMessage(await remove(data));
  } catch (error) {
    console.error(error);
    self.postMessage(null);
  }
};
