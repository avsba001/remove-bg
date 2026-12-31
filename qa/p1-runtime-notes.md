# P1 运行时研究：ORT 运行库缓存、blob URL 原型与 WebGPU 能力实测

- 日期：2026-12-31（Asia/Shanghai）
- 范围：remove-bg 基线（Next.js 15.3.8 + onnxruntime-web 1.21.0-dev.20250206-d981b153d3）；另按 lead 追加要求验证 onnxruntime-web 1.30.0 / 1.31.1。
- 约束：本任务只写 `qa/prototype/**` 与本文件；**未修改** `src/`、`package.json`、`pnpm-lock.yaml`（工作区里同时出现的 src/package 变更是其他成员并行实施的，不属于本报告改动）。
- 所有原始结果在 `qa/prototype/results/`，脚本在 `qa/prototype/`。

---

## 0. 结论摘要（TL;DR）

1. **A) 运行库文件**：当前 webgpu 入口实际需要的是 **webgpu bundle（Next 打进 worker chunk）+ `ort-wasm-simd-threaded.jsep.mjs` + `ort-wasm-simd-threaded.jsep.wasm`**。jsDelivr 上当前版本为 `.../dist/ort-wasm-simd-threaded.jsep.mjs`（49,241 B，sha256 `2004e7fc…`）与 `.../dist/ort-wasm-simd-threaded.jsep.wasm`（23,013,109 B，sha256 `d7de0972…`）；npm 包 `exports["./webgpu"].import` 默认解析到 `dist/ort.webgpu.bundle.min.mjs`（392,982 B），而它内部仍会动态 import jsep mjs。**不要只缓存 wasm**：实测只给 wasm blob 时，mjs 仍从 CDN 拉取。没有其他业务 JS chunk 会被 ORT 动态加载；多线程时会额外创建 `numThreads-1` 个 `em-pthread` 子 worker（§2.4、§3.4）。
2. **B) blob URL 方案可行**：在专用 Worker 内 `fetch` → 校验 sha256 → 写 Cache Storage → `Blob` → `URL.createObjectURL` → `ort.env.wasm.wasmPaths = { mjs: blobUrl, wasm: blobUrl }`，**WebGPU 与 WASM session 都能成功创建并完成真实 BiRefNet 推理**；非隔离（1 线程）与 COOP/COEP 隔离（4 线程）都通过；mjs 与 wasm 两个 blob 缺一不可；线程也正常工作。
3. **C) 本机 Chrome 159 的 WebGPU**：headed（9333）和 headless（9334，`--headless=new`，默认 flags）**都可用**，页面与 Worker 内都能拿到 NVIDIA Ampere adapter 并创建设备，**不需要** `--enable-unsafe-webgpu` / `--enable-features=Vulkan`。但 **ORT 1.21.0-dev 的 WebGPU 会静默产出错误遮罩**：session 创建成功、推理返回 float32 `[1,1,512,512]`、不抛异常，却有 **322 条 WGSL 校验错误**（`computeSliceOffsets`: `no matching constructor for 'i32(vec4<u32>)'`）；输出 alpha 均值 6/255，而 WASM 正确输出 alpha 均值 190/255；262,144 个像素中 262,143 个与 WASM 差 >1e-3，`maxAbsDiff=22.90`。**现有的 try/catch 回退逻辑捕获不到，用户会得到近乎全透明的“抠图成功”结果**。headed/headless 复现一致。
4. **追加验证：升级可修复**。onnxruntime-web **1.31.1（npm latest）和 1.30.0 均修复**：WGSL 错误为 0，WebGPU 输出与 WASM 语义一致（1.31.1：`meanAbsDiff=0.041`、`maxAbsDiff=0.82` logits、alpha 均值 190.244 vs 190.240，差异来自 GPU fp16/算子实现，不再是空遮罩）；`wasmPaths={mjs,wasm}` blob 方案与 4 线程继续兼容。代价：webgpu 运行库变为 **asyncify** 版本，1.31.1 的 mjs 53,457 B + wasm 28,747,738 B（比当前 23.0 MB 大 25%），缓存键/哈希/文件名必须同步更新。**受控 cache-warm 复测（§4.6）**：两版 WebGPU 均 0 WGSL、数值与 WASM 一致（1.30.0 max 0.790/mean 0.051；1.31.1 max 0.821/mean 0.041）；1.30.0 的 WASM 会话初始化比 1.31.1 快约 8 s（11.2–15.7 s vs 19.7–24.1 s），WebGPU 路径耗时接近。
5. **D) Cache Storage**：专用 Worker 内可用（`caches`、`crypto.subtle` 均可用）。写入 23 MB wasm / 98 MB 模型成功（写 98 MB 约 0.17–0.32 s，读回校验通过）；新 Worker 与页面刷新都能命中，缓存命中时无运行时/模型网络请求。配额不足时 `cache.put()` 以 `DOMException: QuotaExceededError`（`code=22`, message `Quota exceeded.`）拒绝，**不留下半截条目、已有条目保留**；`navigator.storage.estimate()` 在 CDP 强制配额下不反映真实上限，不能只靠它预判。Cache Storage 是 per-origin 的，跨 Worker/刷新复用天然成立，但不是“永久保证”，应把未命中当作正常路径并做版本化键 + sha256 完整性校验。
6. **建议**：升级到 **onnxruntime-web 1.31.1**（仓库并行改动已加 alias `onnxruntime-web-birefnet@npm:onnxruntime-web@1.31.1`，与结论一致），同时把运行时文件清单/缓存键/哈希切到 asyncify 三件套；保留 WebGPU→WASM 回退，并显式确认 `ort.env.webgpu.device`（或先用 `requestAdapter` 探测）；缓存用版本化键 + 元数据 + 读时 sha256 校验 + `QuotaExceededError` 降级为内存使用。若暂不升级，**必须禁用 WebGPU 或做结果校验**，否则 Chrome 159 上 BiRefNet 会“成功但空白”。**版本选择**：首选 1.31.1（latest、WebGPU 数值更接近 WASM、已集成并通过 lead 的 E2E）；仅当无 WebGPU 用户的首次 WASM 会话初始化延迟（1.31.1 约 19–24 s vs 1.30.0 约 11–16 s；lead 9337：约 19 s vs 7.2 s）不可接受时，改选 1.30.0（同样修复 WebGPU，但需重测 E2E 并整体切换哈希/文件名；不建议同时打包两版）。

---

## 1. 环境、方法与限制

| 项 | 值 |
|---|---|
| OS / Chrome | Windows；Chrome `159.0.8154.113`（headed 与 headless 都是） |
| Playwright | `playwright-core@1.52.0`（`.tools/node_modules/playwright-core`），`chromium.connectOverCDP` |
| 机器 | 16 逻辑核、`navigator.deviceMemory=32`；GPU adapter：`vendor=nvidia`, `architecture=ampere`（19 个 feature，含 `shader-f16`、`subgroups`、`timestamp-query`） |
| Node（原型/脚本） | `v26.15.0`（Next dev 由 lead 用 `.tools/node-v22.24.0` 启动在 3100） |
| 本地静态服务 | `http://127.0.0.1:4173`（普通）、`:4174`（COOP/COEP 隔离）、`:4175`（隔离 + 拒绝未带 hash 的 wasm，模拟线上 404） |
| 共享 Chrome | 9333 headed（lead 提供，profile `qa/chrome-profile`）；9334 headless（`--headless=new`，默认 flags，profile `qa/chrome-profile-headless`）；9336/9337 为 lead 另开的 headed/无 WebGPU 实例 |
| 测试页面 | 页面 `qa/prototype/index.html` + `harness.js`，每个场景 `new Worker('/worker.mjs', {type:'module'})`；测试用独立 incognito browser context，结束只关闭自己的 context |

**本沙箱与 Chrome 的限制（影响复现方式）**：

- Node `child_process.spawn` / `execFile` 一律 `EPERM`，因此 Playwright 自带的 `chromium.launch()` 不可用（会报 `browserType.launch: spawn EPERM`）。
- 在沙箱内用 `Start-Process` 直接拉 Chrome 会被 Chrome 自己的 Mojo IPC 卡住：`FATAL:mojo\public\cpp\platform\platform_channel.cc:112] Check failed: ... (0x5 拒绝访问)`，无法创建命名管道，Chrome 随即退出。
- 因此本报告的所有浏览器实测都通过 **lead 拉起的共享 Chrome 的 CDP 端口** 完成（`connectOverCDP('http://127.0.0.1:9333')`，每个脚本自建 `newContext()`）。`run-browser-tests.mjs` 默认连 9333；可用 `--cdp http://127.0.0.1:9334` 跑 headless。**不要**在脚本里 `browser.close()`（会关掉共享实例），我们只 `context.close()`。
- Playwright 的 `page.on('request')` 不会记录部分浏览器内部 worker 的请求；运行时/模型请求已同时用本地 server 日志（`results/server-*.log`）和页面/Worker 事件交叉验证。

---

## 2. A) onnxruntime-web webgpu 运行库文件与加载路径

### 2.1 入口解析

`onnxruntime-web@1.21.0-dev.20250206-d981b153d3` 的 `package.json`：

```json
"./webgpu": { "import": "./dist/ort.webgpu.bundle.min.mjs", "require": "./dist/ort.webgpu.min.js", "types": "./types.d.ts" }
```

- 在 ESM 下（Next/webpack 的 `import` 条件）`onnxruntime-web/webgpu` 解析到 **`dist/ort.webgpu.bundle.min.mjs`**（不是 `ort.webgpu.mjs`）。本机 Node 的 ESM 解析（`import.meta.resolve`）与 `fetch-runtime.mjs` 记录都确认了这一点；`ort.webgpu.mjs`（2.4 MB）是未 bundle 版本，本基线不会被默认 import 选中。
- `next.config.ts` 已给所有路由下发 `Cross-Origin-Opener-Policy: same-origin` + `Cross-Origin-Embedder-Policy: require-corp`，线上页面 `crossOriginIsolated=true`，Worker 内同理。
- `src/lib/birefnet.worker.ts`（基线）设置 `ort.env.wasm.wasmPaths = "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.21.0-dev.20250206-d981b153d3/dist/"`，并在 `self.crossOriginIsolated` 时 `numThreads = min(hardwareConcurrency,4)`（本机为 4）。

