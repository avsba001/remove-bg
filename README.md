# remove-bg

remove-bg 是一款 AI 赋能的浏览器端背景移除应用，基于 Next.js 构建。图片在本机处理，不上传到服务器。

## 📸 预览

![remove-bg-preview](./public/og.png?t=1)

预览地址: https://rmbg.hellokaton.me

## ✨ 核心功能

- 🚀 **一键操作**：上传图片即可自动移除背景。
- 🖼️ **效果对比**：处理前后对比，并可用同一张图比较 IMG.LY 与 BiRefNet 两个引擎。
- 💾 **轻松下载**：下载透明 PNG。
- 📊 **可观测**：分阶段进度、实际推理后端、失败阶段与诊断信息。
- ⚡ **缓存与复用**：模型/运行库断点缓存、Worker 与推理会话复用。

## 🛠️ 技术栈

- **框架**: Next.js 15.3 (App Router)
- **开发语言**: TypeScript
- **样式**: Tailwind CSS
- **核心处理**: @imgly/background-removal（IMG.LY，内嵌 onnxruntime-web 1.21.0-dev）与 ONNX Runtime Web 1.31.1 + BiRefNet Lite FP16（独立别名包 `onnxruntime-web-birefnet`）
- **推理**: 独立 Web Worker，优先 WebGPU，失败时回退 WASM；固定 512×512 输入，遮罩放大后与原始透明度相乘

## 🚀 快速开始

1. 克隆仓库：

```bash
git clone https://github.com/hellokaton/remove-bg.git
```

2. 安装依赖（要求 Node 22.x，pnpm）：

```bash
pnpm install
```

3. 启动开发服务器：

```bash
pnpm dev
```

`pnpm dev` 与 `pnpm build` 都会先执行 `scripts/prepare-model.mjs` 和 `scripts/prepare-runtime.mjs`：

- 模型分片已随仓库提供（`public/models/birefnet-lite-512-fp16/`）；脚本只做哈希校验，若缺失会尝试从 Hugging Face / hf-mirror 下载（失败不阻塞构建）。
- ORT 运行库分片由 `node_modules/onnxruntime-web-birefnet` 生成到 `public/ort/birefnet/`（已 gitignore）；脚本离线可用。也可单独运行 `pnpm prepare:assets`。

生产构建：

```bash
pnpm build
pnpm start
```

## 💡 使用指南

1. 点击或拖拽上传图片。默认使用 IMG.LY。
2. 可在选图前后切换到 **BiRefNet Lite FP16**。首次使用会下载模型与运行库（约 127 MB，之后走本机缓存）。
3. 处理中可查看阶段与下载进度；BiRefNet 处理中可取消。
4. 结果下方展开“诊断信息”可查看实际后端、回退原因、各阶段耗时、流量、缓存命中与复用情况。
5. 两个引擎各完成一次后，勾选并排对比；右侧及下载对应当前引擎。
6. “清除模型缓存”会清掉本机的 BiRefNet 模型与运行库缓存（不影响当前已显示的结果）。

## 双引擎与 BiRefNet 说明

### 1. 可观测与容错

- 进度阶段：检查缓存 → 下载（资源名/来源/已收字节，总大小未知时只显示已接收）→ 初始化会话 → 推理 → 编码 PNG → 完成。
- 诊断信息：实际后端（WebGPU/WASM）、请求后端、WebGPU 回退原因、输入尺寸、下载/预处理/会话/推理/编码/总计耗时、下载字节与缓存读取字节、模型/运行库缓存命中、持久化状态、Worker/会话复用、失败阶段与错误。
- 失败不会静默：UI 显示失败阶段、可重试、可切换引擎；重试会新建 Worker 并复用已缓存资产。
- 取消：立即终止 Worker 与会话，已写入缓存的资产仍可复用；未校验完成的资产不会进入缓存。

### 2. 缓存与 Worker 生命周期

- 模型与运行库缓存在 Cache Storage（键为统一的 `remove-bg-birefnet-assets-v1`，条目包含模型 revision/精度/输入尺寸与 ORT 版本）；每次读取都会校验大小与 SHA-256。
- 只有校验通过的完整资源才写入缓存；配额不足或缓存不可用时自动降级为直接下载，不影响本次处理。
- 同一时间最多一个任务、一个 Worker；跨图片复用 Worker 和已创建的推理会话。取消、Worker 错误或失败后终止 Worker；空闲 60 秒释放；页面隐藏/卸载时释放。
- 新任务优先复用 IMG.LY 或 BiRefNet 已有结果；换图会清空本次结果与对象 URL。

### 3. 分发、版本与部署

