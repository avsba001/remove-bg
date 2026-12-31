# remove-bg P2：新增 3 个 100MB 以下本地模型 —— 实现与验收记录

- 日期：2026-12-31
- 分支：`feat/p2-small-models`（自 P1 提交 `c07b59f` 起）
- 状态：**已推送至 GitHub PR #1（功能代码提交 `b478b9e`）；Cloudflare Pages 部署成功，分支预览 https://feat-birefnet-lite-compare.remove-bg-5my.pages.dev 已更新。** 线上已验证默认 IMG.LY 与本地 BiRefNet Lite 512；其余模型生产（本机）验证见 §0/§3。2K 额外线上重测受本机到 Cloudflare 的 QUIC 网络错误影响未完成（见 §5）。生产域名仍为旧 P0 构建，需合并后更新。
- 范围：新增 BiRefNet Lite 2K、IS-Net、MODNet 三个 <100MB 本地模型；保留 IMG.LY 默认入口、同图双引擎对比、P1 的全部可观测性/缓存/复用/取消/重试行为。
- 未做：RMBG-2.0、BiRefNet 完整版/Portrait 等大模型；默认引擎改动；P2 的 30 张系统画质评测；移动端低内存适配。

## 0. 结论

1. **4 个本地模型全部接入并验证可用**（BiRefNet Lite 512 保留为默认本地模型；新增 Lite 2K 手动高清、IS-Net 通用轻量、MODNet 人像）。
2. **最终生产构建 exit 0**；生产态四模型实测：Lite 512 12.24s、Lite 2K 21.31s、IS-Net 3.65s、MODNet 2.08s（冷缓存首模型含运行库；后续模型运行库命中，实测 28.8MB 运行库仅下载一次）。
3. **关键缺陷已修复**：应用 Worker 把输入张量形状写成了 `[1,3,width,height]`（应为 `[1,3,height,width]`）。512（方形）与 IS-Net（1024 方形）不受影响；2K 与 MODNet 在非方形输入上被转置，2K 表现为“灰雾遮罩/全透明”。修复后 2K 真实照片输出 alpha 均值 0.3056，与模型研究 harness 一致；MODNet 亦恢复正确。
4. **2K 安全上限 1536**：模型研究阶段实测长边 2048/2560 的 WebGPU 输出为近均匀低置信遮罩，1024/1536 正常；2K 分桶策略最终为长边 1024 或 1536，短边按 64 倍数对齐。
5. **自托管完成**：4 个模型权重共约 291.0 MB，按 ≤24 MiB 分片提交；ORT 运行库 28.8 MB 从 node_modules 生成（gitignore，不提交）。运行时不请求 Hugging Face/jsDelivr（实测默认和本地处理均无外部资产请求），缺失时才回退。
6. **模型切换/取消/失败/缓存行为通过**：切模型终止旧 Worker 与 ORT 线程（异步释放，约 2–4 秒内从 CDP 目标消失）；切回已完成模型直接显示结果不重跑；取消后恢复上一模型结果；清缓存清空 4 模型与运行库且保留当前显示；下载失败显示阶段/来源并可重试，重试时运行库命中缓存。
7. **WASM 回退通过**：WebGPU 禁用环境（Chrome 9337）下 MODNet、2K 均走 WASM 并出正常遮罩；2K 在 1536×896 上 WASM alpha 均值 77.66/255，对照 WebGPU 77.93/255。
8. **内存风险**：2K 单任务私有内存峰值约 4.04 GB（Chrome 进程树），与 P1 的 512 约 4.57 GB 同量级；无 WebGPU 时 2K WASM 总耗时约 37 秒。低内存/移动端仍需谨慎，UI 已提示优先 IMG.LY，但未加设备内存门槛。

## 1. 模型与许可

| 本地模型 | 输入策略 | 权重字节 | 来源（revision） | 许可 |
|---|---|---:|---|---|
| BiRefNet Lite 512（默认） | 512×512，ImageNet 归一化，logits→sigmoid | 98,451,949 | `shozebDev/birefnet-lite-512-onnx` (`a1ef059c89d8…`) | MIT |
| BiRefNet Lite 2K（手动高清） | 长边 1024/1536（64 的倍数），ImageNet，logits→sigmoid | 91,435,003 | `anudit/BiRefNet_lite-2K-ONNX` (`fddd2c2081fc…`) | MIT |
| IS-Net | 1024×1024，mean/std=0.5，概率输出后 min-max | 88,141,111 | `Ko033/isnet-general-use-onnx` (`5349b617911f…`) | Apache-2.0 |
| MODNet | 最短边 512、32 的倍数，mean/std=0.5，概率输出 | 12,984,781 | `Xenova/modnet` (`fa2fa546052f…`) | Apache-2.0 |