### 2.2 实际运行库文件（1.21.0-dev.20250206-d981b153d3）

数据来自 `qa/prototype/results/runtime-manifest.json`（脚本 `fetch-runtime.mjs`，从 jsDelivr 实际下载并逐字节比对 `node_modules`，全部 `localMatch=true`）。

| 文件 | URL（jsDelivr / 本地 dist） | 字节数 | SHA-256 | 运行时是否需要 |
|---|---|---:|---|---|
| `ort.webgpu.bundle.min.mjs` | `https://cdn.jsdelivr.net/npm/onnxruntime-web@1.21.0-dev.20250206-d981b153d3/dist/ort.webgpu.bundle.min.mjs` | 392,982 | `75215d944f12970e93543e42558b4395561a53a5e563826fbb007643e75d8c7c` | 入口本体；被 Next 打进 worker chunk（线上 chunk 383,917 B，见 §2.5），**不从 CDN 单独取** |
| `ort.webgpu.mjs` | `.../dist/ort.webgpu.mjs` | 2,448,673 | `1bd691d7555188becb97d8dd19061e76ab7e0426925e91227ce0509699b908b5` | 未 bundle 入口；默认 import 不用（原型中作为对照） |
| `ort-wasm-simd-threaded.jsep.mjs` | `.../dist/ort-wasm-simd-threaded.jsep.mjs` | 49,241 | `2004e7fc76dd246901aaec08a7268cfb9832dcafa9e5a889b7f23f990ffe16ab` | **需要**（从 CDN 取，或取到后以 blob 传入；mjs 内部再加载 wasm） |
| `ort-wasm-simd-threaded.jsep.wasm` | `.../dist/ort-wasm-simd-threaded.jsep.wasm` | 23,013,109 | `d7de09721a4bbc4f3c8a8b8824da82475189bda7ebcfd9ac83e5b162a7d7d479` | **需要**（jsep 版本，WebGPU/WASM 共用） |
| `ort-wasm-simd-threaded.mjs` / `.wasm` | `.../dist/ort-wasm-simd-threaded.*` | 25,539 / 11,819,815 | `aa485cf3…` / `97666b1b…` | 非 jsep 版本，**webgpu 构建不会请求**（已从默认 manifest 抓取中省略） |
| 模型（本地 `.cache/model_fp16.onnx`） | 原型用 `http://127.0.0.1:4173/model/model_fp16.onnx`（线上为 HF resolve URL，commit `a1ef059c…`） | 98,451,949 | `cdcc278ab17011c8507c83f368935527a7cde826dec4dff7f3dc6e18474f4a81` | 需要（与任务给定 HF sha256 一致） |

> jsep 的运行库文件名硬编码在 `ort.webgpu.mjs` 第 1453 行：`const wasmModuleFilename = true ? "ort-wasm-simd-threaded.jsep.mjs" : "ort-wasm-simd-threaded.mjs";`，因此 webgpu 构建只会请求 jsep 版本。

jsDelivr 实测响应头（`runtime-manifest.json`）：`access-control-allow-origin: *`、`cross-origin-resource-policy: cross-origin`、`cache-control: public, max-age=31536000, s-maxage=31536000, immutable`；mjs `content-type: application/javascript; charset=utf-8`，wasm `content-type: application/wasm`。这解释了 COEP `require-corp` 页面下仍可直接 CORS fetch（原型验证通过）。

### 2.3 加载链路（源码依据）

`dist/ort.webgpu.mjs`（未压缩可读，bundle 中为同一逻辑的压缩版本）：

| 行 | 代码要点 | 含义 |
|---|---|---|
| L1405–1412 | `isSameOrigin(filename, prefixOverride)` | 用 `new URL(filename, baseUrl).origin === location.origin` 判断（blob URL 的 origin 与页面相同则为 true） |
| L1424–1427 | `preload(absoluteUrl)` → fetch → `URL.createObjectURL(blob)` | 跨域且多线程时先把 mjs 预载为 blob |
| L1429–1432 | `dynamicImportDefault(url)` = `import(url)` | 动态 import blob URL 或 CDN URL |
| L1449–1458 | `importWasmModule(urlOverride, prefixOverride, isMultiThreaded)`；1453 行硬编码 jsep mjs；1455–1457：`needPreload = !isNode && isMultiThreaded && wasmModuleUrl && !isSameOrigin(...)`，然后 `dynamicImportDefault(needPreload ? blobUrl : mjsUrl)` | 决定 mjs 从哪来 |
| L1585–1620 | `initializeWebAssembly`；1613–1618 读取 `wasmPaths`：字符串→前缀，`{mjs, wasm}`→分别取 `.href ?? 值`；1620 `importWasmModule(mjsPathOverride, wasmPrefixOverride, numThreads > 1)` | **`wasmPaths` 对象即为此设计**：`mjs` 覆盖动态 import 的脚本，`wasm` 作为定位 wasm 的覆盖 |
| L1642–1652 | 若 `wasmBinary` 用二进制；否则 `wasmPathOverride || wasmPrefixOverride` → `config.locateFile = () => wasmPathOverride ?? wasmPrefixOverride + fileName`；若只有 mjs 且非 blob → 相对 mjs 解析；若 preload 了 mjs → 从 scriptSrc 推前缀 | blob wasm 走 `locateFile`，Emscripten fetch 这个 blob URL |
| L1654–1663 | 初始化成功后若 `objectUrl`（预载的 mjs blob）则 `revokeObjectURL` | 预载的 mjs blob 可立即撤销；我们自建的两个 blob 由调用方管理 |

`dist/ort-wasm-simd-threaded.jsep.mjs`（压缩，136 行）：

- L112：无 `locateFile` 时 `new URL("ort-wasm-simd-threaded.jsep.wasm", import.meta.url).href`（即 mjs 同目录的 wasm）。
- L57：`new Worker(new URL(import.meta.url), {type:"module", workerData:"em-pthread", name:"em-pthread"})`：多线程时从 mjs 自身 URL 派生 pthread worker。
- 末尾（L130–135）：`isPthread = globalThis.self?.name === "em-pthread"`，是 pthread 则调用 factory。L19 的动态 `import("module")` / `import("worker_threads")` 仅 Node 分支会走，浏览器不加载其他 JS chunk。

**bundle 入口与未 bundle 入口的关系**：`ort.webgpu.bundle.min.mjs` 内联了 Emscripten factory（供 pthread/无覆盖情形使用）**同时保留 `importWasmModule` 逻辑**。实测在 bundle 入口下设置 `wasmPaths = {mjs, wasm}` 时，主线程仍会 `import(mjs)`；`wasm` 通过 `locateFile` 取。这一点由请求日志直接证实：场景 `ort-bundle-blob-webgpu-nonisolated` 最初只给 wasm blob（`blob-wasm-only`）时，仍出现 `GET https://cdn.jsdelivr.net/.../ort-wasm-simd-threaded.jsep.mjs`（见 `browser-ort-1.json` requests 与 §3.3）。

### 2.4 动态加载的 JS chunk / worker

- **ORT 自身**：除入口 bundle、jsep mjs、jsep wasm 外，没有其他 ESM chunk；`ort-wasm-simd-threaded.jsep.mjs` 里唯一的 `import()` 是 Node-only 的 `module`/`worker_threads`。
- **多线程**：`ort.env.wasm.numThreads > 1` 且环境支持（crossOriginIsolated + SharedArrayBuffer）时，创建 `numThreads - 1` 个 `em-pthread` module Worker（本机 4 线程 = 3 个）。实测它们从 blob mjs 启动（`workerStats.created` 3 个，URL 为 `blob:http://127.0.0.1:4174/...`，`name=em-pthread`），且没有额外 wasm 网络请求；4 线程确实生效（§3.4 的速度提升与结果一致性）。
- **proxy worker**：仅当 `ort.env.wasm.proxy === true` 时走 proxy-worker 分支；本应用未设置，默认 `false`，不创建。
- **线上预览构建（Next）额外产物**（§2.5）：Next 会把 ORT 拆成异步 chunk，由 worker 运行时 `importScripts` 加载；这属于 Next 的 chunk 机制，不是 ORT 额外下载。

### 2.5 线上预览构建补充证据（只读，来自 P0 已下载的部署包与我自己的 fetch）

`check-preview-build.mjs` → `results/preview-build-evidence.json`。预览地址：`https://ade8b7d0.remove-bg-5my.pages.dev`（P0 使用；`rmbg.hellokaton.me` 是另一个部署，chunk 名不同）。

构建产物行为：

- 页面 HTML：`cross-origin-opener-policy: same-origin`、`cross-origin-embedder-policy: require-corp`。
- worker 入口（P0 下载的 `worker-672.js`）是 classic worker 运行时；它用 `importScripts` 异步加载 ORT chunk `static/chunks/9eb58d66.44efb8a92e708dea.js`（383,917 B，sha256 `00febb88…`）。该 chunk 内：
  - `e_ = "file:///opt/buildhome/repo/node_modules/.pnpm/onnxruntime-web@1.21.0-dev.20250206-d981b153d3/node_modules/onnxruntime-web/dist/ort.webgpu.bundle.min.mjs"`（webpack 把 `import.meta.url` 在构建期替换成了构建机 file URL）；
  - pthread 子 worker：`new Worker(e_.startsWith("file:") ? new i.U(i(8839)) : new URL(e_), {type:"module", workerData:"em-pthread", name:"em-pthread"})`；`i(8839)` = `/_next/static/media/ort.webgpu.bundle.min.824cc347.mjs`（**200**，384,276 B，sha256 `a22a29f6…`；内容与 npm 的 392,982 B bundle 不完全相同，但同样是 ORT bundle 逻辑 + `import.meta.url`）；
  - 默认 wasm 资源 `new i.U(i(2567)).href` = `/_next/static/media/ort-wasm-simd-threaded.jsep.7aa09142.wasm`（**200**，23,013,109 B，sha256 `d7de0972…`，与 npm jsep wasm 相同）；
  - 未带 hash 的 `/_next/static/media/ort-wasm-simd-threaded.jsep.wasm` 是 **404**。
