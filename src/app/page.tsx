"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import HomepageImage1 from "@/components/images/homepage-image-1";
import HomepageImage2 from "@/components/images/homepage-image-2";
import { ImageUploader } from "@/components/ImageUploader";
import { ProcessingLoader } from "@/components/ProcessingLoader";
import { ImageCompareResult } from "@/components/ImageCompareResult";
import { ProcessingError } from "@/components/ProcessingError";
import { processImageBackground } from "@/lib/backgroundRemoval";
import {
  LocalModelError,
  disposeLocalModel,
  runLocalModel,
} from "@/lib/local-model";
import { clearLocalModelCache } from "@/lib/local-model.cache";
import {
  DEFAULT_LOCAL_MODEL_ID,
  getModelFirstDownloadBytes,
  isLocalModelId,
  LOCAL_MODELS,
  LOCAL_MODEL_LIST,
} from "@/lib/local-models";
import type {
  LocalModelDiagnostics,
  LocalModelId,
  LocalModelProgress,
  LocalModelRunFailure,
} from "@/lib/local-model.types";

type Engine = "imgly" | "local";
type ResultKey = "imgly" | LocalModelId;

const ENGINE_LABELS: Record<Engine, string> = {
  imgly: "IMG.LY",
  local: "本地 AI",
};

function resultKeyFor(engine: Engine, modelId: LocalModelId): ResultKey {
  return engine === "imgly" ? "imgly" : modelId;
}

function labelFor(key: ResultKey): string {
  return key === "imgly" ? "IMG.LY" : LOCAL_MODELS[key].name;
}