- 权重合计约 291.0 MB；每片 ≤24 MiB，满足 Cloudflare Pages 25 MiB 单文件限制。
- 说明文件：`public/models/*/NOTICE.md`；完整许可文本：`public/licenses/MIT.txt`、`public/licenses/Apache-2.0.txt`；ORT 说明：`public/ort/onnxruntime/NOTICE.md`。
- 未纳入：RMBG-2.0（gated + 非标准许可）、BiRefNet 完整版/Portrait（ONNX fp16 约 490MB，超 100MB 约束）。

## 2. 实现概览

| 模块 | 文件 | 说明 |
|---|---|---|
| 清单/注册表 | `src/lib/local-models.manifest.json`、`src/lib/local-models.ts` | 模型元数据、revision/哈希、输入尺寸策略（固定/分桶/最短边）、归一化与输出语义、缓存路径、资源 URL |
| 类型/缓存 | `src/lib/local-model.types.ts`、`src/lib/local-model.cache.ts` | 通用模型类型；`remove-bg-local-assets-v1` 缓存；`model/<id>/<revision>/<precision>/<profile>` 与 `runtime/<version>/<file>` 键；逐文件 SHA-256 |
| 通用 Worker | `src/lib/local-model.worker.ts` | 一个 Worker 只加载一个模型；分阶段进度、来源回退、分片下载与组装、会话管理、WebGPU→WASM、计时、诊断、失败阶段 |
| 会话管理 | `src/lib/local-model.ts` | 单任务串行；跨图复用同一模型的 Worker/会话；切模型/取消/失败终止；空闲 60s 释放；带 stage/diagnostics 的错误 |
| UI | `src/app/page.tsx`、`ProcessingLoader/Error/Diagnostics` 等 | 引擎 IMG.LY/本地 AI、4 模型下拉、动态首载提示、按模型保存结果/诊断/失败、切换/取消/重试、清全部缓存、内存提示 |
| 资源准备 | `scripts/prepare-models.mjs`、`scripts/prepare-runtime.mjs`、`package.json` | 读取 manifest；模型校验/下载/分片；ORT 复制并生成 2 个 wasm 分片；dev/build 自动执行 |
| 兼容修复 | `src/lib/local-model.worker.ts` | 输入张量改为 NCHW `[1,3,target.height,target.width]`；保留 Blob 运行库；WASM/WebGPU 均使用 `graphOptimizationLevel:"all"`；高质量重采样 |

### 2.1 关键修复：NCHW 张量形状

- 错误写法：`[1, 3, target.width, target.height]`；正确写法：`[1, 3, target.height, target.width]`。
- 现象：2K 在 1536×896 输入时 WebGPU 输出转为近均匀低置信遮罩（alpha 均值约 0.54、min≈98/255），WASM 输出近全透明；与模型研究 harness 同模型/同输入/同 ORT 的结果不一致，输入校验和一致。
- 定位过程：先排除 ORT 版本、缓存、HTTP/blob 运行库、module/classic Worker、WebGPU 关闭/开启、生产/开发构建；最后打印 feed tensor 维度发现宽高顺序颠倒。该错误对方形输入（512、IS-Net）不可见，导致问题只在 2K/MODNet 暴露。
- 修复后：2K 1536×896 真实照片（general 3200×1800）WebGPU alpha 均值 77.93/255（0.3056），与 harness 的 0.3056 一致；Lite 512 输出由默认重采样改为高质量重采样后 alpha 均值由 31.3→37.3/255（仅采样质量变化，非形状错误）。

### 2.2 2K 分桶

- 实测安全：长边 1024、1536 正常（lab harness 与 app 都验证）；2048、2560 在 WebGPU 下输出近均匀灰雾，不可用。
- 规则：长边取 1024（原图长边 ≤1024）或 1536；短边按 `round(short * targetLong / long / 64) * 64` 并设下限/上限；输入均为 64 的倍数。
- 应用实测：768×512 → 1024×704；3200×1800 → 1536×896。

### 2.3 缓存与 Worker