- **但当前应用路径不会触发这个 404**：`wasmPaths` 被设为 CDN 字符串，在跨域 + 多线程时 ORT 先 fetch CDN 的 jsep mjs 成 blob URL 再 import；pthread 子 worker 由这个 blob mjs 启动。用 4175（隔离 + 对未带 hash wasm 返回 404）实测：无任何未带 hash 的 wasm 请求，3 个 blob `em-pthread` 正常创建，4 线程推理完成（`browser-ort-prodlike.json` / `server-4175.log`）。因此 **不要把该 404 当作当前 BiRefNet 失败的主因**；它只是 `wasmPaths` 未设置或 mjs 走同源路径时的潜在风险（升级到 1.31.1 后构建产物名还会变成 asyncify，同理）。
- 这份构建证据的解释是静态 + 本地等价复现；未在云上直接抓包（P0 的 clean 轮有自己的网络证据）。

### 2.6 1.30.0 / 1.31.1 的运行库变化（追加验证）

`fetch-ort-versions.mjs 1.31.1 1.30.0` → `results/ort-versions.json`；npm latest 实测为 **1.31.1**。两个版本仍导出 `./webgpu`，默认 import 仍是 `dist/ort.webgpu.bundle.min.mjs`（额外条件 `onnxruntime-web-use-extern-wasm` → `ort.webgpu.min.mjs`，Next 默认不用）。webgpu 运行时从 **jsep 切换为 asyncify**：

| 版本 | 文件 | 字节数 | SHA-256 |
|---|---|---:|---|
| 1.31.1 | `ort.webgpu.bundle.min.mjs` | 122,491 | `c90275ffcd0e74e8929f527840ce9339399bfd45f11a74887e4b81a893907b70` |
| 1.31.1 | `ort-wasm-simd-threaded.asyncify.mjs` | 53,457 | `59cf781530e1a16df2a291d78798e3ec1152467edaec402d6f9599d85047c302` |
| 1.31.1 | `ort-wasm-simd-threaded.asyncify.wasm` | 28,747,738 | `ca319e9539cd0f1e291cf56074760121eaf39650f5dbf84b6e52c07f4b2944ec` |
| 1.30.0 | `ort.webgpu.bundle.min.mjs` | 117,732 | `0730816731ce2cdfb06f273da065d4a1c7091eb9d1756a83b2916c8a89d015e2` |
| 1.30.0 | `ort-wasm-simd-threaded.asyncify.mjs` | 53,057 | `3d1c85995364bb643302fc6fd877a0c3ba5ae72401815e0f24828a53d9191e28` |
| 1.30.0 | `ort-wasm-simd-threaded.asyncify.wasm` | 26,781,914 | `39f9f0894d478800487ed9f7dbe92618498db320cf55c8e3d89adff8dce658da` |

- tarball（npmmirror 下载，`ort-versions.json` 记录 URL/字节/sha256）：1.31.1 = 34,586,352 B sha256 `bdccdb9f…`；1.30.0 = 33,106,585 B sha256 `d2228df7…`。
- 两个版本 bundle 中仍包含 `wasmPaths` + `{mjs,wasm}` 处理逻辑（压缩后的 `importWasmModule` / `locateFile` 逻辑一致），实测 blob 方案可用（§4.4）。
- **升级后必须更新**：运行时文件名（`asyncify`）、字节数、sha256、缓存键/缓存名；旧 jsep 缓存应清理。构建后还应在 Next 产物中确认 emitted 资源名（asyncify）与 chunk 路径。

---

## 3. B) 最小可运行原型：Cache Storage + blob URL

### 3.1 原型结构

| 文件 | 作用 |
|---|---|
| `server.mjs` | 本地静态服务：`/` → `index.html`；`/worker.mjs`、`/harness.js`；`/ort/*` → `node_modules/onnxruntime-web/dist/*`；`/vendor/ort-<v>/*` → `vendor/`；`/model/model_fp16.onnx` → `../.cache/model_fp16.onnx`；`/og.png` → `public/og.png`。`--isolated` 加 COOP/COEP；`--deny-unhashed-wasm` 模拟线上 404。所有资源 `Cache-Control: no-store`，避免 HTTP 缓存干扰“网络 vs Cache Storage”判断；`/ort`、`/vendor`、`/model` 带 CORS 头。 |
| `worker.mjs` | 每个场景一个 dedicated module Worker。`mode: 'env' | 'cache' | 'quota' | 'ort'`。`loadBytes`：fetch（CORS、no-store）→ sha256 → 校验 → `cache.put`（payload + meta）→ 返回 `Blob` / `ArrayBuffer`；`runOrt`：建 blob URL → 动态 `import(entryUrl)` → 设 `ort.env.wasm.numThreads`、`wasmPaths` → 载入模型 → `InferenceSession.create`（先 webgpu，失败再 wasm）→ `run`（真实 og.png，512×512 预处理与基线 worker 相同）→ 可选 WASM 对照 → `release`、revoke。 |
| `harness.js` / `index.html` | 页面内创建 Worker、收集 log、返回结果；Playwright 用 `window.runInWorker(config, timeoutMs)` 调用；页面也提供手动按钮。每场景超时后会 `worker.terminate()`。 |
| `run-browser-tests.mjs` | `connectOverCDP` + 独立 `newContext`；管理场景（core/cache/ort/new/quota）、请求/控制台/worker 事件收集、结果写 `results/*.json`。不关闭共享浏览器。 |
| `probe-blob-worker.mjs` | 小实验：验证 blob module worker 内 `import.meta.url` 是 blob URL、嵌套 blob worker 可创建、但 `new URL(相对路径, blobURL)` 会抛 `TypeError: Invalid URL`（解释了为什么 ORT 必须走自己的 preload/worker 逻辑）。 |
| `fetch-runtime.mjs` / `fetch-ort-versions.mjs` / `check-preview-build.mjs` | 分别生成运行库清单、下载 1.31.1/1.30.0（纯 Node 解 tar，写 `vendor/`）、采集预览构建证据。 |

缓存键（原型）：`${origin}/__qa-cache/${encodeURIComponent(src)}`；元数据：`${origin}/__qa-cache-meta/${encodeURIComponent(src)}`，内容 `{role, src, sha256, bytes, mime, storedAt}`（只在读取时用于展示；完整性以硬编码/配置的 expected sha256 为准）。缓存名 `qa-p1-cache-v1`（1.21）/ `qa-p1-cache-ort-1.31.1`。

### 3.2 配置方式（关键代码）

```js
// worker.mjs（核心步骤；场景可切换）
const mjs = await loadBytes(cfg, 'mjs', sources.mjs, log);   // fetch/缓存 + sha256 校验
const wasm = await loadBytes(cfg, 'wasm', sources.wasm, log);
const mjsUrl = URL.createObjectURL(mjs.blob);
const wasmUrl = URL.createObjectURL(wasm.blob);
const ort = await import(entryUrl);                           // 生产中被 Next 打进 worker chunk
ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(navigator.hardwareConcurrency || 2, 4) : 1;
ort.env.wasm.wasmPaths = { mjs: mjsUrl, wasm: wasmUrl };      // 对象形式：mjs 覆盖 import，wasm 走 locateFile
...
const session = await ort.InferenceSession.create(model.buf, { executionProviders: ['webgpu'] });
// 失败则 fallback：{ executionProviders: ['wasm'], graphOptimizationLevel: 'disabled' }
```

注意：`wasmPaths` 对象里 **mjs 与 wasm 都传**。如 §2.3 所述，bundle 入口下只给 wasm blob 时 mjs 仍会从 CDN 拉取（实测）；只给 mjs blob 时 wasm 仍可能走网络。完整 blob 方案才是“缓存命中后零运行时网络请求”。

### 3.3 实测矩阵（Chrome 159 headed 9333，除注明外）

数据来自 `browser-ort-key.json`、`browser-ort-compare.json`、`browser-ort-prodlike.json`、`browser-ort-wasm-*.json`、`browser-ort-new-*.json`。时间单位为秒（四舍五入）；`create` = `InferenceSession.create`，`run` = `session.run`。

