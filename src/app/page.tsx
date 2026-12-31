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

import { runBiRefNet } from "@/lib/birefnet";

const labels = { imgly: "IMG.LY", birefnet: "BiRefNet Lite FP16" };
type Engine = keyof typeof labels;

export default function Home() {
  const [engine, setEngine] = useState<Engine>("imgly");
  const [selectedImage, setSelectedImage] = useState<File | null>(null);
  const [originalUrl, setOriginalUrl] = useState("");
  const [results, setResults] = useState<Partial<Record<Engine, string>>>({});
  const [isLoading, setIsLoading] = useState(false);
  const [compare, setCompare] = useState(false);
  const active = useRef<AbortController | null>(null);
  const urls = useRef(new Set<string>());
  const processedImage = results[engine];
  const other = engine === "imgly" ? "birefnet" : "imgly";

  const clear = () => {
    active.current?.abort();
    urls.current.forEach((url) => URL.revokeObjectURL(url));
    urls.current.clear();
  };
  useEffect(() => clear, []);

  const processFile = async (file: File, target: Engine) => {
    const task = new AbortController();
    active.current = task;
    setIsLoading(true);
    try {
      const url =
        target === "imgly"
          ? await processImageBackground(file)
          : await runBiRefNet(file, task.signal);
      if (task.signal.aborted) return URL.revokeObjectURL(url);
      urls.current.add(url);
      setResults((prev) => ({ ...prev, [target]: url }));
    } catch (error) {
      if (!task.signal.aborted) {
        console.error(error);
        toast.error(labels[target] + " 处理失败，请重试或切换引擎");
      }
    } finally {
      if (!task.signal.aborted) setIsLoading(false);
    }
  };

  const handleFileChange = (file: File | null) => {
    clear();
    setCompare(false);
    setResults({});
    setSelectedImage(file);
    const url = file ? URL.createObjectURL(file) : "";
    if (url) urls.current.add(url);
    setOriginalUrl(url);
    setIsLoading(false);
    if (file) void processFile(file, engine);
  };

  const resetSelection = () => handleFileChange(null);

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
              {(["imgly", "birefnet"] as const).map((id) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={engine === id}
                  disabled={isLoading}
                  className="flex-1 rounded-lg bg-gray-100 py-2 text-sm font-medium disabled:opacity-70 aria-pressed:bg-blue-600 aria-pressed:text-white"
                  onClick={() => {
                    setEngine(id);
                    if (selectedImage && !results[id])
                      void processFile(selectedImage, id);
                  }}
                >
                  {labels[id]}
                </button>
              ))}
            </div>
            <p className="mt-2 text-center text-xs text-gray-600">
              {engine === "birefnet"
                ? "首次下载约 98 MB，优先使用 WebGPU"
                : "切换引擎可用同一张图片对比效果"}
            </p>
            {results.imgly && results.birefnet && (
              <label className="mt-3 block text-center text-sm">
                <input
                  type="checkbox"
                  checked={compare}
                  onChange={(e) => setCompare(e.target.checked)}
                />{" "}
                并排滑动对比两个引擎
              </label>
            )}
            {processedImage && (
              <p className="mt-2 text-center text-sm">
                左侧 {compare ? labels[other] : "原图"} · 右侧及下载{" "}
                {labels[engine]}
              </p>
            )}
            {isLoading && engine === "birefnet" && (
              <button
                className="mt-2 w-full text-sm text-blue-600"
                onClick={() => {
                  active.current?.abort();
                  setIsLoading(false);
                  if (results.imgly) setEngine("imgly");
                  else resetSelection();
                }}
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
              {isLoading && <ProcessingLoader />}

              {/* 处理结果 */}
              {!isLoading && processedImage && originalUrl && (
                <ImageCompareResult
                  originalImage={(compare && results[other]) || originalUrl}
                  processedImage={processedImage}
                  fileName={engine + "-" + selectedImage?.name}
                  onReset={resetSelection}
                />
              )}

              {/* 处理失败 */}
              {!isLoading && !processedImage && originalUrl && (
                <ProcessingError
                  imageUrl={originalUrl}
                  onReset={resetSelection}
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
