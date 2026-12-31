# Cloudflare 部署验证记录（2026-12-31）

- 仓库/PR：`avsba001/remove-bg` PR #1，分支 `feat/birefnet-lite-compare`。
- 关键提交：`e350766`（P2 功能）→ `dacc93b`（动态加载 ORT，修复 27.4 MiB 超限 wasm）→ `1f02e90`（静态 chunk COEP 头修复 + pnpm 锁定）→ `b478b9e`（Node 22 对齐，Cloudflare 使用）。后续仅文档提交。
- 成功部署：`9585fbc3-524a-415a-b32b-c6a5082dc98f`（提交 `b478b9e`），预览 `https://9585fbc3.remove-bg-5my.pages.dev`，分支别名 `https://feat-birefnet-lite-compare.remove-bg-5my.pages.dev`。

## 根因与修复

### 1. Next 额外打包 ORT wasm 超过 25 MiB

- 首轮部署 `d5288143…` 在资产校验阶段失败：`_next/static/media/ort-wasm-simd-threaded.asyncify.358b03c0.wasm is 27.4 MiB in size`；Cloudflare 报 `Pages only supports files up to 25 MiB in size`。
- 原因：Worker 静态 import `onnxruntime-web-birefnet/webgpu`，webpack 将 ORT 自带的 asyncify wasm 发到 Next 静态目录；自托管 `public/ort` 已分片，但该媒体文件无用且超限。
- 修复（`dacc93b`）：Worker 使用 `import(/* webpackIgnore: true */ ...)` 动态加载同源 `ort.webgpu.bundle.min.mjs`；`prepare-runtime.mjs` 复制该 bundle；wasm 仍用校验过的 16 MiB + 11.4 MiB 同源分片。重建后 `.next/static/media` 不再有 asyncify wasm（只余 IMG.LY 的 ~22 MiB jsep wasm）。

### 2. 线上 Worker chunk 缺失 COEP

- 部署 `dacc93b` 成功、512 模型与 runtime 可同源访问，但线上切换到本地 AI 即失败：`_next/static/chunks/772...js` 被 `net::ERR_BLOCKED_BY_RESPONSE` 拦截；响应无 `Cross-Origin-Embedder-Policy`。部署的 `_headers` 已含 `/_next/static/*` 规则，Cloudflare 也显示 `Parsed 2 valid header rules`。
- 修复（`1f02e90`）：在 `public/_headers` 增加更具体的 `/_next/static/chunks/*` 规则；`next.config.ts` 增加 `/_next/static/:path*` 的 COEP/CORP headers。重新部署后实测 chunk 响应：`Cross-Origin-Embedder-Policy: require-corp`、`Cross-Origin-Resource-Policy: same-origin`，cache-control 仍为 immutable。

### 3. Node / pnpm 一致性

- Cloudflare 初始使用 Node 20.12.1 + 默认 pnpm 8.7.1，日志出现 `Ignoring not compatible lockfile`（仓库 lockfile 为 v9）；随后 Vercel build 又重写/解析依赖。
- 添加 `packageManager: pnpm@9.15.9` 后，Node 20.12.1 下 Corepack 报 `URL.parse is not a function`，构建失败（`a43494c1…`）。
- 修复（`b478b9e`）：`.node-version` 改为 `22.24.0`，与 `package.json` engines (`22.x`) 对齐。该提交的 Cloudflare 部署成功。

## 新预览线上验证（部署 `9585fbc3…`）

- 默认 IMG.LY：成功，54.6 s；输出 768×512，alpha 均值 27.734（0–254），42.1% 完全透明。
- 本地 BiRefNet Lite 512：成功，97.9 s；输出 768×512，alpha 均值 37.287（0–254），74.4% 完全透明；无页面错误、请求失败或 COEP/Worker 错误。
- 本地 512 请求只走同源 `/models/...`、`/ort/...`；没有请求 huggingface/jsdelivr/unpkg 作为模型或运行库。
- 2K 线上重测未完成：首次下载 `birefnet-lite-2k...part-000.bin` 出现 `net::ERR_QUIC_PROTOCOL_ERROR`，应用按设计回退 Hugging Face，但 HF 请求也被中止；随后任务以“下载模型与运行库”阶段失败结束（232 s）。同一模型在本机生产环境与四模型回归均通过（见 `p2-prod-models.log`）。该失败属于本次测试浏览器的网络传输问题，资源本身 HEAD 请求为 200。

## 备注

- `https://ade8b7d0.remove-bg-5my.pages.dev` 是旧构建；分支别名和有部署哈希的新地址才是修复后版本。生产域名 `rmbg.hellokaton.me` 需合并后才会更新。
- 线上验证使用本机 Chrome 159 headless / CDP 9343（WebGPU 可用）；未在真实移动网络与多种 GPU 上重跑。