| 场景 | 版本/入口/运行库 | 隔离/线程 | 后端 | create | run | 结果 |
|---|---|---|---|---:|---:|---|
| `cache-populate`（CDN mjs+wasm + 本地模型） | 1.21 / — | plain / 1 | — | — | — | mjs 49,241 B fetch 0.3–0.7 s，cache 写 2 ms；wasm 23,013,109 B fetch **1.7–23.3 s**（jsDelivr 抖动大），写 41–79 ms；模型 98,451,949 B fetch 0.2–0.7 s，hash 0.1–0.7 s，写 0.19–0.32 s；读回全部一致 |
| `ort-bundle-blob-webgpu-nonisolated` | 1.21 / bundle / 全 blob（网络取） | plain / 1 | webgpu（**错误**） | 6.38 | 5.43 | 322 WGSL 校验错误；alpha 均值 6.05/255（§4.2） |
| `ort-nonbundle-cache-blob-webgpu-nonisolated` | 1.21 / `ort.webgpu.mjs` / 全 blob（Cache 命中） | plain / 1 | webgpu（**错误**） | 6.30 | 5.38 | 请求仅入口（2.4 MB）+ 图片；mjs/wasm/模型全部 cache 命中；alpha 均值 6.05 |
| `ort-cache-blob-webgpu-nonisolated` | 1.21 / bundle / 全 blob（Cache 命中） | plain / 1 | webgpu（**错误**） | 6.38 | 5.40 | mjs cacheRead 1 ms；wasm 23 ms + hash 27 ms；模型 97 ms + hash 92 ms；无运行时/模型网络请求 |
| `ort-wasm-only-nonisolated` | 1.21 / bundle / 全 blob（网络取） | plain / 1 | wasm | 13.77 | 13.57 | 正确：alpha 均值 190.24/255 |
| `ort-wasm-only-isolated-1thread-blob` | 1.21 / bundle / 全 blob | 隔离 / 1 | wasm | 13.86 | 14.91 | 正确 |
| `ort-wasm-only-isolated-mt-blob` | 1.21 / bundle / 全 blob | 隔离 / 4 | wasm | 12.14 | 7.61 | 正确；3 个 em-pthread 子 worker；总 48.1 s（该次本地模型读取偶发变慢，不影响 run 对比） |
| `ort-wasm-only-isolated-mt-cdn` | 1.21 / bundle / 字符串 CDN 前缀（ORT 自行 preload mjs 成 blob） | 隔离 / 4 | wasm | 16.5–17.0 | 8.68–8.92 | 正确；3 个子 worker；无未带 hash wasm 请求 |
| `ort-bundle-blob-webgpu-isolated-prodlike` | 1.21 / bundle / 全 blob；4175 对未带 hash wasm 返回 404 | 隔离 / 4 | webgpu（**错误**） | 6.42–6.67 | 5.65–6.03 | 3 个 blob em-pthread；**没有**请求未带 hash wasm；结果仍错误（WGSL） |
| `ort-cache-blob-webgpu-compare` | 1.21 / bundle / 全 blob（Cache 命中） | plain / 1 | webgpu vs wasm | 6.39 / 13.09 | 5.49 / 12.41 | WebGPU 错误；WGSL 322；与 WASM diff 见 §4.2 |
| `ort-new-1.31.1-webgpu-blob-compare` | 1.31.1 / bundle / asyncify 全 blob | 隔离 / 4 | webgpu（**正确**） | 5.49–9.50 | 3.22–5.74 | 0 WGSL；与 WASM 对照通过（§4.4）；总 23.9–40.9 s（冷/热差异） |
| `ort-new-1.30.0-webgpu-blob-compare` | 1.30.0 / bundle / asyncify 全 blob | 隔离 / 4 | webgpu（**正确**） | 6.53 | 3.44 | 0 WGSL；与 WASM 对照通过；总 20.2 s |
| `ort-new-1.31.1-cache-populate` → `…cache-only` | 1.31.1 / bundle / asyncify 全 blob | 隔离 / 4 | webgpu（**正确**） | 5.70 | 3.27 | 缓存 127,255,149 B；命中后仅入口+图片请求；总 9.34 s；0 WGSL |

补充：`ort-new-1.31.1-wasm-4thread-isolated`（cache 命中）run 2.50 s；`ort-new-1.31.1-wasm-1thread-isolated` run 6.54 s；1.30.0 的 WASM 4 线程对照 run 2.25 s。model 加载时间受磁盘/缓存/机器负载影响明显（同一 98 MB 本地文件 0.2–0.7 s 正常，偶发多秒），但 `run` 指标稳定。

### 3.4 跨域隔离、多线程与 flag 影响

- **不需要任何 WebGPU flag**：Chrome 159 headed 与 headless（默认 flags）的页面与 Worker 都能取得 NVIDIA Ampere adapter；`navigator.gpu.requestAdapter({powerPreference:'high-performance'})` + `adapter.requestDevice()` 成功；`forceFallbackAdapter: true` 返回 null（控制台 “No available adapters.”，不影响正常 adapter）。任务里提到的 `--enable-unsafe-webgpu --enable-features=Vulkan` 在本机不是必需；本报告没有单独测这些 flag（Playwright 无法在沙箱内启动 Chrome，lead 的实例是默认 flags）。`powerPreference` 在 Windows 上被 Chrome 忽略并打印 warning。
- **隔离与线程**：4173 `crossOriginIsolated=false`、无 `SharedArrayBuffer`、应用逻辑 `numThreads=1`；4174/4175 有 COOP/COEP，`crossOriginIsolated=true`、有 SAB、`numThreads=4`。字符串 CDN 前缀与 blob 方案在隔离下都能跑通。
- **4 线程真的生效**：1.21 下 `ort-wasm-only-isolated-mt-blob`（4 线程）run 7.61 s vs `1thread-blob` 14.91 s（约 1.96×）；`mt-cdn` 8.68–8.92 s。1.31.1 下 4 线程 run 2.50 s vs 1 线程 6.54 s（约 2.6×）；1.30.0 4 线程 2.25 s。4 线程时均创建 3 个 `em-pthread` 子 worker，`workerStats.errors=[]`。
- **4 线程 vs 1 线程数值一致性（lead 追加问题）**：在 blob mjs+wasm 方案下，两者输出**一致（仅浮点累加顺序噪声）**：
  - 1.21：4 线程 vs 1 线程，logits `mean` 7.424819 vs 7.424762（差 5.7e-5），`min` −26.07642 vs −26.07684（差 4.2e-4），`max` 17.24304 vs 17.24256（差 4.8e-4），alphaMean 190.240191 vs 190.240189（差 2.8e-6）；逐样本差 ≤0.0019。
  - 1.31.1：4 线程 vs 1 线程，`mean` 差 8.3e-6，`min` 差 6.1e-4，`max` 差 1.27e-3，alphaMean 差 1.4e-5；逐样本差 ≤3.6e-4。
  - 即 4 线程结果与单线程视觉等价，不是“不同结果”；可放心用 4 线程。1.21 的 4 线程 blob 输出与 4 线程 CDN-string 输出完全一致（同 stats），说明 blob 方案没有改变数值。
- **跨域隔离与 blob**：blob URL 与页面同源；`ort.env.wasm.wasmPaths` 对象是官方支持的覆盖方式，隔离模式与否都工作（4173 与 4174 均验证）。COEP 下 jsDelivr 的 CORS/CORP 响应头（§2.2）允许 fetch；Cache Storage 里存的是我们构造的 same-origin 合成键，不涉及跨域缓存键/opaque response 问题。
- **线程数建议**：保留 `crossOriginIsolated ? min(hc,4) : 1`；实测线程有效且结果一致。无需为了 blob 方案强制 `numThreads=1`。若处于非隔离环境（例如 iframe 未带 COOP/COEP），自动降到 1，blob 方案仍可用，只是 WASM 回退变慢（约 14–15 s vs 7.6–8.9 s）。

### 3.5 小结（B）

- **blob URL 方案可行且推荐**，前提是：mjs 和 wasm 都从 Cache/网络取出并各自 blob 化；`wasmPaths` 用 `{mjs, wasm}`；在 session 释放后再 revoke；校验 sha256；处理缓存未命中/配额失败。
- 生产 Next 构建与原型的一个差异：生产 ORT 被 webpack 打进 worker chunk，`import.meta.url` 在构建期变成构建机 file URL；但我们通过 `wasmPaths` 显式覆盖了 mjs 与 wasm，主线程动态 import blob mjs，pthread 子 worker 也从 blob mjs 启动——4174/4175 的等价测试表明这些路径与 CDN 字符串路径都能工作。**不过我们未在真实 Next 产物里复测 1.31.1 版本**（见 §7）。
- WebGPU 的正确性另见 §4：在 1.21 上 blob/缓存都“成功”但没有意义，因为结果错误；升级到 1.31.1 后整条链路（缓存命中 → blob → WebGPU 4 线程 → 正确输出）实测通过，总耗时 9.34 s。

---

## 4. C) Chrome 159 WebGPU 实测（headed 9333 / headless 9334）

### 4.1 能力探测

- 页面（`browser-core.json` / `browser-core-headless.json`）：`isSecureContext=true`、`'gpu' in navigator=true`；`requestAdapter()` → NVIDIA Ampere（`vendor=nvidia`, `architecture=ampere`, `device/description` 为空），`isFallbackAdapter=null`；`requestDevice()` 成功（label 空）；fallback adapter（`forceFallbackAdapter:true`）为 null。headless 与 headed 相同。
- Worker 内（`mode:'env'`，同样代码在专用 Worker 中）：`navigator.gpu` 存在，adapter/device 同样可用（adapterMs 约 23–56 ms，deviceMs 约 26–33 ms）；`hasCaches=true`、`hasCryptoSubtle=true`、`hasOffscreenCanvas=true`、`hasCreateImageBitmap=true`；隔离服务下 `crossOriginIsolated=true`、`hasSharedArrayBuffer=true`；普通服务下均为 false。16 核 → 4 线程。
- **flags**：9333/9334 均为默认 flags（9334 仅 `--headless=new`），WebGPU 正常工作；无需 `--enable-unsafe-webgpu` 或 Vulkan。若其他机器/Chrome 版本缺 adapter，仍需按 ORT 报错提示加 flag 或回退 WASM。

### 4.2 ORT 1.21.0-dev 的 WebGPU 静默错误（严重）

场景：1.21 bundle、blob mjs+wasm、og.png、512×512；headed（9333）与 headless（9334）各跑一次。session 创建：**成功**（无 `createError`；`ort.env.webgpu.device`/`adapter` 均已设置；`gpuStats.requestAdapterCalls=1`、`requestDeviceCalls=1`、`devices=1`；`backend=webgpu`）。

但在 `session.run()` 期间/之前，控制台出现 **322 条**（`consoleStats.webgpuValidationErrors=322`）WebGPU validation error，首条为：

