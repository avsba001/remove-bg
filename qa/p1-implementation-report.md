# remove-bg P1 实现与验收记录

> **后续状态**：P2 已把单 BiRefNet 重构为本地 AI 的 4 模型（`src/lib/birefnet.*` 已由 `local-model*` 替代）；当前实现、构建与验收以 `qa/p2-models-report.md` 为准。本文件保留 P1 当时的记录与数据。

- 日期：2026-12-31
- 分支：feat/p0-p1-observability-cache（基线 751f1bc，PR #1 feat/birefnet-lite-compare 的 head）
- 预览（仍是修复前构建）：https://ade8b7d0.remove-bg-5my.pages.dev
- 范围：P0 线上验证 + P1（阶段进度/诊断、版本化缓存、Worker/会话复用）；保留 IMG.LY 为默认入口；**未做 P2/P3**（1024 高清、边缘精细化、移动端低内存优化）。
- 状态：本地实现、生产构建和自动化验证完成；**尚未部署到 Cloudflare 预览，不能把本地结果当作公网已通过**。

## 0. 结论摘要

1. **P0 预览上 IMG.LY 通过，BiRefNet 被阻断。** P0 独立实测：IMG.LY 冷启动到出结果 65,706 ms，下载 PNG 3,252,744 B，与页面 blob 哈希一致；BiRefNet 8/8 次尝试在约 0.2–0.3 s 失败，根因是预览 /_next/static/chunks/*.js 缺少 COEP，worker 脚本被 Chrome 以 coep-frame-resource-needs-coep-header 拦截（详见 qa/p0/P0-preview-report.md）。
2. **第二层 P0 风险已确认并修复：模型源。** 本机网络 huggingface.co 超时；浏览器 fetch hf-mirror.com 因 CORS 失败；直接换镜像不可行。已改为同源自托管模型（MIT，98.45 MB，4 个 24 MiB 分片）并保留 HF 作为最后回退。
3. **第三条隐藏阻断：ORT 1.21 的 WebGPU 静默输出空遮罩。** 原固定版本 1.21.0-dev.20250206-d981b153d3 在本机 Chrome 159 + NVIDIA Ampere 上无异常抛出，但控制台 322 条 WGSL 校验错误，alpha 均值仅约 6/255；WASM 对照为 190/255。现 BiRefNet 使用独立别名包 onnxruntime-web-birefnet（ORT 1.31.1）；IMG.LY 仍用原 1.21 版本。1.31.1 实测 0 条 WGSL 校验错误，结果与 WASM 接近但不逐像素相同（FP16 边缘差异）。
4. **P1 已落地并验证：** 分阶段进度与下载字节、实际后端/回退/失败阶段诊断、带大小与 SHA-256 校验的版本化 Cache Storage、Worker 与推理会话跨图复用、取消/失败后释放、60 s 空闲释放、失败重试、清除模型缓存；WebGPU 失败自动回退 4 线程 WASM。
5. **验证通过：** next build 退出码 0；生产构建上 IMG.LY 默认链路、BiRefNet 自托管、刷新缓存、失败重试、取消恢复（重新选图与恢复已有 IMG.LY 结果）、EXIF 方向、透明底保留、10 张 + 3 次取消压力轮均通过。数据与日志见 qa/p1-evidence/。
6. **最大剩余风险是内存和线上复测：** 单张 768×512 任务私有内存峰值约 **4.57 GB（WebGPU）** / **2.48 GB（WASM）**；Worker 释放后回落。低内存/移动设备使用 BiRefNet 有 OOM 风险，UI 已提示“低内存或移动设备建议使用 IMG.LY”，但本期无设备内存门槛或移动端适配。Cloudflare _headers 是否按预期生效、真实 CDN 下载耗时，也要在重新部署后用 P0 脚本复测。

## 1. 改动概览

| 类别 | 文件 | 说明 |
|---|---|---|
| Worker | src/lib/birefnet.worker.ts | 分阶段进度、字节/耗时/缓存诊断、来源回退链、分片下载与校验、失败阶段、会话管理、WebGPU→WASM 回退、分块计时、4 线程 WASM |
| 客户端管理 | src/lib/birefnet.ts | 单任务串行；跨图复用 Worker；取消/错误/失败终止 Worker；空闲 60 s 释放；错误携带 stage/diagnostics |
| 配置/类型/缓存 | src/lib/birefnet.config.ts、birefnet.types.ts、birefnet.cache.ts、format.ts | ORT 版本与运行库哈希、模型分片、同源/回退 URL、缓存键与校验、诊断类型、格式化 |
| UI | src/app/page.tsx、ProcessingLoader.tsx、ProcessingError.tsx、ProcessingDiagnostics.tsx、ImageCompareResult.tsx | 阶段/字节进度、诊断折叠面板、失败阶段/重试、清除模型缓存、内存提示、换图/取消/复用逻辑 |
| 资源准备 | scripts/prepare-model.mjs、scripts/prepare-runtime.mjs、public/models/、public/ort/、package.json | 模型校验/下载与分片；ORT 从 node_modules 复制并分片；dev/build 自动准备 |
| 部署 | public/_headers | 为 /_next/static/* 补 COEP/CORP，修复 Cloudflare 静态 worker 被拦截 |
| 依赖 | package.json、pnpm-lock.yaml、src/types/onnxruntime-web-birefnet.d.ts、tsconfig.json | 新增别名包 ORT 1.31.1；类型兼容声明；tsconfig 排除 qa/ 研究物料 |
| 文档/证据 | README.md、qa/p1-evidence/、qa/tests/ | 使用/部署说明、验收日志与数据、复现脚本 |

未改动：默认引擎选择（仍 IMG.LY）、1024/高清路径、IMG.LY 调用与依赖版本、@imgly/background-removal 的 ORT 1.21。

## 2. 关键设计

### 2.1 阶段进度与诊断

- 资源阶段：检查本地缓存 → 按资产显示 BiRefNet 模型 / 运行库文件 · 来源 与累计已收字节；网络总大小未知时显示 totalBytes=0，UI 只显示已接收字节。
- 阶段：download → session（准备输入图片 / 初始化会话 / WASM 切换）→ inference → encode → 完成。取消/失败后不残留 loading。
- 诊断（结果与失败卡片均可展开）：模型 revision/精度/输入尺寸、运行库版本、请求/实际后端、WebGPU 回退原因、输入尺寸、download/prepare/session/inference/encode/total 耗时、下载/缓存读取/总资源字节、模型/运行库缓存命中、持久化状态与备注、Worker/会话是否复用、失败阶段与错误。
- 失败时：BiRefNetError 携带 stage 与完整 diagnostics；错误信息包含已尝试来源（例如“站点静态资源: Failed to fetch；Hugging Face: Failed to fetch”）。下载失败也会记录已下载字节与下载耗时（在 loadAssets 的 finally 中结算）。
- 时序：推理耗时覆盖 WebGPU 首次尝试与 WASM 重试两次；inferenceMs 不再只对 WebGPU 记账（修复了 WASM 路径 inference=0 的 bug）。

### 2.2 版本化缓存与完整性

- Cache Storage：remove-bg-birefnet-assets-v1；键路径包含模型 revision/精度/512 与 runtime 版本（例如 model/a1ef059c.../fp16/512、runtime/1.31.1/ort-wasm-simd-threaded.asyncify.wasm）。
- 读取缓存后重新校验字节数与 SHA-256；不完整/损坏的条目不会通过校验，会重新下载；最终写入的只有通过完整校验的资产。
- 缓存写入失败（例如 QuotaExceededError）会吞掉写失败、标记 persistent=false 并在诊断 note 提示，本次仍用内存数据完成；不会将部分条目写入缓存。
- 模型与运行库都以“完整文件”为缓存单位；本次下载的模型 4 个分片、运行库 3 个分片在内存中拼接并通过完整哈希后才 cache.put。
- 缓存清理：清除模型缓存 删除所有 remove-bg-birefnet-* 缓存并释放 Worker；下次使用需重新下载。
- 说明：配额不足的完整端到端注入未在最终应用里单独做（见 §4.9）；原型层面已由 P1 研究验证 QuotaExceededError 与无半截条目（qa/p1-runtime-notes.md），最终代码路径做了 catch 与降级。

### 2.3 Worker / 会话复用与取消

- 同一时刻只允许一个 BiRefNet 任务；每个 Worker 同时只跑一个任务。
- 成功：保留 Worker 与 ORT 会话和内存资产，下一张图复用（诊断显示 Worker 复用 · 会话 复用）。单选完成且空闲 60 s 后释放。
- 取消：立即 terminate() Worker（并拒绝本任务的 Promise 为 AbortError）；页面恢复已有 IMG.LY 结果（若有）或回到选图；不会把取消当作失败 toast。
- 失败：Worker 已终止，下一次重试新建 Worker；已校验通过的缓存资产（如运行库）立即复用。
- 页面 pagehide/卸载：先 abort 当前任务再 dispose Worker；换图/清除缓存也会释放。
- 不使用协作式取消：ORT 的 run() 不可中断，因此取消以终止 Worker 为硬保证。

### 2.4 静态资源自托管与部署

- **许可**：HF 模型卡 license: mit，上游 BiRefNet（ZhengPeng7）MIT；ORT npm 包 license: MIT。NOTICE 分别放在 public/models/birefnet-lite-512-fp16/NOTICE.md 和 public/ort/birefnet/NOTICE.md。
- **限制与费用评估**：模型 98,451,949 B 超过 Cloudflare Pages 25 MiB 单文件上限，故拆 4 个 24 MiB（25,165,824 B）分片；ORT WASM 28,747,738 B 拆 2 个 16 MiB 分片；mjs 53,457 B 单文件。Cloudflare Pages 免费层不按带宽计费，文件数与总大小均在限制内；代价是仓库增加约 98 MB 和一个更大的部署包。
- **模型分片**：public/models/birefnet-lite-512-fp16/a1ef059c89d8/model_fp16.part-000..003.bin，随仓库提供；scripts/prepare-model.mjs 在 dev/build 时校验（已有效则不联网），缺失时按 BIREFNET_MODEL_URLS → 本地 .cache/model_fp16.onnx → HF → hf-mirror 的顺序补齐，失败不阻塞构建（运行时会回退 HF）。
- **运行库分片**：不提交到 git；scripts/prepare-runtime.mjs 从 node_modules/onnxruntime-web-birefnet/dist 复制/分片到 public/ort/birefnet/1.31.1/（gitignore）。因此在任何执行 pnpm build 的环境会离线生成；如果托管平台绕过 npm build 脚本直接 next build，运行库会回退 jsDelivr/unpkg（仍可用但首载慢），模型仍由已提交分片提供。
- **运行时来源顺序**：运行库：站点静态资源 → jsDelivr → unpkg；模型：站点静态资源（4 分片）→ Hugging Face。模型分片请求失败时依次尝试下一来源。
- **COEP 修复**：public/_headers 为 /_next/static/* 设置 COEP/CORP；P0 报告建议与 HTML 对齐的 COEP+COOP，当前仅加了 worker 实际需要的 COEP 与 CORP（详见 §4.8）。
- **依赖别名**：onnxruntime-web-birefnet 指向 npm:onnxruntime-web@1.31.1；避免把 IMG.LY 的固定 peer onnxruntime-web@1.21.0-dev... 一并升级。类型声明在 src/types/onnxruntime-web-birefnet.d.ts。

## 3. 验证环境与命令

- 应用/构建：Node 22.24.0，pnpm 9.15.9，Next.js 15.3.8。
- 浏览器：Chrome 159.0.8154.113，Windows，NVIDIA Ampere，16 逻辑核 / 32 GB；Playwright 通过 CDP 连接独立 headless 实例（9334 正常 WebGPU；9337 启动参数 --disable-gpu --disable-features=WebGPU 模拟回退）。P0 使用独立 headed 9333。
- 应用地址：http://127.0.0.1:3100。生产验证先 pnpm build，再 next start -p 3100。
- 复现命令见 §8；证据清单见 §7。

## 4. 验收结果

### 4.1 生产构建与默认 IMG.LY

- pnpm build：prepare-model（4 parts ready）、prepare-runtime（2 files ready）、Next build 编译成功、7/7 静态页面、BUILD_EXIT=0；构建 ID 7IRSPmOCCwgMJCBq93SUH。证据 qa/p1-evidence/build.log。
- 生产构建上的默认链路（qa/p1-evidence/p1-imgly-smoke.log）：

| 项目 | 结果 |
|---|---|
| 首屏默认引擎 | IMG.LY 的 aria-pressed=true；BiRefNet 为 false |
| IMG.LY 处理 | 成功，54,181 ms；0 条 page error / console error |
| 只跑 IMG.LY 时 BiRefNet 资源 | 0 个模型/运行库/ORT 请求；Cache Storage 为空 |
| IMG.LY 下载 | PNG 768×512 RGBA，167,453 B，alpha 均值 27.73（保留透明背景） |
| 切到 BiRefNet（复用同图） | 成功，15,090 ms；7 个自托管资源请求（4 模型 + 3 运行库）；诊断“实际后端 WebGPU” |
| 双引擎结果 | 两个结果都在，勾选“并排滑动对比两个引擎”可见 |

### 4.2 BiRefNet 自托管、缓存与复用（生产构建）

qa/p1-evidence/p1-prod-smoke.log，768×512 样本；p1-smoke-selfhost.log 为开发版对应结果，数值接近。

| 阶段 | 首次 | 换图（复用 Worker/会话） | 刷新页面后 |
|---|---|---|---|
| 总耗时 | 10.81 s | 2.34 s | 12.78 s |
| download | 1.23 s（127.3 MB 全部来自站点同源静态资源） | 0 ms | 0.25 s（读缓存 + SHA-256 校验） |
| session | 5.74 s | 0 ms | 8.57 s |
| inference | 3.79 s | 2.13 s | 3.67 s |
| encode | 16 ms | 15 ms | 17 ms |
| 缓存 | 模型/运行库 miss | 模型/运行库 hit | 模型/运行库 hit |
| 复用 | 新建/新建 | Worker 复用/会话 复用 | Worker 新建/会话 新建 |

- 外部资产请求：首次/换图/刷新均为 0（没有 HF、jsDelivr、unpkg 请求）；资源字节 127.3 MB = 28.8 MB 运行库 + 98.5 MB 模型。
- 缓存内容校验：3 个条目分别 53,457 B、28,747,738 B、98,451,949 B；清除后 caches.keys() 为空。
- 自托管之前用真实 jsDelivr 测过：下载阶段达 55.83 s（总 69.42 s）；这是把运行库也自托管的直接依据。证据 p1-smoke-realnet.log。
- 注意：session 初始化在有 GPU 与并发负载时波动 5–9 s；GPU 已接受请求，差异不是后端回退。

### 4.3 失败、重试与取消（p1-flows-final.log / p1-flows-result.json）

- **下载失败**：拦截模型第一个分片（后续来源也被拦截）→ 失败 UI 出现“失败阶段：下载模型与运行库”，诊断记录 download 252 ms / 下载 28.8 MB / 运行库未命中 / 未持久化，错误信息列出两个来源；UI 有“重试”和“选择其他图片”。
- **重试**：点击重试后新建 Worker；运行库命中缓存，模型重新下载 98.5 MB；总耗时 10.63 s，成功出图。
- **推理中取消**：进入“推理”阶段后点击“取消处理”→ 立即回到上传页，无残留 loading/失败 toast/旧结果；随后重新选图成功（新建 Worker/会话，12.69 s）。
- **下载中取消**：先清缓存，再延迟模型分片请求；出现 BiRefNet 模型 · 站点静态资源 进度后取消 → 回到上传页，缓存里只有已完整的运行库 2 条、无 model 条目（未校验完成的分片不会缓存）；重新选图成功（14.48 s，运行库命中、模型重新下载）。
- **取消后恢复已有 IMG.LY 结果**（p1-imgly-cancel.log）：先完成 IMG.LY（59.54 s），切到 BiRefNet 并在推理阶段取消 → 页面立即回到 IMG.LY 结果（imglyPressed=true、下载按钮可见、无错误 heading、无 BiRefNet 诊断、无 loading）；导出的 PNG 248,479 B 可正常保存。
- 失败 toast 会停留数秒，自动化断言用 heading/按钮而非全页文本，避免把 toast 误判成新的失败（P0 报告也记录过同类误判）。

### 4.4 EXIF 方向与透明底（p1-formats.log、qa/tests/check-formats.py）

- **EXIF**：原始 JPEG 640×420，EXIF Orientation=6；诊断输入尺寸和最终输出 PNG 均为 **420×640**，方向被正确应用。
- **透明 PNG**：输入 640×480 RGBA；输出：
  - 源 alpha=0 的 187,466 个像素，输出 alpha 全为 0（已有透明区没有变成实色）；
  - 全图像素满足 outputAlpha <= sourceAlpha；
  - 源不透明主体（输出 alpha≥250，88,979 像素）RGB 与输入逐像素一致；
  - 1,955 个半透明边缘像素 RGB 平均差 0.155、最大 20，属于 canvas 预乘 alpha/非预乘回写的舍入；
  - 输入的 alpha=128 人工色带被模型整体判为背景（输出 alpha=0），这是分割结果，不是透明度合成错误。

### 4.5 压力轮：10 张 + 3 次取消（p1-stress.log / p1-stress-result.json）

- 10 张不同宽度（600–690）的图全部成功；每张诊断输入尺寸、下载 PNG 与预期宽度一致（防串图）。
- 取消 3 次（在索引 2、5、8 的两次尝试之间）：每次取消后回到上传页，未出现错误/旧结果；重试后成功。
- 复用模式符合预期：索引 0 新建；1 复用；2（取消后重试）新建；3、4 复用；5 新建；6、7 复用；8 新建；9 复用。Worker 新建时创建新会话，复用时沿用会话。
- Worker 目标：一轮成功后 4 个 = 1 个应用 Worker + 3 个 ORT em-pthread 子 Worker；空闲 65 s 后 **0 个**。
- pageerror/console error 为 0（不包含 ORT 内部 constant-folding warning；该 warning 走 console.error，但并非异常）。
- 进程树 Working Set 峰值 **5,256 MB**（10 张 + 3 次取消），空闲后约 309 MB（4 个 Chrome 进程）。

### 4.6 WebGPU 对比 WASM（p1-wasm-final.log、qa/tests/compare-final.py）

- **WASM 回退验证**（Chrome 9337，启动时禁用 WebGPU）：诊断“要求后端 WebGPU / 实际 WASM (CPU)”，回退原因 Failed to get GPU adapter；总 25.27 s（download 0.94 s、session 15.49 s、inference 8.78 s、encode 17 ms），成功出图 83,604 B。4 线程 WASM 生效（crossOriginIsolated=true），inference 计时已修复。
- **空遮罩修复**：原 ORT 1.21 输出 alpha 均值约 6/255；1.31.1 在样本上 WebGPU alpha 均值 31.29、WASM 33.20，输出尺寸一致，无空图。
- **WebGPU vs WASM 差异**（同一输入 sample-a，768×512）：
  - alpha 均值绝对差 2.07/255；中位数 0；P95=7；最大 152；
  - alpha>10 差异像素 16,295 / 393,216（4.1%）；
  - 阈值 128 的掩码 IoU = 0.941（WebGPU 50,560 像素 vs WASM 53,553）；
  - 不透明区域 RGB 平均差 0.43/255。
  - 结论：不再出现静默空遮罩，但 FP16 WebGPU 与 WASM 在软边缘存在可见差异。P1 研究在另一张图上记录 logits 最大差 0.821、均值差 0.041、alpha 均值 190.2441 vs 190.2401；两处测量都表明“接近但不相同”。

### 4.7 内存实测（headless Chrome 159，进程树采样）

| 场景 | 基线私有内存 | 峰值私有内存 | 峰值时点 | 稳定期 | 空闲释放后 |
|---|---|---|---|---|---|
| 单张，WebGPU，4 线程（最终配置） | 385 MB | **4,569 MB** | 16.4 s | ~4,160–4,401 MB | 采样在 78 s 记录到 705 MB；1 线程对照在 90 s 为 317 MB |
| 单张，WebGPU，1 线程（对照） | 317 MB | **4,592 MB** | 16.5 s | ~4,183 MB | 317 MB @ 90 s |
| 单张，WASM，4 线程（无 GPU） | 71 MB | **2,476 MB** | 28.6 s | ~2,443 MB | 71 MB @ 100 s |
| 10 张 + 3 取消，WebGPU，4 线程（Working Set） | 318 MB | **5,256 MB** | 55.3 s | ~3.58 GB（任务完成后、Worker 仍活） | 309 MB @ 150 s |

- 测量方法：按 chrome-profile-headless 找到 Chrome 主进程并递归子进程，0.5 s 采样（压力轮为 1 s），私有内存用 Get-Process.PrivateMemorySize64 求和；Working Set 用 Win32_Process.WorkingSetSize 求和，可能因共享页重复计数。包含 Chrome 自身、GPU 进程与测试页开销。
- 轨迹：任务在 13.0 s 出结果，内存不随任务结束立即下降；Worker 空闲 60 s 被释放后，在约 73–80 s 明显回落。压力轮的 4 个 Worker 目标（1 应用 + 3 em-pthread）在 65 s 等待后归零。
- 仅测了 headless；headed 实例因桌面用户输入/窗口关闭未能完成稳定内存采样。样本只有 768×512，未测更大输出或移动端。
- 结论：BiRefNet 的 WebGPU/WASM 内存均远高于 IMG.LY；这是本期最大的产品风险。UI 已明确提示低内存/移动设备建议 IMG.LY，但没有自动阻止或内存门槛，**不应在未验证的低内存设备上启用**。

### 4.8 COEP 本地复现与修复验证

- 自建静态服务器：HTML 带 COOP+COEP；同源 worker 响应分别测试无头、仅 CORP (same-origin)、仅 COEP、COEP+CORP：
  - plain / 仅 CORP：worker 失败；
  - 仅 COEP / COEP+CORP：worker 成功（页面 crossOriginIsolated=true）。
  - 即：在该 Chrome 159 上，跨源隔离页面的同源 dedicated worker 也需要响应自身带 COEP；CORP 不能替代。
- P0 报告记录预览的静态 chunk 无 COEP/COOP/CORP；public/_headers 为 /_next/static/* 设置 COEP 与 CORP。**仍未在重新部署后的 Cloudflare 预览验证该头部是否按预期传播**。

### 4.9 未验证 / 仅原型验证

- Cloudflare 预览上的新构建：_headers 生效、真实边缘 CDN 下载速度、真实 Cloudflare 构建是否执行 pnpm build 的 prepare 步骤、P0 全套复测。**这是合并前必须完成的检查。**
- 配额不足降级：最终应用未注入 QuotaExceededError 做 E2E；代码 catch 与降级路径已实现，P1 研究在原型验证过 QuotaExceededError(code 22) 与无半截缓存条目。
- 浏览器真实网络回退：HF 主源在本机不可达、hf-mirror 浏览器 CORS 失败；同源主路径已验证，HF 回退只通过“拦截后继续”的本地路由验证。
- 其他浏览器/GPU、iOS/Safari、移动端、低内存设备、摄像头/HEIC 等输入。

## 5. 与规划门槛的对照

| 阶段 | 门槛/建议 | 本地状态 |
|---|---|---|
| P0 | 预览上 IMG.LY 稳定，BiRefNet 可加载/下载/回退；失败可恢复 | IMG.LY 基线通过；BiRefNet 阻断根因已定位并在分支修复；**需重新部署复测** |
| P1 | 阶段进度、诊断、浏览器缓存、Worker 复用、取消不破坏页、失败可恢复 | 已实现并通过本地生产构建测试；配额 E2E 缺 |
| P1 | 首次/二次/刷新/失败/取消/弱网/10 图 3 取消；记录耗时与内存 | 已完成（见 §4）；内存偏高已记录 |
| P2 | 1024 高清、边缘精细、移动端适配、分辨率策略 | 未做（符合本期范围） |
| 合并建议 | 规划：若新引擎存在阻断或对比错误，不应合并 | P0/P1 本地通过，但线上复测未完成；建议先部署本分支预览并复测后再合并；若复测发现 _headers 无效，需改用平台响应头配置或移除 COEP/COOP（后者会让 WASM 退回单线程） |

## 6. 风险、限制与后续建议

1. **先部署再复测：** 部署本分支后，按 qa/p0/P0-preview-report.md 的 P0 门槛重新跑：预览 chunk 响应头含 COEP、BiRefNet worker 实际加载、模型分片 4 个请求、缓存/刷新、切回 IMG.LY、取消/重试、仅 IMG.LY 时 0 BiRefNet 请求。当前报告中的预览构建仍是旧版。
2. **内存：** 4.57 GB（WebGPU）/2.48 GB（WASM）单任务私有峰值。建议在 P2 之前加入设备内存/移动端门槛（如低内存或移动端默认禁用 WebGPU/BiRefNet 并明确提示），或研究降低写时内存（当前证据不足以推荐）。
3. **_headers 依赖：** Cloudflare Pages 的 _headers 必须位于部署静态根；若托管平台/构建方式不复制或忽略它，worker 仍会被 COEP 拦截。另一条路径是移除 COEP/COOP（会改为单线程 WASM，峰值低约 0.4 GB，但 WASM 推理更慢）。
4. **运行库生成依赖构建脚本：** 若平台绕过 pnpm build（不执行 prepare-runtime），运行库会回退到 jsDelivr/unpkg（本机实测首载多等约 55 s）；模型分片已提交，不受影响。README 已说明。
5. **仓库体积：** 模型分片约 98 MB。如果项目不接受二进制进仓库，可把 public/models/** 改为构建期生成（prepare-model 已支持）；代价是构建环境必须能访问下载源，属于部署策略选择。
6. **WebGPU/WASM 数值差异：** 无 WGSL 错误且不再空遮罩，但 FP16 GPU 与 WASM 在边缘不同（IoU 0.941；p95 alpha 差 7/255）。如果产品要求“两个后端逐像素一致”，需要进一步量化或固定后端；目前默认先尝试 WebGPU，失败才 WASM。
7. **版本选择：** 保持 ORT 1.31.1（最新、headed/headless 都验证、WebGPU 输出更接近 WASM）。P1 研究受控测试显示 1.30.0 的 WASM 初始化更快（约 11–16 s vs 1.31.1 的 12–24 s），但在我们的无 GPU 实测中 1.31.1 4 线程会话为 15.5 s，仍可用。若未来优先无 GPU 首会话延迟，可切 1.30.0；完整文件名/字节/哈希在 qa/p1-runtime-notes.md §2.6，不建议同时打包两版。
8. **P2 不包含：** 1024 候选模型、高清/精细边缘、移动端低内存优化、增加设备门槛；本期只保证 512 路径的稳定性与可观测性。

## 7. 证据索引（qa/p1-evidence/）

| 文件 | 内容 |
|---|---|
| build.log | 生产构建，末尾 BUILD_EXIT=0 |
| p1-prod-smoke.log | 生产构建 BiRefNet 首次/换图/刷新缓存/清缓存 |
| p1-smoke-selfhost.log | 开发版自托管首载/复用/缓存 |
| p1-smoke-realnet.log | 运行库仍走 jsDelivr 时的实测（下载 55.83 s，自托管依据） |
| p1-imgly-smoke.log、p1-imgly-switch-result.json、p1-imgly.png、p1-imgly-switch-final.png | IMG.LY 默认链路 + 切到 BiRefNet 双引擎 |
| p1-imgly-cancel.log、p1-imgly-cancel-result.json、p1-imgly-cancel-restored.png、p1-imgly-cancel-final.png | BiRefNet 取消后恢复已有 IMG.LY 结果 |
| p1-flows-final.log、p1-flows-result.json、p1-flows-failure.png | 下载失败/重试/推理取消/下载取消与恢复 |
| p1-formats.log、p1-formats-result.json、p1-formats-transparent.png | EXIF 与透明 PNG |
| p1-stress.log、p1-stress-result.json、p1-stress-final.png、mem-9334.csv | 10 张 + 3 取消、Worker 复用/释放、Working Set 时间序列 |
| p1-wasm-final.log | 禁用 WebGPU 后的 WASM 回退与计时 |
| mem-detail-9334-webgpu.csv、mem-detail-9334-t1.csv、mem-detail-9337.csv、p1-mem-single*.log | 单任务内存轨迹（最终 4 线程 WebGPU、1 线程对照、WASM） |
| p1-prod-final.png | 生产构建最终 UI 截图 |

脚本在 qa/tests/；P1 研究原始 JSON 与说明在 qa/prototype/、qa/p1-runtime-notes.md；P0 报告、截图和原始请求在 qa/p0/。

## 8. 本地复现步骤

~~~powershell
cd D:/Users/cc/Downloads/github/remove-bg
pnpm install
pnpm prepare:assets
pnpm build
pnpm start -p 3100
# 另一终端：准备一个允许 WebGPU 的 Chrome CDP（本报告用 9334）
$env:CDP='http://127.0.0.1:9334'
node qa/tests/p1-prod-smoke.mjs
node qa/tests/p1-flows.mjs
node qa/tests/p1-formats.mjs
node qa/tests/p1-stress.mjs
node qa/tests/p1-imgly-smoke.mjs
~~~

- 压力/流程脚本会在 qa/results/ 写日志和截图（已 gitignore），并可能等待空闲 Worker 释放 65 s。
- 测试脚本使用固定 Chrome 9334/9337 与生产端口 3100；复现前请确认端口与配置。
- P1 研究原型服务（4173–4175）已关闭；其方法、原始结果与 1.30 vs 1.31 对比见 qa/p1-runtime-notes.md。