- **WebGPU 修复**：原 BiRefNet 使用的 ORT 1.21.0-dev 在 Chrome 159 + NVIDIA Ampere 上会静默产生空遮罩（322 条 WGSL 校验错误，alpha 均值约 6/255）。现在 BiRefNet 改用独立别名包 `onnxruntime-web-birefnet`（ORT 1.31.1）；IMG.LY 继续使用其固定的 1.21 版本，互不干扰。1.31.1 在同环境实测 0 条 WGSL 错误，输出与 WASM 基本一致（存在 FP16 边缘差异）。
- **静态资源自托管**：模型 98,451,949 字节，拆成 4 个 24 MiB 分片（Cloudflare Pages 单文件上限 25 MiB），随仓库提交；ORT 的 28.7 MB WASM 拆成 2 个 16 MiB 分片，构建时从 `node_modules` 复制。运行时优先同源静态资源，模型失败时回退 Hugging Face，运行库失败时回退 jsDelivr/unpkg。设置 `BIREFNET_MODEL_URLS` 可覆盖构建期下载源。
- **Cloudflare Pages 的 COEP 坑**：next.config 的 COOP/COEP 头不会自动作用于 Cloudflare 的静态分片，而跨源隔离页面要求 Worker 脚本响应也带 COEP，否则 Chrome 会拦截 Worker 分片（`coep-frame-resource-needs-coep-header`）。因此新增 `public/_headers`，为 `/_next/static/*` 添加 `Cross-Origin-Embedder-Policy: require-corp` 与 `Cross-Origin-Resource-Policy: same-origin`。这是 P0 在预览上 BiRefNet 失败的根因。
- **许可**：BiRefNet 权重为 MIT（模型卡与上游一致），许可见 `public/models/birefnet-lite-512-fp16/NOTICE.md`；ORT 为 MIT，见 `public/ort/birefnet/NOTICE.md`。
- **为什么自托管**：P0 实测目标网络无法访问 Hugging Face，且 hf-mirror 在浏览器中缺少 CORS 响应头；jsDelivr 运行库在本机下载 28.8 MB 耗时约 56 秒。自托管后同源首轮 127 MB 下载约 1 秒（本机 dev；生产取决于 CDN），并移除了运行时的第三方依赖。

### 4. 实测与已知限制

环境：Windows、Chrome 159.0.8154.113、NVIDIA Ampere、32 GB 内存；Next dev；样本 768×512 / 610×480。详细脚本与原始数据见 `qa/`。

| 场景 | 首次 | 换图（复用 Worker/会话） | 刷新后（缓存命中） |
|---|---|---|---|
| 自托管资源 + WebGPU | 约 10.7 s（下载 1.0 s、会话 5.6 s、推理 3.8 s） | 约 2.2 s（下载 0、会话 0、推理 2.1 s） | 约 12.7 s（下载阶段 0.25 s 校验缓存、会话 8.5 s、推理 3.7 s） |

- WebGPU 失败时回退 WASM（4 线程）可用：首次会话初始化约 19 s（若命中缓存可省下载），之后每张约 5–7 s 推理。
- **内存占用高**：单张处理实测 Chrome 进程树私有内存峰值约 **4.6 GB（WebGPU）** / **2.5 GB（WASM）**；任务完成后仍保持到 Worker 释放，空闲约 60 秒后回落到约 0.3 GB。压力轮（10 张 + 3 次取消）进程工作集峰值约 5.3 GB。低内存或移动设备强烈建议使用 IMG.LY；当前未做设备内存门槛或移动端适配。
- 512×512 输入，细节受推理分辨率限制；1024 高清、精细边缘、移动端低内存优化不在本期范围。
- 仅验证了 Chrome 159 / NVIDIA WebGPU；其他 GPU、Safari/Firefox、移动端未验证。锁定的 ORT 1.21 在 headed/headless 下均复现静默空遮罩，已通过升级 BiRefNet 的 ORT 规避，未改动 IMG.LY。
- 云端预览仍需用本分支重新部署后验证；本地已验证同源资源、缓存、失败重试、取消、EXIF 方向、透明底保留与压力流程。

## 验证与报告

- P0 公网预览实测（基线、失败根因、截图、网络记录）：[qa/p0/P0-preview-report.md](qa/p0/P0-preview-report.md)
- P1 运行库/缓存/WebGPU 与 ORT 版本研究：[qa/p1-runtime-notes.md](qa/p1-runtime-notes.md)
- P1 实现与验收记录：[qa/p1-implementation-report.md](qa/p1-implementation-report.md)

## 🤝 贡献指南

欢迎贡献！请随时提交 Pull Request。

## 📝 许可证

项目代码 [MIT](LICENSE)。模型与 ONNX Runtime 的第三方许可见上文与 `public/` 下 NOTICE。