```text
An uncaught WebGPU validation error was raised: Error while parsing WGSL: :28:18 error: no matching constructor for 'i32(vec4<u32>)'
2 candidate constructors:
 • 'i32(i32 ✗) -> i32'
 • 'i32() -> i32' where:
      ✗ overload expects 0 arguments, call passed 1 argument
1 candidate conversion:
 • 'i32(T ✗) -> i32' where:
      ✗ 'T' is 'abstract-int', 'abstract-float', 'f32', 'f16', 'u32' or 'bool'
        index += i32(uniforms.input_dims[input_dim_idx]);
 - While calling [Device].CreateShaderModule([ShaderModuleDescriptor "computeSliceOffsets"]).
```

随后是 `[Invalid ShaderModule "computeSliceOffsets"]`、`[Invalid ComputePipeline "computeSliceOffsets"]`、`[Invalid BindGroupLayout]`、`[Invalid CommandBuffer]` 等连锁错误；全部是 `device.onuncapturederror` 打印，**没有 reject session.run**。

输出对比（同一输入、同一 og.png）：

| 指标 | WebGPU（1.21） | WASM（1.21，1 线程） | 判定 |
|---|---:|---:|---|
| output type / dims | float32 / [1,1,512,512] | float32 / [1,1,512,512] | 格式都“合法” |
| logits min / max / mean | −4.957 / −1.294 / −3.755 | −26.077 / 17.243 / 7.425 | WebGPU 塌缩到很窄的负值区 |
| alpha（sigmoid×255）均值 | **6.05** | **190.24** | 几乎全透明 |
| alpha min / max | 1.78 / 54.87 | `0 / ≈255 | — |
| 与 WASM 差 >1e-3 的像素 | **262,143 / 262,144** | — | — |
| 与 WASM 差 >0.1 的像素 | 262,109 / 262,144 | — | — |
| maxAbsDiff / meanAbsDiff | **22.90 / 15.65** | — | — |

headed 与 headless 的 WebGPU 统计值完全相同（min −4.95703125、max −1.2939453125、mean −3.7546598、alphaMean 6.0465685），说明是确定性行为，不是偶发。`console.warn` 里的 ORT 回退逻辑**不会触发**，因为 `InferenceSession.create` 与 `run` 都 resolve 了；基线 worker 只会在抛异常时切 WASM。

**含义**：在 Chrome 159（Windows，2026-12）上，当前 pinned 的 ORT 1.21.0-dev 的 WebGPU EP 对 BiRefNet 这种含 Slice/动态 shape 算子的模型会静默坏掉。页面若走 WebGPU 分支，用户会得到“处理成功但几乎全透明”的 PNG；P0 若看到 BiRefNet 输出空白/透明，应优先怀疑此项（而不是 CDN 缓存/跨域）。

### 4.3 WASM 对照、耗时与回退

- 1.21 WASM（bundle + blob，非隔离单线程）：create 13.77 s、run 13.57 s、总 30.08 s，输出正确（alpha 均值 190.24）；隔离 1 线程 blob：create 13.86 s、run 14.91 s；隔离 4 线程 blob：create 12.14 s、run 7.61 s（约 2× 加速）。WASM 单线程 session 创建也需约 14 s（4 线程 12–17 s，受负载影响）。
- WebGPU（1.21，单线程）：create 6.38 s、run 5.43–5.49 s（比 WASM 单线程快，但结果错误）；隔离 4 线程 blob + WebGPU：create 6.42–6.67 s、run 5.65–6.03 s（3 个 pthread worker 正常创建，但 WebGPU 结果仍错误；说明线程本身没问题）。
- **回退条件建议**：不要只判断 `'gpu' in navigator`（Chrome 159 一定有）；也不要只依赖 ORT catch。升级到 1.31.1 后可在创建 session 前 `await navigator.gpu.requestAdapter()`，无 adapter 则直接选 WASM；创建后可用 `ort.env.webgpu.device`（1.31.1 仍设置 `device`）确认 WebGPU 真正启用；1.21 若继续使用则直接禁用 WebGPU 或做输出合理性校验（§4.5）。

### 4.4 追加验证：1.30.0 / 1.31.1 是否修复

配置：`entryUrl=/vendor/ort-<v>/ort.webgpu.bundle.min.mjs`；blob 方案（asyncify mjs + wasm 均先加载校验，再 blob URL）；隔离 4 线程；同一模型、同一 og.png；先 WebGPU run，再释放 session 用 `executionProviders:['wasm'], graphOptimizationLevel:'disabled'` 跑对照（4 线程）。

| 版本 | WGSL 错误数 | WebGPU 输出关键值 | WASM 对照关键值 | 与 WASM 差异 | WebGPU create/run | WASM create/run |
|---|---:|---|---|---|---|---|
| 1.21.0-dev（headed） | **322** | min −4.957, max −1.294, mean −3.755, alphaMean **6.05** | min −26.077, max 17.243, mean 7.425, alphaMean 190.24 | max 22.90 / mean 15.65；262,143 px >1e-3 | 6.39 / 5.49 s | 13.09 / 12.41 s（1 线程）；4 线程 12.14 / 7.61 s |
| 1.21.0-dev（headless） | **322** | 同上（完全一致） | 同上 | 同上 | 6.16 / 6.36 s | — |
| **1.30.0**（headed） | **0** | min −26.328, max 17.109, mean 7.401, alphaMean 190.2405 | min −26.079, max 17.245, mean 7.425, alphaMean 190.2401 | max 0.790 / mean 0.051；258,214 px >1e-3；34,731 px >0.1 | 6.53 / 3.44 s | 7.23 / 2.25 s |
| **1.31.1**（headed，两次） | **0** | min −26.1875, max 17.1406, mean 7.4207, alphaMean 190.2441（两次完全一致） | min −26.0792, max 17.2450, mean 7.4249, alphaMean 190.2401 | max 0.821 / mean 0.0412；257,624 px >1e-3；18,418 px >0.1 | 5.49–9.50 / 3.22–5.74 s | 12.24–19.39 / 2.33–5.46 s |
| **1.31.1**（headless） | **0** | 与 headed 完全一致（min −26.1875, max 17.1406, mean 7.4207, alphaMean 190.2441） | 同 headed | max 0.821 / mean 0.0412 | 9.15 / 5.02 s | 18.90 / 5.09 s |

**受控 cache-warm 复测（1.30.0 vs 1.31.1）**：已完成，数据与版本选择见 §4.6（同一 Chrome、cache-only、隔离 4 线程、仅切换 ORT）。

结论：

- **1.30.0 与 1.31.1 都修复了 WGSL 校验错误与空遮罩**；WebGPU 输出与 WASM 语义一致（典型差异来自 GPU fp16 计算/算子实现，最大 0.8 logit、平均 0.04–0.05 logit；alpha 均值差 <0.005/255）。不是逐位一致；若业务要求逐位一致，用 WASM。
- **1.31.1 是 npm latest**，且 headed/headless 的 WebGPU 输出完全一致；1.30.0 也通过，可作为备选。
- 耗时观察（同一机器，受启动顺序/负载影响明显；取多次范围）：1.31.1 WebGPU create 5.5–9.5 s、run 3.2–5.7 s；WASM 4 线程 create 12.2–24.1 s、run 2.3–8.8 s。1.30.0：WebGPU create 6.5–8.0 s、run 3.4–4.5 s；WASM create 7.2–15.7 s、run 2.25–9.9 s（run 波动大，低负载时 1.30.0 与 1.31.1 都约 2.3–2.5 s）。**受控 cache-warm 复测确认：1.31.1 的 WASM session 初始化比 1.30.0 慢约 8.4–8.7 s**（1.31.1 19.75/24.05 s vs 1.30.0 11.18/15.71 s），与 lead 在 9337（无 WebGPU）测得的 18.6–19.3 s vs 约 7.2 s 方向一致；WebGPU 路径两者接近（§4.6）。
- 升级后 **blob 方案兼容**：1.31.1 的 `cache-populate → cache-only → blob → WebGPU 4 线程` 全链路实测：缓存写入 127,255,149 B（mjs 53,457 / wasm 28,747,738 / 模型 98,451,949），cache-only run：import 6.9 ms、create 5.70 s、run 3.27 s、总 9.34 s、0 WGSL、输出与网络加载时完全一致；服务端日志确认 cache-only 时只请求入口 bundle（122,491 B，生产中会被打包进 worker chunk）与图片，无 asyncify mjs/wasm/模型请求。
- 1.31.1 的 `wasmPaths={mjs,wasm}` 对象仍被支持：bundle 中逻辑与 1.21 同构（`i=a.wasmPaths; p=typeof i=="string"?i:void 0; g=i?.mjs; b=i?.wasm; ... locateFile = O => v ?? p+O`）。运行时文件名改为 asyncify，必须在缓存/校验中同步。

### 4.5 对应用的直接建议（C）

1. **升级到 1.31.1（首选）**；仅当“无 WebGPU 用户的首次 WASM 会话初始化延迟”是硬指标时，才考虑改用 1.30.0（同样修复 WebGPU；受控 cache-warm 下 WASM create 快约 8 s，但不是 npm latest，且需重跑端到端；见 §4.6）。保留 `executionProviders:['webgpu']` 优先 + catch 后 WASM 回退；同时显式探测 adapter/确认 `ort.env.webgpu.device`，避免 ORT 在无 WebGPU 时静默移除 EP（`resolveExecutionProviders` 会把不可用 EP 从 session options 过滤掉并仅 console.warn）。
2. **若决定不升级 1.21**：必须禁用 WebGPU（始终走 WASM；4 线程可用），或对 WebGPU 输出做强制校验/自测；仅靠“尝 WebGPU，失败 catch 再 WASM”无法发现本问题。
3. 升级后继续用 4 线程；并保留 WASM 回退（无 adapter、`requestDevice` 失败、用户禁用 GPU、其他浏览器）。
4. 升级后同步更新：`asyncify` 运行库别名、缓存名/缓存键、字节数、sha256、文档中的体积（1.31.1 约 28.8 MB、1.30.0 约 26.8 MB，当前 23.0 MB）；若旧缓存名不清理，会同时占约 121.5 MB + 127.3 MB 空间。

### 4.6 受控 cache-warm 复测：1.30.0 vs 1.31.1

目的：同一 Chrome（9333 headed）、同一隔离服务（4174，COOP/COEP、4 线程）、cache-only（模型与 asyncify 运行库已在 Cache Storage 中），仅切换 ORT 版本；先 populate 两版缓存，再按 1.31.1 → 1.30.0 的顺序各跑 WebGPU+WASM compare、WebGPU-only、WASM-only。所有场景 `numThreads=auto`（4）、`wasmPaths={mjs,wasm}` blob、WASM 用 `graphOptimizationLevel:'disabled'`、同一 og.png / 同一模型。结果：`results/browser-ort-controlled-1.30-vs-1.31.json`。

| 场景（cache-only, 4 线程） | ORT | WGSL 错误 | WebGPU create / run | WASM create / run | 总耗时 | 说明 |
|---|---|---:|---|---|---:|---|
| WebGPU+WASM compare | 1.31.1 | 0 | 6.13 / 3.92 s | 19.75 / 4.93 s | 35.23 s | alphaMean 190.2441 vs WASM 190.2401；max 0.821 / mean 0.0412；18,418 px >0.1 |
| WebGPU+WASM compare | 1.30.0 | 0 | 8.05 / 4.54 s | 11.18 / 7.41 s | 31.78 s | alphaMean 190.2405 vs WASM 190.2401；max 0.790 / mean 0.0511；34,731 px >0.1 |
| WebGPU-only | 1.31.1 | 0 | 8.37 / 4.29 s | — | 13.19 s | alphaMean 190.2441，mean 7.4207 |
| WebGPU-only | 1.30.0 | 0 | 6.80 / 4.27 s | — | 11.60 s | alphaMean 190.2405，mean 7.4011 |
| WASM-only | 1.31.1 | 0 | — | 24.05 / 8.83 s | 33.49 s | alphaMean 190.2401，mean 7.4249 |
| WASM-only | 1.30.0 | 0 | — | 15.71 / 9.89 s | 26.18 s | alphaMean 190.2401，mean 7.4249 |

解读：

- **1.30.0 的 WebGPU 数值与 WASM 一致、WGSL 错误为 0**（再次确认）：alphaMean 差 0.00036/255，logits mean 差 0.0237，maxAbsDiff 0.790，meanAbsDiff 0.0511；没有空遮罩。
- **WASM session 初始化：1.31.1 明显慢于 1.30.0**：受控 cache-warm 下 1.31.1 为 19.75 s（compare）/ 24.05 s（only），1.30.0 为 11.18 s / 15.71 s，差约 8.4–8.7 s；与 lead 独立在 9337（无 WebGPU）测得的 18.6–19.3 s vs 约 7.2 s 方向一致（绝对值随负载/顺序变化）。注意本轮先跑 1.31.1 后跑 1.30.0，存在顺序/预热影响；但差值大且与独立数据一致，判断为真实差异（1.31.1 的 asyncify wasm 28.7 MB vs 1.30.0 26.8 MB，运行时版本也不同）。
- **WebGPU 路径耗时两者接近**：create 6.1–8.4 s（1.31.1）/ 6.8–8.1 s（1.30.0），run 3.9–4.5 s。1.31.1 与 WASM 的数值误差更小（meanAbsDiff 0.041 vs 0.051；>0.1 的像素 18k vs 35k），可能与其 WebGPU 算子实现更新有关。
- **WASM run 受负载影响大**：本轮 1.31.1 4.93/8.83 s、1.30.0 7.41/9.89 s；此前单独的 1.31.1 WASM run 为 2.33–2.50 s、1.30.0 为 2.25 s。不能据本轮 run 数据判断版本快慢；**稳定的差异是 sessionCreate（1.30.0 更快）与 WebGPU 数值误差（1.31.1 更小）**。

**版本选择建议**：

- **首选 1.31.1**：npm latest、headed/headless 均验证、WebGPU 0 WGSL 且数值更接近 WASM、已集成并通过 lead 的 9336 端到端；WASM fallback 初始化较慢（约 19–24 s）只影响无 WebGPU 的用户，且仍可用。
- **1.30.0 仅作为备选**：若产品明确把“无 WebGPU 用户的首次会话初始化”作为硬指标（本机受控快约 8 s；lead 的 9337 上约 7.2 s vs 18.6–19.3 s），1.30.0 同样修复 WebGPU 且数值与 WASM 一致；但它不是 latest，需要重跑 9336/9337 端到端并把依赖/哈希全部切到 1.30.0（§2.6 已给全量值）。不建议同时打包两套 ORT（多约 27 MB 缓存 + 构建复杂度）。
- 若不能接受 1.31.1 的 WASM fallback 初始化时间又不想降级：可单独排查 1.31.1 WASM 初始化变慢的原因（线程数、`ort.env.wasm` 选项、优化级别等），目前数据不足以给出可靠方案。

---

## 5. D) Cache Storage 在专用 Worker 中的行为

### 5.1 可用性与写入（headed 9333）

- Worker 内 `typeof caches === 'object'`、`crypto.subtle` 存在；`isSecureContext=true`（localhost 视为安全上下文）。隔离/非隔离两种页面都可用。
- 场景 `cache-populate`（`browser-cache.json`）：

| 资产 | 字节 | 网络 fetch | sha256 校验 | `cache.put` 耗时 | 读回校验 |
|---|---:|---:|---|---:|---|
| jsep.mjs | 49,241 | 316–695 ms | 0–1 ms | 2 ms | 一致 |
| jsep.wasm | 23,013,109 | **1,724–23,328 ms**（jsDelivr 波动大） | 27–30 ms | 41–79 ms | 一致 |
| model_fp16.onnx | 98,451,949 | 208–669 ms（本地服务） | 78–699 ms | 188–323 ms | 一致 |

- 写入成功后 `navigator.storage.estimate()`：`quota≈10.74 GB`（incognito context，仅作量级参考；正常 profile 通常更大），`usage=121,516,692`，`usageDetails.caches=121,516,692`；caches 中有 6 个条目（3 payload + 3 meta，meta 212–295 B）。
- 1.31.1 场景：mjs 53,457 / wasm 28,747,738 / 模型 98,451,949；总占用 127,255,149 B；put 耗时 1 ms / 48 ms / 167 ms。
- 结论：**在专用 Worker 中写入 98 MB 模型和 23 MB wasm 均成功**；耗时主要在下载（jsDelivr 23 MB 实测 1.7–23 s），Cache 写本身很快（wasm <0.1 s，模型 0.2–0.3 s）。

### 5.2 跨 Worker / 刷新复用与完整性

- `cache-hit-new-worker`（新 Worker，`cache-only`）：mjs 命中 3 ms；wasm cacheRead 126–370 ms + hash 28 ms；模型 cacheRead 741–987 ms + hash 577–1032 ms；**没有任何 CDN/模型网络请求**（请求日志仅 harness/worker 页面资源）。
- `cache-hit-after-reload`（`page.reload()` 后新 Worker，`cache-only`）：同样全部命中；wasm cacheRead 370 ms + hash 28 ms；模型 741 ms + hash 577 ms；无网络请求。说明 **Cache Storage 跨 Worker、跨页面刷新复用成立**。
- 在 1.31.1 的 `cache-populate → cache-only` 中：wasm cacheRead 19 ms + hash 20 ms；模型 71 ms + hash 75 ms；缓存命中后从建 Worker 到完成 WebGPU 推理总 9.34 s（其中 create 5.70 s、run 3.27 s），且无运行时/模型网络。
- **完整性篡改实验**：手工把缓存中的 mjs 换成 `"corrupted!"`（`cache-integrity-tamper`）→ Worker 读缓存后算得 sha256 `8c9fa8bd…` ≠ 预期 `2004e7fc…`，记录 `cache-integrity-mismatch`，删除 payload+meta；在 `cache-only` 模式下抛 `CacheMissError`。随后 `cache-first` 重新拉取并通过校验（`cache-integrity-repair`，fetch 270 ms）。说明读时校验可以拦截坏缓存并自愈。
- 模型 98 MB 的读+hash 约 0.8–1.0 s（冷时）；这次开销换来完整性保证，可接受；如要优化，可在确认字节数一致后再做 hash（仍建议最终校验），或缓存校验结果——但坏缓存的风险由读时校验兜底更稳妥。
- 注意：每个新任务新 Worker 仍要重新读缓存（0.17–2.6 s）+ 重新创建 ORT session（1.31.1：WebGPU 5.5–9.5 s，WASM 12–19 s）；Cache 只能省下载，不能省 session 创建。若后续希望二跑更快，需要持久 Worker/SharedWorker/session 复用（不在本任务范围）。

### 5.3 配额错误行为（CDP 强制配额）

测试方法：Playwright `context.newCDPSession(page)` 发送 `Storage.overrideQuotaForOrigin { origin: 'http://127.0.0.1:4173', quotaSize: 1048576 }`，然后在 Worker 中先写 1 KB 小条目，再 `cache.put` 98,451,949 B 的 `Blob`；结束后重置 override。结果（`browser-quota.json`）：

- `cache.put()` **失败**：`DOMException`，`name='QuotaExceededError'`，`message='Quota exceeded.'`，`code=22`；耗时 102 ms。
- 失败后：cache 中只有之前的 `small.bin`（1,024 B），**没有半截的 huge 条目**；`get` 返回 null。说明 Chrome 的 Cache 写入是原子的/失败不留残余。
- `navigator.storage.estimate()` 在 override 前后仍报告约 10.7 GB（before `{quota: 10737418240, usage:0}`，after `{quota:10737419439, usage:1199}`），**不反映 CDP 的 1 MB 限制**；所以不要用 estimate 判断“能否写下 98 MB”，应以实际 `put` 的异常为准。
- 合法配额下写 98 MB：成功（324 ms），usage 98,453,351 B，`hugeEntryBytes=98,451,949`。
- 建议：所有 `cache.put` 包 try/catch；捕获到 `QuotaExceededError` / 任意存储异常时继续使用内存里的已校验 bytes（或直接同一响应流）完成任务，不阻断推理；清理旧版本 cache；必要时调用 `navigator.storage.persist()`（浏览器可能拒绝，不应依赖）。

### 5.4 缓存键与完整性校验设计（推荐）

**键/命名**：

- 缓存名带 schema/版本：如 `birefnet-assets-v2`（或在名字里带 ORT/model 版本）；旧前缀缓存做 `prune`/删除。当前仓库并行实现的 `birefnet.cache.ts` 已按此前缀+元数据思路；升级 1.31.1 后请换 `BIREFNET_CACHE_NAME` 版本。
- 建议 key 使用 **same-origin 合成 URL**，不要直接用跨域 CDN/HF URL 作为 key（避免 CORS/opaque 与源迁移问题），例如：
  - 运行时：`${origin}/__birefnet-cache/${ORT_VERSION}/ort-wasm-simd-threaded.asyncify.mjs`、`.../ort-wasm-simd-threaded.asyncify.wasm`；
  - 模型：`${origin}/__birefnet-cache/model/${sha256}/model_fp16.onnx`（把内容哈希写进 key，天然不可变；也可将 HF revision 写进 key）；
  - 元数据：`${key}.meta`（JSON：`{schema, version, role, sourceUrl, sha256, bytes, contentType, storedAt, etag?}`）。
- 原型用 `${origin}/__qa-cache/${encodeURIComponent(src)}` 已验证可用，但生产更推荐上面的版本/角色化路径，便于 prune 与排查。

**完整性**：

- 把运行时文件与模型的 `bytes` + `sha256` 作为构建期常量（§2/§4 表）；fetch 后、写缓存前校验，不匹配则丢弃并报错；从缓存读后再校验，不匹配则删除并重取（`cache-only` 则回退网络）。原型已证明可检测并修复。
- 写缓存顺序：校验通过 → `put(payloadKey, Response(blob, {content-type, content-length}))` → `put(metaKey, JSON)`；读取时以 payload 为准，meta 仅辅助（元数据丢失不影响校验）。不要在未校验的情况下把跨域 opaque 响应放进缓存（`cache.put` 对 opaque 的支持/可读性都不适合做完整性校验）。
- 模型缓存路径可由 `modelCachePath` 等函数生成；`Response` 的 `content-type` 要显式给（wasm 用 `application/wasm`，mjs 用 `application/javascript`，模型用 `application/octet-stream`），避免 MIME 影响后续使用。
- 读取后创建 `Blob` → blob URL；**等 session 创建/推理结束（或 release）后再 revoke**；mjs 与 wasm 两个对象 URL 都要传入 `wasmPaths`，不要只传一个。
- 缓存异常处理：`caches` 不存在（非安全上下文/旧浏览器）→ 直接网络；`open` / `match` / `put` 抛错 → 降级内存；`QuotaExceededError` → 继续用内存 bytes；`cache.put` 不要 await 到阻塞首屏（可在校验后并行/后台写，但原型里 await 总耗时也仅 0.2–0.3 s，简单可靠）。
- 持久化：Cache Storage 随 profile 持久化，但可能被浏览器在存储压力下逐出（Chrome 对 Cache Storage 是 best-effort；可 `navigator.storage.persist()` 提升保留概率）。未命中要能回退网络（原型 `cache-first` 已验证）。
- 容量：1.21 全套约 121.5 MB；1.31.1 约 127.3 MB（wasm 28.7 MB）；1.30.0 约 125.3 MB。应清理旧版本（`qa-p1-cache-v1` / 旧 ORT 缓存），避免同时占 250 MB。
- 缓存不可跨 origin 共享；若后续用自定义域名/预览域名切换，缓存会各自独立。

---

## 6. 与当前仓库并行改动的衔接（供 lead 参考）

研究过程中工作区已有其他成员在实现 P1：`package.json` 新增 `"onnxruntime-web-birefnet": "npm:onnxruntime-web@1.31.1"`，`src/lib/birefnet.worker.ts` 改为 `import * as ort from "onnxruntime-web-birefnet/webgpu"`，并新增 `birefnet.cache.ts`、`birefnet.config.ts`、`birefnet.types.ts` 等。本报告结论与其方向一致，可直接用于核对：

1. **版本/文件**：确认 `birefnet.config.ts` 的 `BIREFNET_RUNTIME_VERSION='1.31.1'`、运行时文件名（`ort-wasm-simd-threaded.asyncify.mjs/.wasm`）、`BIREFNET_ASSET_BYTES` 与 sha256 采用 §2.6 / §4.4 表中的值；模型 hash 仍为 `cdcc278a…`、98,451,949 B。
2. **入口**：Next 构建中 alias 包 `onnxruntime-web-birefnet/webgpu` 应解析到 `ort.webgpu.bundle.min.mjs`（默认 import）；建议重新 `next build` 后检查 worker chunk 中仍出现 asyncify 文件名/资源，并确认没有回退到 jsep 文件。
3. **缓存键与校验**：缓存键应带版本/哈希；缓存名升级；`prune` 逻辑覆盖旧版本；`cache.put` 失败不应阻断。
4. **WebGPU 探测**：worker 中除 `'gpu' in navigator` 外，建议 `await navigator.gpu.requestAdapter()` 探测；创建后检查 `ort.env.webgpu.device`，若无则用 WASM 重建。1.31.1 的 `adapter` 字段可能不再暴露（我们的测试中 `ort.env.webgpu.adapter` 为 null，但 `device` 已设置），不要依赖 `adapter`。
5. **线程**：保留 `crossOriginIsolated ? min(hc,4) : 1`；blob 方案与 4 线程均实测正常。
6. **需要重测真实 Next 构建**：本报告对 1.31.1 的验证是在原型中动态 import 独立 bundle 完成的；真实构建的 worker chunk / COOP / COEP / webpack 资源路径还需在 3100 或新构建上做一次端到端（含缓存命中）验证。lead 已在 9336 上报告 WebGPU 端到端通过（alpha 正常、0 WGSL、第二张图复用 Worker 2.05 s），与本研究一致。

---

## 7. 未验证项与风险

- **真实 Next 产物 + 1.31.1**：本报告对 1.31.1 的验证是在原型中动态 import 独立 bundle 完成的；真实构建的 worker chunk / COOP / COEP / webpack 资源路径尚未由本报告复测（lead 在 9336 的 E2E 已初步通过）。升级后构建产物若将 asyncify 资源按 hash 命名、或改变 chunk/worker 路径，需要重新核对。
- **跨浏览器/其他 GPU**：只测了本机 Chrome 159 + NVIDIA Ampere；其他 GPU/驱动、macOS、移动端可能不同。WebGPU 在 1.31.1 的数值差异（max 0.82 logit）在其他硬件上可能略有不同。
- **真无 WebGPU 的 fallback**：本机 9333/9334 都有 adapter；lead 在 9337（无 WebGPU）上测到 WASM fallback 的会话初始化 18.6–19.3 s（1.31.1）/ 约 7.2 s（1.30.0），并确认 4 线程生效；本报告未独立复测 9337。建议应用侧显式判断 adapter，避免 ORT 静默移除 EP。
- **浏览器完全重启后的缓存保留**：测试用的是 incognito context，关闭即清空；只验证了新 Worker 与同一 context 内页面刷新。正常 profile 的持久化按浏览器实现应当成立，但未实测，且可能被逐出。
- **配额**：仅通过 CDP 强制 1 MB 验证错误形态；未在正常 profile 下填满配额；`navigator.storage.estimate()` 在 incognito 下约 10.7 GB，仅作参考。
- **Headless flags 组合**：只验证了 `--headless=new` 默认 flags（WebGPU 可用）；未测 `--enable-unsafe-webgpu` / Vulkan / 无 GPU 容器环境。
- **缓存/模型端到端 CORS**：原型模型走本地同源服务（带 CORS 头）；未从 hf-mirror/HF 拉取 98 MB 并做 Cache Storage 写入（HF 被污染/无需重复 P0 工作）；生产需确认模型响应 CORS 头与 COEP 兼容（当前应用已在用 HF fetch，应有此条件）。
- **原型与原 Worker 的差异**：原型输入预处理与基线 worker 相同（og.png → 512×512 RGB 归一化），但未生成/目视检查输出 PNG；数值统计与 WASM 对照足以判断空遮罩。未验证 `output_image` 之外模型分支或不同图片；单张 og.png（3984×2442）样本有限。lead 在真实应用的 9336 上看到 alpha 正常。
- **计时波动**：多次运行中 create/run 受系统负载影响较大（如 1.31.1 首次 compare 40.9 s，热运行 23.9 s）；应以同一次运行内 WebGPU 与 WASM 相对比较为准，报告已给范围，并将用 §4.6 的受控复测进一步收敛。

---

## 8. 复现命令与文件清单

### 8.1 关键命令

```bash
cd remove-bg

