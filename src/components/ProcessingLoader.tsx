import { BIREFNET_STAGE_LABELS } from "@/lib/birefnet.config";
import type { BiRefNetProgress } from "@/lib/birefnet.types";
import { formatBytes } from "@/lib/format";

interface ProcessingLoaderProps {
  engine: "imgly" | "birefnet";
  progress?: BiRefNetProgress | null;
}

export function ProcessingLoader({ engine, progress }: ProcessingLoaderProps) {
  const isBiRefNet = engine === "birefnet" && progress;
  const stage = progress?.stage ?? "download";
  const label = isBiRefNet ? BIREFNET_STAGE_LABELS[stage] : "移除背景中...";
  const downloading = isBiRefNet && stage === "download";
  const received = progress?.receivedBytes ?? 0;
  const total = progress?.totalBytes ?? 0;
  const hasTotal = downloading && total > 0;
  const percent = hasTotal
    ? Math.min(100, Math.round((received / total) * 100))
    : null;

  return (
    <div className="flex aspect-video flex-col items-center justify-center rounded-xl bg-white p-6 shadow-md">
      <div className="flex h-16 w-16 items-center justify-center rounded-full bg-blue-500/20">
        <div className="h-10 w-10 animate-spin rounded-full border-4 border-blue-500 border-t-transparent" />
      </div>
      <p className="mt-4 text-lg font-medium text-gray-700" aria-live="polite">
        {label}
      </p>
      {isBiRefNet && (
        <div className="mt-2 w-full max-w-sm text-center text-xs text-gray-500">
          {progress.detail && <p>{progress.detail}</p>}
          {downloading && total > 0 && (
            <div className="mt-2">
              <div
                role="progressbar"
                aria-label="下载进度"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={percent ?? 0}
                className="h-1.5 w-full overflow-hidden rounded-full bg-gray-200"
              >
                <div
                  className="h-full rounded-full bg-blue-500 transition-[width] duration-150"
                  style={{ width: `${percent ?? 0}%` }}
                />
              </div>
              <p className="mt-1 tabular-nums text-gray-600">
                {formatBytes(received)} / {formatBytes(total)}（{percent}%）
              </p>
            </div>
          )}
          {downloading && total === 0 && received > 0 && (
            <p className="mt-1 tabular-nums text-gray-600">
              已接收 {formatBytes(received)}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
