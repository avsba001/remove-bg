import { Button } from "@/components/ui/button";
import { ProcessingDiagnostics } from "@/components/ProcessingDiagnostics";
import { BIREFNET_STAGE_LABELS } from "@/lib/birefnet.config";
import type { BiRefNetDiagnostics, BiRefNetStage } from "@/lib/birefnet.types";

interface ProcessingErrorProps {
  imageUrl: string;
  onReset: () => void;
  onRetry?: () => void;
  message?: string;
  stage?: BiRefNetStage;
  diagnostics?: BiRefNetDiagnostics;
}

export function ProcessingError({
  imageUrl,
  onReset,
  onRetry,
  message,
  stage,
  diagnostics,
}: ProcessingErrorProps) {
  const shortMessage =
    message && message.length > 240 ? `${message.slice(0, 240)}…` : message;

  return (
    <div className="rounded-xl border-2 border-red-300 bg-white p-4 shadow-md">
      <h3 className="mb-3 text-center font-semibold text-red-500">处理失败</h3>
      {stage && (
        <p className="text-center text-sm text-red-600">
          失败阶段：{BIREFNET_STAGE_LABELS[stage]}
        </p>
      )}
      {shortMessage && (
        <p className="mt-1 break-words text-center text-xs text-gray-600">
          {shortMessage}
        </p>
      )}
      <div className="mt-3 flex justify-center overflow-hidden rounded-lg bg-[#f0f0f0] p-2">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={imageUrl}
          alt="原始图片"
          className="max-h-[300px] object-contain"
        />
      </div>
      <div className="mt-4 flex flex-wrap justify-center gap-3">
        {onRetry && (
          <Button onClick={onRetry} className="px-8">
            重试
          </Button>
        )}
        <Button onClick={onReset} className="px-8">
          选择其他图片
        </Button>
      </div>
      {diagnostics && <ProcessingDiagnostics diagnostics={diagnostics} />}
    </div>
  );
}