- Cache Storage 名：`remove-bg-local-assets-v1`；模型键含 model id、revision、precision、profile；运行库键含版本与文件名。缓存中保存完整模型/运行库（模型由分片在内存重组并校验后写入）。
- 同一时间只有一个模型 Worker；切换模型调用 `disposeLocalModel()`，旧 Worker 及其 ORT 线程在 2–4 秒内退出（CDP 目标实测）；相同模型换图复用 Worker/会话；空闲 60 秒释放。
- 清除缓存清空所有模型与运行库条目，不删除当前显示结果。

## 3. 验证结果

环境：Windows、Chrome 159.0.8154.113、NVIDIA Ampere (RTX 3060 Ti)、无头 9339（WebGPU）与 9337（`--disable-gpu --disable-features=WebGPU`）；Next 15.3.8。最终代码生产构建后，生产服务跑四模型；其余交互测试在开发服务器完成（测试记录见证据）。

### 3.1 生产构建与四模型（`qa/p2-evidence/p2-prod-models.log`）

`next build` 退出码 0（先执行 prepare-models / prepare-runtime，均 exit 0）。

| 模型 | 样本/推理输入 | 下载 | 会话 | 推理 | 编码 | 总计 | 结果 |
|---|---|---:|---:|---:|---:|---:|---|
| Lite 512 | og 768×512 / 512×512 | 1.20 s（127.3 MB） | 6.24 s | 4.68 s | 19 ms | 12.24 s | 101,670 B |
| Lite 2K | general 3200×1800 / 1536×896 | 1.16 s（91.4 MB + 28.8 MB cache） | 11.95 s | 7.44 s | 324 ms | 21.31 s | 3,178,855 B |
| IS-Net | general 3200×2400 / 1024×1024 | 1.06 s（88.1 MB） | 1.23 s | 0.52 s | 426 ms | 3.65 s | 3,462,973 B |
| MODNet | portrait 1600×1067 / 768×512 | 0.23 s（13.0 MB） | 0.74 s | 0.75 s | 111 ms | 2.08 s | 1,246,172 B |

模型 2–4 均显示“运行库命中，缓存读取 28.8 MB”；缓存中同时存在 4 个模型键 + 2 个运行库键。

### 3.2 默认入口与仅本地 AI

- 初始：IMG.LY `aria-pressed=true`，本地 AI `false`，无模型下拉、无 `/models`/`/ort`/jsDelivr/HF 请求。
- 选中本地 AI 但未选图：仍为 0 个本地资产请求、0 个 Worker。直到选图才开始下载当前模型的资源。

### 3.3 切换、保留、取消与清理（`p2-switch.log`、`p2-workers.log`）

- 同一张 768×512 图片：Lite 512 成功后切到 2K，约 0.4s 内显示取消按钮；点击取消后模型选择恢复为 512、512 结果仍在、无错误/无 loading（取消时当前模型是 2K，已有结果是 512）。
- 再跑 2K（同图）得 1024×704；切回 512 立即显示旧结果且无 loading（不重跑）；再切到 IS-Net、MODNet 分别得到 1024×1024、768×512 的结果。
- 清除缓存后 `caches.keys()` 为空，当前 MODNet 结果仍显示；之后 CDP 中应用 Worker 与 ORT pthread Worker 均为 0。
- Worker 生命周期：切到另一模型并等待新结果后，旧 ORT 线程与旧 Worker 在约 2–4 秒内消失；空闲等待 68 秒后目标数为 0（`p2-workers.log`）。
- 外部资产请求：整个切换测试 17 个 `/ort` 与 `/models` 请求，无外站请求；`errors=0`（忽略 ORT 的 constant-folding/CleanUnused 警告）。

### 3.4 失败与重试（`p2-failure3.log`）

- 首次处理 IS-Net 时拦截其首片并让 HF 回退失败：0.32 s 失败，显示失败阶段“下载模型与运行库”，诊断为 `未创建` 后端、已下载 28.8MB、错误信息含 `站点静态资源: Failed to fetch；Hugging Face: Failed to fetch`；运行库已成功缓存。
- 点击重试：2.55 s 成功；运行库命中（缓存读取 28.8 MB），模型下载 88.1 MB；下载结果 267,936 B。重试后错误卡按钮消失（`errorButton 0`）；短暂 toast 文本可能仍在页面文本中，不代表错误状态。

### 3.5 WASM 回退（`p2-wasm-app.log`、`p2-wasm-2k-general.log`）

