# 小型本地模型扩展设计（P2）

- 日期：2026-12-31
- 目标：在保留 IMG.LY 默认入口和现有 BiRefNet Lite 512 行为的前提下，再接入 3 个权重 <100 MB 的本地模型：BiRefNet Lite 2K（高清）、IS-Net（通用轻量）、MODNet（人像/低资源）。
- 范围外：BiRefNet 完整版、BiRefNet Portrait、RMBG-2.0（体积或许可见前一轮评估），30 张完整 P2 画质评测，精修，P3 其他功能。

## 产品行为

- 引擎切换仍为两个入口：IMG.LY（默认）与本地 AI。
- 选本地 AI 时显示“本地模型”下拉框，包含：
  - BiRefNet Lite 512（现有；默认本地模型；通用）
  - BiRefNet Lite 2K（手动高清；按原图长边选桶）
  - IS-Net（通用轻量）
  - MODNet（人像/低资源）
- 对比仍为“IMG.LY vs 当前本地模型”的二元对比，不做任意多模型并排。已完成的结果按模型分别保留；切回已完成的模型不重新推理。
- 只加载当前模型的权重；运行库共享。切换模型释放旧会话，同一模型换图复用 Worker 与会话。
- 首次下载提示按所选模型动态计算（模型字节 + 运行库 28.8 MB）；缓存清理一次清空所有本地模型缓存。
- 诊断新增模型显示名、原图尺寸与推理输入尺寸/策略；每条模型记录独立缓存。

## 架构

- 共享清单 src/lib/local-models.manifest.json：模型/运行库的 revision、字节、SHA-256、源仓库、文件、公共路径；构建脚本与运行时代码共用同一事实。
- src/lib/local-models.ts：模型注册表与输入/输出策略（张量名、尺寸桶、归一化、输出变换）；通用辅助函数。
- src/lib/local-model.types.ts / local-model.cache.ts / local-model.worker.ts / local-model.ts：通用诊断/进度、缓存、Worker 与管理器。
- Worker 一次只服务一个模型；管理器在模型切换时终止旧 Worker。推理输入尺寸按模型策略计算，输出经模型指定变换后缩放回原图并与原 alpha 相乘。
- 模型权重仍以 24 MiB 分片同源自托管，运行时优先同源、回退 HF；运行库同源分片、回退 jsDelivr/unpkg。每个模型一个分片目录，每个模型使用自己的缓存键。
- 缓存名改为 remove-bg-local-assets-v1；清理/失效同时处理旧的 remove-bg-birefnet-\* 缓存。

## 待模型实测锁定（model-lab task-3）

- 3 个模型的源 commit、字节、SHA-256、许可与归属。
- 精确输入/输出张量名、归一化、输出是 logits 还是概率、IS-Net 是否需 min-max、MODNet 尺寸/填充要求。
- ORT 1.31.1 WebGPU/WASM 支持、DeformConv 行为、耗时与 2K 安全长边上限。