export default function Home() {
  const [engine, setEngine] = useState<Engine>("imgly");
  const [modelId, setModelId] = useState<LocalModelId>(DEFAULT_LOCAL_MODEL_ID);
  const [selectedImage, setSelectedImage] = useState<File | null>(null);
  const [originalUrl, setOriginalUrl] = useState("");
  const [results, setResults] = useState<Partial<Record<ResultKey, string>>>(
    {},
  );
  const [isLoading, setIsLoading] = useState(false);
  const [compare, setCompare] = useState(false);
  const [progress, setProgress] = useState<LocalModelProgress | null>(null);
  const [diagnostics, setDiagnostics] = useState<
    Partial<Record<LocalModelId, LocalModelDiagnostics>>
  >({});
  const [failures, setFailures] = useState<
    Partial<Record<ResultKey, LocalModelRunFailure>>
  >({});
  const [clearingCache, setClearingCache] = useState(false);
  const active = useRef<AbortController | null>(null);
  const urls = useRef(new Set<string>());

  const currentModel = LOCAL_MODELS[modelId];
  const currentKey = resultKeyFor(engine, modelId);
  const processedImage = results[currentKey];
  const failure = failures[currentKey];
  const currentDiagnostics =
    engine === "local" ? diagnostics[modelId] : undefined;
  const otherKey: ResultKey = engine === "imgly" ? modelId : "imgly";
  const canCompare = Boolean(results.imgly && results[modelId]);
  const compareActive = compare && canCompare;
  const firstDownloadMb = Math.round(
    getModelFirstDownloadBytes(modelId) / 1_000_000,
  );

  const clear = () => {
    active.current?.abort();
    urls.current.forEach((url) => URL.revokeObjectURL(url));
    urls.current.clear();
  };
  useEffect(() => clear, []);
  useEffect(() => {
    const onPageHide = () => {
      active.current?.abort();
      disposeLocalModel();
    };
    window.addEventListener("pagehide", onPageHide);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      disposeLocalModel();
    };
  }, []);

  const processFile = async (file: File, targetKey: ResultKey) => {
    const task = new AbortController();
    active.current = task;
    setIsLoading(true);
    setProgress(
      targetKey === "imgly"
        ? null
        : { stage: "download", receivedBytes: 0, detail: "准备资源" },
    );
    setFailures((prev) => {
      if (!(targetKey in prev)) return prev;
      const next = { ...prev };
      delete next[targetKey];
      return next;
    });
    try {
      let url: string;
      if (targetKey === "imgly") {
        url = await processImageBackground(file);
      } else {
        const result = await runLocalModel(file, targetKey, {
          signal: task.signal,
          onProgress: (next) => {
            if (!task.signal.aborted) setProgress(next);
          },
        });
        url = result.url;
        setDiagnostics((prev) => ({
          ...prev,
          [targetKey]: result.diagnostics,
        }));
      }
      if (task.signal.aborted) return URL.revokeObjectURL(url);
      urls.current.add(url);
      setResults((prev) => ({ ...prev, [targetKey]: url }));
    } catch (error) {
      if (!task.signal.aborted) {
        console.error(error);
        let failure: LocalModelRunFailure = {
          message: error instanceof Error ? error.message : "未知错误",
        };
        if (error instanceof LocalModelError) {
          failure = {
            stage: error.stage,
            message: error.message,
            diagnostics: error.diagnostics,
          };
          if (error.diagnostics && targetKey !== "imgly") {
            const diagnosticsForModel = error.diagnostics;
            setDiagnostics((prev) => ({
              ...prev,
              [targetKey]: diagnosticsForModel,
            }));
          }
        }
        setFailures((prev) => ({ ...prev, [targetKey]: failure }));
        toast.error(labelFor(targetKey) + " 处理失败，请重试或切换引擎");
      }
    } finally {
      if (active.current === task) active.current = null;
      if (!task.signal.aborted) {
        setIsLoading(false);
        setProgress(null);
      }
    }
  };

  const handleFileChange = (file: File | null) => {
    clear();
    setCompare(false);
    setResults({});
    setDiagnostics({});
    setFailures({});
    setProgress(null);
    setSelectedImage(file);
    const url = file ? URL.createObjectURL(file) : "";
    if (url) urls.current.add(url);
    setOriginalUrl(url);
    setIsLoading(false);
    if (file) void processFile(file, currentKey);
  };

  const resetSelection = () => handleFileChange(null);

  const handleCancel = () => {
    active.current?.abort();
    active.current = null;
    setIsLoading(false);
    setProgress(null);
    if (results.imgly) {
      setEngine("imgly");
      return;
    }
    const previousResult = (Object.keys(results) as ResultKey[]).find(
      (key) => key !== currentKey && results[key],
    );
    if (previousResult && previousResult !== "imgly") {
      setModelId(previousResult);
      return;
    }
    resetSelection();
  };

  const handleRetry = () => {
    if (selectedImage) void processFile(selectedImage, currentKey);
  };

  const handleEngineChange = (next: Engine) => {
    setEngine(next);
    const key = resultKeyFor(next, modelId);
    if (selectedImage && !results[key] && !failures[key]) {
      void processFile(selectedImage, key);
    }
  };

  const handleModelChange = (nextModelId: LocalModelId) => {
    // Release the old model's worker and session before another model can run.
    disposeLocalModel();
    setModelId(nextModelId);
    setCompare(false);
    if (
      selectedImage &&
      engine === "local" &&
      !results[nextModelId] &&
      !failures[nextModelId]
    ) {
      void processFile(selectedImage, nextModelId);
    }
  };

  const handleClearCache = async () => {
    setClearingCache(true);
    try {
      disposeLocalModel();
      await clearLocalModelCache();
      toast.success("模型缓存已清除");
    } catch (error) {
      console.error(error);
      toast.error("清除模型缓存失败");
    } finally {
      setClearingCache(false);
    }
  };

  return (
    <div className="mx-auto max-w-3xl px-4">
      <div className="mx-auto mt-6 max-w-lg md:mt-10">
        <h1 className="text-center font-dingtalk text-4xl font-bold md:text-5xl">
          智能移除图片背景
          <br /> 一键完成
        </h1>
        <p className="mx-auto mt-6 max-w-md text-balance text-center leading-snug md:text-lg md:leading-snug">
          上传一张<strong>图片</strong>，即可移除背景并下载。
        </p>

        <div className="relative mx-auto mt-20 max-w-md px-4 md:mt-16">
          <div className="pointer-events-none absolute left-[-40px] top-[-185px] flex w-[200px] items-center md:-left-[calc(min(30vw,350px))] md:-top-20 md:w-[390px]">
            <HomepageImage1 />
          </div>
          <div className="pointer-events-none absolute right-[20px] top-[-110px] flex w-[70px] justify-center md:-right-[calc(min(30vw,350px))] md:-top-5 md:w-[390px]">
            <HomepageImage2 />
          </div>

          <div className="relative mb-4 rounded-xl bg-white p-3 shadow-sm">
            <div className="flex gap-2" role="group" aria-label="抠图引擎">
              {(["imgly", "local"] as const).map((id) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={engine === id}
                  disabled={isLoading}
                  className="flex-1 rounded-lg bg-gray-100 py-2 text-sm font-medium disabled:opacity-70 aria-pressed:bg-blue-600 aria-pressed:text-white"
                  onClick={() => handleEngineChange(id)}
                >
                  {ENGINE_LABELS[id]}
                </button>
              ))}
            </div>
            {engine === "local" && (
              <div className="mt-3 flex items-center justify-center gap-2">
                <label htmlFor="local-model" className="text-xs text-gray-500">
                  本地模型
                </label>
                <select
                  id="local-model"
                  aria-label="本地模型"
                  value={modelId}
                  disabled={isLoading}
                  className="rounded-md border border-gray-200 bg-white px-2 py-1 text-sm font-medium text-gray-700 disabled:opacity-60"
                  onChange={(event) => {
                    if (isLocalModelId(event.target.value)) {
                      handleModelChange(event.target.value);
                    }
                  }}
                >
                  {LOCAL_MODEL_LIST.map((model) => (
                    <option key={model.id} value={model.id}>
                      {model.name} · {model.tag}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <p className="mt-2 text-center text-xs text-gray-600">
              {engine === "local"
                ? currentModel.description +
                  " · 首次约下载 " +
                  firstDownloadMb +
                  " MB（含运行库），优先使用 WebGPU"
                : "切换引擎可用同一张图片对比效果"}
            </p>
            {engine === "local" && (
              <p className="mt-1 text-center text-xs text-gray-500">
                模型与运行库会缓存到本机 ·{" "}
                <button
                  type="button"
                  disabled={isLoading || clearingCache}
                  onClick={() => void handleClearCache()}
                  className="underline underline-offset-2 hover:text-gray-800 disabled:opacity-50"
                >
                  {clearingCache ? "清除中…" : "清除本地模型缓存"}
                </button>
              </p>
            )}
            {engine === "local" && (
              <p className="mt-1 text-center text-xs text-amber-600">
                处理时内存占用较高，低内存或移动设备建议使用 IMG.LY
              </p>
            )}
            {canCompare && (
              <label className="mt-3 block text-center text-sm">
                <input
                  type="checkbox"
                  checked={compareActive}
                  onChange={(e) => setCompare(e.target.checked)}
                />{" "}
                并排滑动对比两个引擎
              </label>
            )}
            {processedImage && (
              <p className="mt-2 text-center text-sm">
                左侧 {compareActive ? labelFor(otherKey) : "原图"} · 右侧及下载{" "}
                {labelFor(currentKey)}
              </p>
            )}
            {isLoading && engine === "local" && (
              <button
                className="mt-2 w-full text-sm text-blue-600"
                onClick={handleCancel}
              >
                取消处理
              </button>
            )}
          </div>

          {!originalUrl && !isLoading ? (
            <ImageUploader onImageSelected={handleFileChange} />
          ) : (
            <>
              {/* 加载中 */}
              {isLoading && (
                <ProcessingLoader
                  local={engine === "local"}
                  progress={progress}
                />
              )}

              {/* 处理结果 */}
              {!isLoading && processedImage && originalUrl && (
                <ImageCompareResult
                  originalImage={
                    (compareActive && results[otherKey]) || originalUrl
                  }
                  processedImage={processedImage}
                  fileName={currentKey + "-" + selectedImage?.name}
                  onReset={resetSelection}
                  diagnostics={currentDiagnostics}
                />
              )}

              {/* 处理失败 */}
              {!isLoading && !processedImage && originalUrl && failure && (
                <ProcessingError
                  imageUrl={originalUrl}
                  onReset={resetSelection}
                  onRetry={handleRetry}
                  message={failure.message}
                  stage={failure.stage}
                  diagnostics={failure.diagnostics}
                />
              )}
            </>
          )}
        </div>
      </div>

      <section className="mx-auto mt-20 max-w-2xl text-gray-900/75 md:my-24">
        <h2 className="text-center text-xl font-bold text-gray-900">
          三步拿到透明底图片
        </h2>
        <ol className="mt-8 grid gap-6 text-sm leading-relaxed md:grid-cols-3">
          <li>
            <h3 className="mb-1 font-bold text-gray-900">1. 选一张图片</h3>
            点击按钮选择，或者直接把图片拖进来。主体清晰、和背景有明显区分的照片效果最好。
          </li>
          <li>
            <h3 className="mb-1 font-bold text-gray-900">2. 等 AI 处理</h3>
            第一次使用要先下载识别模型，会慢一些，之后就快了。处理时请不要关闭页面。
          </li>
          <li>
            <h3 className="mb-1 font-bold text-gray-900">3. 对比并下载</h3>
            拖动滑块对比处理前后的效果，满意就下载，用在头像、商品图或海报里。
          </li>
        </ol>
        <p className="mt-8 text-center text-sm">
          抠图全程在你的浏览器里完成，图片不会上传到服务器，也不用注册账号。
        </p>
      </section>
    </div>
  );
}