- 9337（WebGPU 禁用）：MODNet 1.84 s 成功，实际后端 WASM，回退原因 GPU adapter 获取失败。
- 2K 1024×704（sample-a）：WASM 成功；2K 1536×896 真实照片：37 秒内成功，alpha 均值 77.66/255（0.3046）vs WebGPU 77.93/255（0.3056）。
- 在 sample-a（社交卡片图，非 2K 适用场景）上 WASM 2K 输出为空遮罩，而同一图片 WebGPU 输出亦为低置信灰雾；不将该图作为 2K 质量样本，2K 验收以真实照片为准。

### 3.6 内存（`mem-detail-9339.csv`、`p2-mem-2k.log`）

- 方法：采样 9339 Chrome 进程树（含 GPU/renderer/utility/worker）Working Set 与 Private Memory，500ms 间隔；模型为 Lite 2K、3200×1800 输入、WebGPU。
- 2K：初始私有约 330 MB；峰值私有 **4,041.3 MB**（约 22.9 秒，共 75 个采样），峰值 Working Set **2,804.1 MB**；8 个 Chrome 进程。结果后 8 秒仍约 3,799 MB；页面关闭后回到 327 MB。
- 对照 P1 Lite 512：P1 记录私有峰值 4,569.1 MB / Working Set 3,897.3 MB（不同时间、不同会话测量；`qa/p1-evidence/mem-detail-9334.csv`）。2K 未高于该量级，但两者都达 GB 级。

### 3.7 输出统计

| 输出 | 尺寸 | alpha 均值 | min / max | alpha>0.5 占比 |
|---|---|---:|---|---:|
| Lite 512（sample） | 768×512 | 37.3/255 | 0/254 | 0.151 |
| Lite 2K（general） | 3200×1800 | 77.9/255 | 0/255 | 0.306 |
| IS-Net（general） | 3200×2400 | 58.2/255 | 0/255 | 0.229 |
| MODNet（portrait） | 1600×1067 | 54.7/255 | 0/255 | 0.215 |

### 3.8 模型研究结论（`qa/model-research/report.md`）

- 各模型输入/输出张量名、归一化、后处理语义、许可与 revision 已从来源复核；详见报告。
- 2K 2048/2560 WebGPU 输出异常、1024/1536 正常；WASM 1024×768 正常。
- IS-Net 输出为概率（非 logits），需 min-max；MODNet 输出为概率，且输入需为 32 的倍数（760×512 失败，768×512 成功）。

### 3.9 Cloudflare Pages 首轮构建失败（已定位并修复）

- PR 推送 `e350766` 后，Cloudflare Pages（构建命令 `npx @cloudflare/next-on-pages@1` → `vercel build` → `pnpm run build`）在最后校验静态资产时失败：
  - `ERROR: Pages only supports files up to 25 MiB in size`
  - `_next/static/media/ort-wasm-simd-threaded.asyncify.358b03c0.wasm is 27.4 MiB in size`
- 根因：Worker 静态 `import * as ort from "onnxruntime-web-birefnet/webgpu"` 使 webpack 把 ORT 自带的 27.4 MiB asyncify wasm 作为 Next 静态资源输出，即使运行时实际使用的是 `public/ort` 下已拆分并校验的同源运行库。
- 修复：Worker 改为 `import(/* webpackIgnore: true */ "/ort/onnxruntime/1.31.1/ort.webgpu.bundle.min.mjs")` 动态加载 ORT；`scripts/prepare-runtime.mjs` 增加复制该 122 KB bundle；wasm 仍从缓存校验后的 16 MiB + 11.4 MiB 分片加载。
- 验证：重建后 `.next/static/media` 中不再有 `ort-wasm-simd-threaded.asyncify*.wasm`（仅剩 IMG.LY 使用的约 22 MiB jsep wasm，低于限制）；生产构建四模型（WebGPU）全部通过：Lite 512 12.7s、Lite 2K 21.6s、IS-Net 3.7s、MODNet 2.6s。完整 Cloudflare 构建日志摘录见 `qa/p2-evidence/cloudflare-build-failure.md`。

### 3.10 线上验证中的额外修复（Worker COEP / 运行时对齐）