# A：运行库哈希与预览构建证据
node qa/prototype/fetch-runtime.mjs                 # → results/runtime-manifest.json（jsDelivr vs node_modules）
node qa/prototype/check-preview-build.mjs           # → results/preview-build-evidence.json（可选：需访问 pages.dev）
node qa/prototype/fetch-ort-versions.mjs 1.31.1 1.30.0   # → vendor/ort-<v>/ + results/ort-versions.json

# 本地服务（三个端口；完成后关闭）
node qa/prototype/server.mjs --port 4173 --log results/server-4173.log
node qa/prototype/server.mjs --port 4174 --isolated --log results/server-4174.log
node qa/prototype/server.mjs --port 4175 --isolated --deny-unhashed-wasm --log results/server-4175.log

# B/C/D：浏览器测试（9333=headed，9334=headless；由 lead 提供，脚本只 connectOverCDP，不关闭浏览器）
node qa/prototype/run-browser-tests.mjs --cdp http://127.0.0.1:9333 --suite core --out browser-core.json
node qa/prototype/run-browser-tests.mjs --cdp http://127.0.0.1:9333 --suite cache --out browser-cache.json
node qa/prototype/run-browser-tests.mjs --cdp http://127.0.0.1:9333 --suite quota --out browser-quota.json

# B：1.21 blob/缓存 + WASM 对照（按顺序在同一 context 里跑，缓存才能命中）
node qa/prototype/run-browser-tests.mjs --cdp http://127.0.0.1:9333 --suite ort \
  --only ort-cache-populate,ort-bundle-blob-webgpu-nonisolated,ort-nonbundle-cache-blob-webgpu-nonisolated,ort-cache-blob-webgpu-nonisolated,ort-wasm-only-nonisolated \
  --out browser-ort-key.json

