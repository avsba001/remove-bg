// Each request owns its worker so a cancelled download or GPU session can be released.
export function runBiRefNet(file: File, signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./birefnet.worker.ts", import.meta.url));
    const cleanup = () => {
      signal.removeEventListener("abort", cancel);
      worker.terminate();
    };
    const cancel = () => {
      cleanup();
      reject(new DOMException("已取消", "AbortError"));
    };
    signal.addEventListener("abort", cancel, { once: true });
    worker.onerror = (event) => {
      cleanup();
      reject(new Error(event.message));
    };
    worker.onmessage = ({ data }: MessageEvent<Blob | null>) => {
      cleanup();
      if (data) resolve(URL.createObjectURL(data));
      else reject(new Error("BiRefNet 处理失败"));
    };
    worker.postMessage(file);
  });
}