- 部署 `dacc93b` 后 512 资源已同源可用，但线上 Worker chunk 缺少 COEP，浏览器报 `net::ERR_BLOCKED_BY_RESPONSE`；部署的 `_headers` 已含规则且 Cloudflare 显示 “Parsed 2 valid header rules”。
- 修复提交 `1f02e90`：`public/_headers` 增加更具体的 `/_next/static/chunks/*` COEP/CORP 规则，`next.config.ts` 增加 `/_next/static/:path*` headers。重新部署后静态 chunk 实测带 `Cross-Origin-Embedder-Policy: require-corp`、`Cross-Origin-Resource-Policy: same-origin`。
- 运行时对齐：Cloudflare 默认 pnpm 8.7.1 忽略 v9 lockfile；固定 `packageManager: pnpm@9.15.9` 又在 Node 20.12.1 下触发 Corepack `URL.parse is not a function`。提交 `b478b9e` 将 `.node-version` 升至 22.24.0（与 engines 一致），随后部署成功。
- 线上验证（部署 `9585fbc3…`，提交 `b478b9e`）：默认 IMG.LY 54.6 s（输出 768×512，alpha 均值 27.734）；本地 512 97.9 s（alpha 均值 37.287），无页面/Worker/资源加载错误，模型与运行库均走同源。2K 线上另测遇 `net::ERR_QUIC_PROTOCOL_ERROR`，回退 HF 也被中止，未完成，详见 `qa/p2-evidence/cloudflare-deploy-verification.md`。

## 4. 证据路径

- `qa/p2-evidence/`：生产四模型日志、切换/失败/WASM/Worker 日志、内存 CSV、2K 修复前后与最终输出 PNG、失败截图、生产截图。
- `qa/model-research/`：研究脚本、原始 JSON（根目录）与所选图片；`results/*/` 下的大体积原始输出目录已 gitignore。
- `qa/tests/`：P2 浏览器/内存/统计脚本；`qa/p2-evidence/p2-prod-models.log` 是最终生产验证记录。
- P1 记录：`qa/p1-implementation-report.md`、`qa/p1-evidence/`（P1 的 512 基准、内存、取消/失败与压力测试）。

## 5. 未验证与限制

1. **部署/线上覆盖**：PR #1 分支预览已更新并通过默认 IMG.LY + 本地 512 线上验证；完整四模型生产（本机）验证见 §0/§3.10。生产域名 `https://rmbg.hellokaton.me` 与旧地址 `https://ade8b7d0.remove-bg-5my.pages.dev` 仍是旧 P0 构建，需要合并/重新部署生产才会更新。2K 额外线上重测因本机到 Cloudflare 的 `ERR_QUIC_PROTOCOL_ERROR` 未完成，需要在稳定网络下复测。
2. **画质评估不足**：P2 的 30 张六类样本画质/边界评测没有完成；目前为冒烟 + 少量真实图片目检 + alpha 统计。2K、IS-Net、MODNet 各自的适用场景需要系统对比后再决定入口文案或推荐策略。
3. **2K 上限 1536**：2048/2560 的 WebGPU 结果不可用；原图很大时仍会在 1536 长边推理后放大。
4. **内存与移动端**：GB 级内存，未做低内存设备检测/禁用、未做移动端验证；MODNet 是唯一轻量模型，但当前应用仍加载 ORT 运行库与 4 线程 WASM，非移动端低内存方案。
5. **后端差异**：WebGPU 与 WASM 输出非逐像素一致（MODNet 实测 alpha 均值 54.7 vs 65.3/255）；所有模型只在本机 Chrome 159 / NVIDIA Ampere 与 9337 禁用 GPU 环境验证。
6. **2K/WASM 较慢**：2K 1536×896 WASM 总耗时约 37 秒；仅作无 GPU 时的可用回退。
7. **模型研究子代理未交付正式报告/清单**：task-3 以 INVALID_REQUEST 失败；本仓库的 `qa/model-research/report.md` 由主代理根据其原始 `results/*.json` 与代码整理，原始结果保留可复核。

## 6. 复现与下一步

- 构建：`pnpm build`（或先 `node scripts/prepare-models.mjs && node scripts/prepare-runtime.mjs` 再 `next build`）。
- 生产验证：`pnpm start` 后运行 `node qa/tests/p2-models.mjs`、`p2-switch.mjs`、`p2-failure.mjs`、`p2-wasm-app.mjs`、`p2-workers.mjs`（CDP 端口见脚本顶部）。
- 部署后：重跑 P0 预览检查；确认 `/_next/static/*` 带 COEP/CORP；确认 `/models/**` 与 `/ort/**` 命中且无跨域错误；记录真实 CDN 下载耗时与生产内存。
- 建议：先以“测试分支/预览”跑 30 张画质样本再决定是否对 2K 或 MODNet 做更显眼的入口；默认引擎保持 IMG.LY，本地默认保持 Lite 512。
