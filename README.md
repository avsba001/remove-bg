# remove-bg

浏览器端 AI 抠图应用。图片在本地处理，不上传服务器。默认引擎保持 **IMG.LY**；可切换到 **本地 AI**，用同一张图与 IMG.LY 对比，并在 4 个本地模型之间切换。

预览（PR #1 分支，2026-12-31 已验证默认 IMG.LY + 本地 BiRefNet Lite 512）：https://feat-birefnet-lite-compare.remove-bg-5my.pages.dev ｜ 生产域名 https://rmbg.hellokaton.me 仍需合并后重新部署。

## 功能

- 默认 IMG.LY 一键抠图；未选择本地 AI 时不加载任何本地模型或运行库。
- 本地 AI 下拉选择：BiRefNet Lite 512（默认本地）、BiRefNet Lite 2K（手动高清）、IS-Net、MODNet（人像）。
- 同图双引擎对比：IMG.LY 与当前本地模型各完成后可勾选对比；下载当前引擎的结果。
- 分阶段进度（下载 → 会话 → 推理 → 编码）、下载字节、诊断面板（实际后端、回退原因、输入/推理尺寸、耗时、流量、缓存命中、Worker/会话复用、失败阶段）。
- 版本化 Cache Storage + SHA-256 校验：模型与 28.8MB ORT 运行库自托管为同源分片；源失败时回退（模型 → Hugging Face；运行库 → jsDelivr/unpkg）。
- 每个模型独立 Worker/会话；同模型换图复用，切模型或切引擎终止旧 Worker；取消、失败后释放；空闲 60 秒释放。
- 失败可重试；取消恢复已有结果或回到选图；一键清除全部本地模型与运行库缓存（保留当前显示结果）。

## 本地模型

| 模型 | 输入策略 | 权重 | 许可 | 用途 |
|---|---|---|---|---|
| BiRefNet Lite 512 | 固定 512×512，ImageNet 归一化，logits→sigmoid | 98,451,949 B | MIT | 通用、默认本地模型 |
| BiRefNet Lite 2K | 长边分桶 1024/1536，64 倍数；ImageNet，logits→sigmoid | 91,435,003 B | MIT | 手动高清输入 |
| IS-Net | 固定 1024×1024；mean/std=0.5；概率输出 min-max | 88,141,111 B | Apache-2.0 | 轻量通用 |
| MODNet | 最短边 512，32 倍数；mean/std=0.5；概率输出 | 12,984,781 B | Apache-2.0 | 人像/低资源 |

模型分片位于 `public/models/<model>-fp16/<revision>/`，每个 ≤24 MiB；权重共约 291 MB。许可与来源说明见各模型目录及 `public/licenses/`。

## 技术栈

- Next.js 15.3（App Router）、React 19、TypeScript、Tailwind CSS。
- `@imgly/background-removal` 1.6.0（IMG.LY，保留其固定的 onnxruntime-web 1.21.0-dev）。
- 本地模型使用独立别名包 `onnxruntime-web-birefnet`（ORT 1.31.1）；修复旧版 WebGPU 静默空遮罩问题。
- 独立 Web Worker；优先 WebGPU，失败后自动回退 4 线程 WASM（隔离且硬件并发 ≥4；否则单线程）。

## 快速开始

需要 Node 22.x 与 pnpm。

```bash
pnpm install
pnpm dev
```

`pnpm dev` 与 `pnpm build` 会先执行 `scripts/prepare-models.mjs` 和 `scripts/prepare-runtime.mjs`：

- 4 个模型的权重分片已提交在 `public/models/`；脚本逐模型校验大小与 SHA-256，完整即跳过。缺失时会尝试本地 `.cache/models/` 与 Hugging Face / hf-mirror（失败不阻断构建，应用运行时会回退远程）。
- ORT 运行库从 `node_modules/onnxruntime-web-birefnet/dist` 复制生成到 `public/ort/onnxruntime/1.31.1/`（mjs + 两片 wasm，已 gitignore，离线可重建）。
- 也可单独运行 `pnpm prepare:assets`。

生产：

```bash
pnpm build
pnpm start
```

## 部署注意事项（Cloudflare Pages）

- 单文件上限 25 MiB：模型按 24 MiB 分片；wasm 按 16 MiB 分片。当前 Cloudflare Pages 构建命令为 `npx @cloudflare/next-on-pages@1`；`.node-version` 固定 Node 22.24.0，`package.json` 固定 `packageManager: pnpm@9.15.9` 以读取 lockfile v9。不要把 Node 降回 20，也不要移除 packageManager。
- **不要静态 import `onnxruntime-web-birefnet`**：webpack 会把 27.4 MiB 的 asyncify wasm 发到 `_next/static/media`，超过 Pages 单文件限制。当前 Worker 以 `webpackIgnore` 动态加载 `/ort/onnxruntime/1.31.1/ort.webgpu.bundle.min.mjs`（`prepare-runtime.mjs` 复制），wasm 仍用校验后的同源分片。
- COEP/CORP：`public/_headers` 同时覆盖 `/_next/static/*` 与更具体的 `/_next/static/chunks/*`；`next.config.ts` 也为 `/_next/static/:path*` 输出相同头。仅依赖通用 `_headers` 时，线上 Worker chunk 仍缺 COEP（实测被 Chrome 拦截）。
- 部署平台若使用自定义构建命令，需保证先运行上述两个 prepare 脚本（或直接使用 `pnpm build`）。
- 静态资源总量：模型约 291 MB + 运行库约 28.8 MB。用户只下载当前所选模型；首次选择某模型时下载它和运行库，后续命中 Cache Storage。

## 行为与限制

- **2K 上限 1536**：模型研究显示长边 2048/2560 的 WebGPU 输出为近均匀低置信遮罩，故不采用；1536×896、1024×704 已验证。2K 只作为手动高清选项，不改变默认。
- **内存**：单任务私有内存峰值 Lite 512 约 4.57 GB、Lite 2K 约 4.04 GB（本机 Chrome 159 / RTX 3060 Ti 实测）；无 WebGPU 时 WASM 回退较慢（2K 1536×896 约 37 秒）。低内存或移动设备建议 IMG.LY；本期未加设备内存门槛。
- **输出差异**：WebGPU 与 WASM 均为 FP16 推理，结果非逐像素相同；MODNet 在两后端上 alpha 均值差异约 0.04（本机实测）。
- **浏览器**：本轮仅在 Chrome 159（Windows、NVIDIA Ampere，headless 与 headed）实测；其他 GPU、Safari/Firefox、移动端未验证。
- **画质评估**：当前只做了冒烟与直观检查，没有完成 30 张六类样本的系统画质评测。MODNet 面向人像，非人像请选其它模型。
- 本地图片不会上传；模型与运行库只从本站静态资源或上述回退源下载。

## 文档与证据

- P0 线上预览报告：`qa/p0/P0-preview-report.md`
- P1 实现与验收：`qa/p1-implementation-report.md`、`qa/p1-evidence/`
- P2 多模型实现与验收：`qa/p2-models-report.md`、`qa/p2-evidence/`
- 模型研究原始结论：`qa/model-research/report.md` 与 `qa/model-research/results/`
- 设计与计划：`docs/superpowers/specs/2026-12-31-small-models-design.md`、`docs/superpowers/plans/2026-12-31-small-models.md`