# C：1.21 WebGPU vs WASM 数值对照
node qa/prototype/run-browser-tests.mjs --cdp http://127.0.0.1:9333 --suite ort \
  --only ort-cache-populate,ort-cache-blob-webgpu-compare --out browser-ort-compare.json

# C：隔离/线程（4174）与 prod-like 404（4175）
node qa/prototype/run-browser-tests.mjs --cdp http://127.0.0.1:9333 --suite ort \
  --only ort-bundle-blob-webgpu-isolated-prodlike --out browser-ort-prodlike.json
node qa/prototype/run-browser-tests.mjs --cdp http://127.0.0.1:9333 --suite ort \
  --only ort-wasm-only-isolated-mt-cdn,ort-wasm-only-isolated-1thread-blob --out browser-ort-wasm-threads.json
node qa/prototype/run-browser-tests.mjs --cdp http://127.0.0.1:9333 --suite all \
  --only ort-wasm-only-isolated-mt-blob,ort-new-1.31.1-wasm-1thread-isolated,ort-new-1.31.1-wasm-4thread-isolated \
  --out browser-ort-wasm-consistency.json

# C/追加：1.31.1 / 1.30.0（隔离 4 线程，WebGPU+WASM 对照）与缓存命中
node qa/prototype/run-browser-tests.mjs --cdp http://127.0.0.1:9333 --suite new \
  --only ort-new-1.31.1-webgpu-blob-compare --out browser-ort-new-1.31.1.json
