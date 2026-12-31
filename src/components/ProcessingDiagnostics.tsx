import { LOCAL_STAGE_LABELS } from "@/lib/local-models";
import type { LocalModelDiagnostics } from "@/lib/local-model.types";
import { formatBytes, formatDuration } from "@/lib/format";

interface ProcessingDiagnosticsProps {
  diagnostics: LocalModelDiagnostics;
}

export function ProcessingDiagnostics({
  diagnostics,
}: ProcessingDiagnosticsProps) {
  const { timings, cache, bytes, inferenceInput } = diagnostics;
  const backend =
    diagnostics.backend === "webgpu"
      ? "WebGPU"
      : diagnostics.backend === "wasm"
        ? "WASM (CPU)"
        : "未创建";
  const cacheHit = (value: "hit" | "miss") =>
    value === "hit" ? "命中" : "未命中";
  const failure = diagnostics.failure;

  return (
    <details className="mt-4 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-left text-xs text-gray-600">
      <summary className="cursor-pointer select-none font-medium text-gray-700">
        诊断信息 · 实际后端 {backend}
        {diagnostics.failureStage
          ? ` · 失败于${LOCAL_STAGE_LABELS[diagnostics.failureStage]}`
          : ""}
      </summary>
      <dl className="mt-2 grid gap-x-3 gap-y-1 sm:grid-cols-[7.5rem_1fr]">
        <dt className="text-gray-500">模型</dt>
        <dd>
          {diagnostics.model.name} · {diagnostics.model.precision.toUpperCase()}{" "}
          · 修订{" "}
          <span className="font-mono">
            {diagnostics.model.revision.slice(0, 8)}
          </span>
        </dd>
        <dt className="text-gray-500">运行库</dt>
        <dd>onnxruntime-web {diagnostics.runtimeVersion}</dd>
        <dt className="text-gray-500">要求 / 实际后端</dt>
        <dd>
          {diagnostics.requestedBackend === "webgpu" ? "WebGPU" : "WASM"} /{" "}
          {backend}
        </dd>
        {diagnostics.webgpuFallback && (
          <>
            <dt className="text-gray-500">WebGPU 回退</dt>
            <dd className="break-words text-amber-700">
              {diagnostics.webgpuFallback}
            </dd>
          </>
        )}
        <dt className="text-gray-500">原图尺寸</dt>
        <dd>
          {diagnostics.input.width > 0
            ? `${diagnostics.input.width}×${diagnostics.input.height}`
            : "未读取"}
        </dd>
        <dt className="text-gray-500">推理输入</dt>
        <dd>
          {inferenceInput.width > 0
            ? `${inferenceInput.width}×${inferenceInput.height} · ${inferenceInput.profile}`
            : "未生成"}
        </dd>
        <dt className="text-gray-500">阶段耗时</dt>
        <dd>
          下载 {formatDuration(timings.downloadMs)} · 预处理{" "}
          {formatDuration(timings.prepareMs)} · 会话{" "}
          {formatDuration(timings.sessionMs)} · 推理{" "}
          {formatDuration(timings.inferenceMs)} · 编码{" "}
          {formatDuration(timings.encodeMs)} · 总计{" "}
          {formatDuration(timings.totalMs)}
        </dd>
        <dt className="text-gray-500">资源流量</dt>
        <dd>
          下载 {formatBytes(bytes.downloaded)} · 缓存读取{" "}
          {formatBytes(bytes.fromCache)} · 资源总计{" "}
          {formatBytes(bytes.expected)}
        </dd>
        <dt className="text-gray-500">缓存</dt>
        <dd>
          模型{cacheHit(cache.model)} · 运行库{cacheHit(cache.runtime)} ·{" "}
          {cache.persistent ? "可持久化" : "未持久化"}
          {cache.note ? `（${cache.note}）` : ""}
        </dd>
        <dt className="text-gray-500">复用</dt>
        <dd>
          Worker {diagnostics.workerReused ? "复用" : "新建"} · 会话{" "}
          {diagnostics.sessionReused ? "复用" : "新建"}
        </dd>
        {diagnostics.failureStage && (
          <>
            <dt className="text-gray-500">失败阶段</dt>
            <dd className="text-red-600">
              {LOCAL_STAGE_LABELS[diagnostics.failureStage]}
            </dd>
          </>
        )}
        {failure && (
          <>
            <dt className="text-gray-500">错误信息</dt>
            <dd className="break-words text-red-600">{failure}</dd>
          </>
        )}
      </dl>
    </details>
  );
}