node qa/prototype/run-browser-tests.mjs --cdp http://127.0.0.1:9333 --suite new \
  --only ort-new-1.30.0-webgpu-blob-compare --out browser-ort-new-1.30.0.json
node qa/prototype/run-browser-tests.mjs --cdp http://127.0.0.1:9333 --suite new \
  --only ort-new-1.31.1-webgpu-blob-compare,ort-new-1.31.1-cache-populate,ort-new-1.31.1-cache-blob-webgpu-cacheonly \
  --out browser-ort-new-1.31.1-cache.json

# 受控 cache-warm 对比：1.30.0 vs 1.31.1（同一 Chrome；先 populate 再 cache-only）
node qa/prototype/run-browser-tests.mjs --cdp http://127.0.0.1:9333 --suite new \
  --only ort-new-1.31.1-cache-populate,ort-new-1.30.0-cache-populate,ort-new-1.31.1-cache-webgpu-compare,ort-new-1.30.0-cache-webgpu-compare,ort-new-1.31.1-cache-webgpu-only,ort-new-1.30.0-cache-webgpu-only,ort-new-1.31.1-cache-wasm-only,ort-new-1.30.0-cache-wasm-only \
  --out browser-ort-controlled-1.30-vs-1.31.json

# headless 对照（9334）
node qa/prototype/run-browser-tests.mjs --cdp http://127.0.0.1:9334 --suite core --out browser-core-headless.json
node qa/prototype/run-browser-tests.mjs --cdp http://127.0.0.1:9334 --suite all \
  --only ort-new-1.31.1-webgpu-blob-compare,ort-bundle-blob-webgpu-nonisolated --out browser-headless-webgpu.json

# blob worker URL 语义小实验
node qa/prototype/probe-blob-worker.mjs
```

说明：`--suite` 有 `core | cache | ort | new | quota | all`；`--only` 接受逗号分隔的场景 id；每个场景在独立 Worker 中运行；长任务（>90 s）建议以后台 job 方式运行脚本（本环境单次 `run_code` 有时限）。

### 8.2 结果文件索引（`qa/prototype/results/`）

| 文件 | 内容 |
|---|---|
| `runtime-manifest.json` | A：1.21 运行库 URL/字节/sha256、jsDelivr 响应头、jsep 扫描、源码行号 |
| `ort-versions.json` | A/追加：1.31.1、1.30.0 tarball 与运行库的字节/sha256、exports、bundle 扫描 |
| `preview-build-evidence.json` | A：线上预览构建的 ORT chunk/静态资源 200/404、关键片段 |
| `browser-core.json` / `browser-core-headless.json` | C：headed / headless 页面与 Worker 的 WebGPU 探测、Worker 环境 |
| `browser-cache.json` | D：Cache 填充/新 Worker 命中/刷新命中/篡改/修复/未命中 |
| `browser-quota.json` | D：配额 1 MB 下 98 MB put 失败、正常 98 MB put 成功 |
| `browser-ort-1.json` | B：最初只给 wasm blob 的对照（证明 mjs 仍从 CDN 取） |
| `browser-ort-key.json` | B：cache 填充、blob WebGPU（网络/缓存、bundle/非 bundle）、WASM 单线程基线 |
| `browser-ort-compare.json` | C：1.21 WebGPU vs WASM（322 WGSL、22.9 max diff） |
| `browser-ort-prodlike.json` | C：404 服务器 + 隔离 4 线程 + blob（无线程/加载问题） |
| `browser-ort-wasm-threads.json` | C：WASM 4 线程 vs 1 线程（CDN-string / blob） |
| `browser-ort-wasm-consistency.json` | C：1.21/1.31.1 blob 方案 4 线程与 1 线程对照、1.31.1 WASM 缓存命中 |
| `browser-ort-new-1.31.1.json` / `browser-ort-new-1.30.0.json` | 追加：两版本首次 WebGPU/WASM 对照 |
| `browser-ort-new-1.31.1-cache.json` | 追加：1.31.1 复跑 + 缓存填充 + cache-only blob WebGPU |
| `browser-ort-controlled-1.30-vs-1.31.json` | 追加：1.30.0 vs 1.31.1 受控 cache-warm 对照（见 §4.6） |
| `browser-headless-webgpu.json` | C：headless 的 1.21（仍 322 WGSL）与 1.31.1（修复） |
| `server-4173/4174/4175.log` | 本地服务请求日志（交叉验证网络请求/缓存命中） |

### 8.3 脚本一览（`qa/prototype/`）

- `server.mjs`、`worker.mjs`、`harness.js`、`index.html`：原型服务/Worker/页面。
- `run-browser-tests.mjs`：CDP 测试驱动（所有场景定义在文件顶部；`new` 套件为 1.31.1/1.30.0）。
- `fetch-runtime.mjs`、`fetch-ort-versions.mjs`、`check-preview-build.mjs`、`probe-blob-worker.mjs`：辅助取证脚本。
- `vendor/ort-1.31.1/`、`vendor/ort-1.30.0/`：下载得到的 bundle + asyncify mjs/wasm（+ `package.json`），供原型 `--suite new` 使用。
- 已移除：在沙箱内不可用的 `launch-chrome.ps1` / `close-chrome.ps1` / `probe-webgpu.mjs`（Chrome 启动失败的尝试记录见 §1）。

### 8.4 清理

- 本任务启动的本地服务（4173/4174/4175）在结束前已关闭（后台 job 结束；端口检查无监听）。
- 9333/9334/9336/9337 为 lead 提供的共享 Chrome，未由本任务关闭；测试只创建/关闭自己的 incognito context。
- `qa/prototype/vendor/tmp-ort-*` 临时 tarball 已删除；最终只保留提取后的 `vendor/ort-<v>/`。

---

## 9. 最终建议（按优先级）

1. **升级 onnxruntime-web 到 1.31.1**（已验证修复 Chrome 159 下 WebGPU 静默空遮罩；1.30.0 同样修复，WASM 初始化更快但非 latest——版本权衡见 §4.6；结论：首选 1.31.1）。同步更新运行库文件名（asyncify）、尺寸、sha256、缓存键与缓存名；重新 build 后验证真实 Next worker 的产物路径。
2. **保留 WebGPU 优先 + WASM 回退**，但把回退判定从“catch 异常”升级为“显式 `requestAdapter` 探测 + 创建后检查 `ort.env.webgpu.device`”；若暂不升级，则禁用 WebGPU（仅 WASM 4 线程）。1.31.1 vs 1.30.0 的 WASM 初始化差异见 §4.6：若无法接受 1.31.1 的 WASM fallback 约 19–24 s 初始化，再评估切 1.30.0（同样修复 WebGPU）或单独优化 fallback。
3. **Cache Storage + blob URL 加载运行时与模型**：按 §5.4 的版本化键/元数据/读时 sha256 校验实现；`cache.put` 失败（含 `QuotaExceededError`）降级为内存，不阻断推理；清理旧版本缓存；保留非隔离 1 线程回退。
4. **保留 COOP/COEP 与 4 线程**；实测线程有效且与单线程数值等价（仅 1e-3 级浮点差异）。
5. **后续可选优化**：每个任务新建 Worker 导致 session 重建（1.31.1：WebGPU 5.5–9.5 s；WASM 4 线程 12–19 s）是当前主要延迟；如需进一步降延迟，可评估持久 Worker/SharedWorker 或 session 复用（lead 在真实应用已看到第二张图复用 Worker 2.05 s）。
