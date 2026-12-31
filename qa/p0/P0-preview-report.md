# remove-bg PR #1 公网预览 P0 实测报告

- **被测预览**：https://ade8b7d0.remove-bg-5my.pages.dev
- **测试执行**：p0-qa（独立 QA，只写 `remove-bg/qa/p0`，未改动 src 或配置）
- **报告生成**：2026-12-31 12:42（Asia/Shanghai）
- **主测时间**：2026-12-31 12:33:43.030 – 12:35:46.586（Asia/Shanghai）= 04:33:43.030Z – 04:35:46.586Z
- **恢复专项**：2026-12-31 12:37:21.440 – 12:38:38.032（Asia/Shanghai）
- **总判定**：### ❌ P0 不通过 —— 默认 IMG.LY 链路通过；**BiRefNet 在公网预览上 100% 不可用（0 次进入模型下载）**

---

## 0. 结论摘要（先看这里）

1. **IMG.LY 主链路通过。** 冷启动首页 → 选 `og.png` → 等出下载按钮 → 下载：成功。主测一轮选图到出结果 **65,706 ms**（另两次独立冷上下文 38,186 ms / 41,684 ms，网络波动较大）。生成的 PNG 为 **3984×2442 RGBA**，下载文件 **3,252,744 B**，其 SHA-256 与页面右侧“处理后图片”blob **完全一致**；5 个下载件（跨轮次）SHA-256 全部相同。
2. **BiRefNet 是 P0 阻断：公网预览上点击后约 0.2–0.3 s 直接失败，从未下载模型。** 主测 4 次尝试、恢复专项 4 次尝试，全部在同一处失败：worker 脚本
   `https://ade8b7d0.remove-bg-5my.pages.dev/_next/static/chunks/672.2790422c4d25a88c.js` 被 Chrome 以
   **`net::ERR_BLOCKED_BY_RESPONSE` / `blockedReason = coep-frame-resource-needs-coep-header`** 拦截。
3. **根因是 COEP 响应头在预览静态资源上丢失，不是 HF 网络问题。** 预览 HTML 返回 `Cross-Origin-Embedder-Policy: require-corp` + `Cross-Origin-Opener-Policy: same-origin`（页面 `crossOriginIsolated=true`），但预览的 `/_next/static/chunks/*.js` **没有** COEP/COOP/CORP 头（ACAO 为 `*`）；而本地 Next dev（3100）的静态 JS chunk **带有** COEP/COOP。COEP 页面里的 dedicated worker 脚本响应缺少 COEP，被 Chrome 拦截。
4. **因此应用流程内 HF / jsDelivr / cas-bridge 请求数均为 0**：worker 脚本没加载，后面的 ORT bundle（chunk 654）、jsDelivr wasm、HF 模型 fetch 根本没有执行。98 MB 模型一次都没有下载。
5. **失败页面表现**：toast「`BiRefNet Lite FP16 处理失败，请重试或切换引擎`」+ 卡片「处理失败」+ 按钮「选择其他图片」；引擎仍停在 BiRefNet；无下载按钮。**重试必再次失败；换图后仍默认 BiRefNet 也会再次失败；切回 IMG.LY 则立即恢复（缓存结果，0 新模型请求）；先切 IMG.LY 再换图/重算可成功。**
6. **第二层 P0 风险（即使修好 COEP 仍在）**：本机/本网络 `huggingface.co` 被 DNS 污染、直连超时（Chrome 诊断 fetch **21,215 ms → `net::ERR_CONNECTION_TIMED_OUT`**；Node 10,735 ms 连接超时）。代码里模型 URL 直连 HF、**没有 hf-mirror 回退、没有 fetch 超时、没有模型下载进度**。而简单把 URL 换成 hf-mirror 也不行：浏览器内 `hf-mirror.com` fetch 因 **CORS（`MissingAllowOriginHeader`）** 0.49 s 失败；Node 侧它可 206 并 302 到 **`cas-bridge.xethub.hf.co`**。jsDelivr wasm 浏览器/Node 均可 206。
7. **设备侧 WebGPU 可用**：`navigator.gpu.requestAdapter()` 返回真，adapter 为 NVIDIA / ampere（WebGL2 识别为 RTX 3060 Ti），硬件 16 线程 / 32 GB。**BiRefNet 失败与 GPU/WebGPU 无关。**
8. **选图前零模型/运行时请求**：冷启动 16 个请求全部同源页面资源，HF/jsDelivr/cas-bridge/worker chunk 672/ORT chunk 654/staticimgly 全为 0；控制台 0 条、页面错误 0 条。
9. **“只用 IMG.LY 是否零模型请求”的准确回答**：对 **BiRefNet/HF/jsDelivr/cas-bridge/worker 672/ORT 654 为 0**；但 IMG.LY 自身会从 `staticimgly.com` 拉 **29 个请求、Content-Length 合计 95,803,758 B（约 91.4 MiB / 95.8 MB）**，这是它自己的模型/运行时，不是“零流量”。页面文案的“第一次使用要先下载识别模型”在默认 IMG.LY 下同样成立。

---

## 1. 环境、设备与时间

| 项目 | 实测值 |
|---|---|
| 执行时间（主测） | 2026-12-31 12:33:43.030 – 12:35:46.586 CST（04:33:43.030Z – 04:35:46.586Z），共 123.556 s |
| 执行时间（恢复专项） | 2026-12-31 12:37:21.440 – 12:38:38.032 CST，共 76.592 s |
| 浏览器 | **Google Chrome 159.0.8154.113**（headed，真实 Chrome；由 lead 在沙箱外启动，独立 userDataDir profile，`--no-proxy-server`，CDP `http://127.0.0.1:9333`） |
| 自动化 | `playwright-core@1.52.0` 的 `chromium.connectOverCDP()` + `browser.newContext()`；每轮独立 context；**测试脚本不启动/不关闭 Chrome** |
| 上下文 | 新 context，viewport **1440×900**，screen **1920×1080**，locale zh-CN，acceptDownloads；测试窗移出屏幕（left=-3000）避免 CUA 误点；页面仍为 visible/focused，截图正常 |
| UA | `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36` |
| 平台 | Windows（UA: Windows NT 10.0; Win64; x64）；Node v26.15.0（脚本运行环境） |
| CPU / 内存 | `hardwareConcurrency = 16`；`deviceMemory = 32` GB；maxTouchPoints 10 |
| 屏幕 / 窗口 | screen 1920×1080（available 1920×1080），inner 1440×900，outer 1456×988，DPR 1 |
| WebGPU | `'gpu' in navigator = true`；`requestAdapter()` **成功**；adapterInfo：vendor `nvidia`、architecture `ampere`；features 19 项（含 `shader-f16`）；preferredCanvasFormat `bgra8unorm`；maxTextureDimension2D 16384、maxBufferSize 2 GB；`forceFallbackAdapter` 在首轮返回 false（非必需） |
| WebGL2 | `ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Ti (0x00002489) Direct3D11 vs_5_0 ps_5_0, D3D11)` |
| 安全上下文 | `isSecureContext=true`，`crossOriginIsolated=true`，caches 可用 |
| 测试图片 | `remove-bg/public/og.png`：630,177 B，3984×2442，8-bit palette PNG；SHA-256 `e4e05f258c080a03017ab94adf49463118f17ba8fe8684fba67dec2a16b7fa45` |
| 模型对照 | 本地 `.cache/model_fp16.onnx`：**98,451,949 B**（与镜像 `Content-Range: bytes 0-1023/98451949` 一致），SHA-256 `cdcc278ab17011c8507c83f368935527a7cde826dec4dff7f3dc6e18474f4a81` |
| 网络 | 系统代理 127.0.0.1:22222 存在，但 Chrome 以 `--no-proxy-server` 直连；Node 直连。`huggingface.co` 被污染：12:11 解析到 `157.240.8.36`、12:28 解析到 `173.208.182.68` + IPv6 `2a03:2880:f117:83:face:b00c:0:25de`，两次均不可达 |

> 主测与恢复专项均为全新 context。首轮归档（`archive-run1/`）同为干净冷启动，用于交叉验证 IMG.LY 耗时与失败形态。

---

## 2. 测试方法与数据有效性

- **真实浏览器链路**：Chrome 为 lead 在沙箱外启动的共享实例（本会话沙箱内无法启动 Chrome：Mojo named pipe 被拒 0x5）；本脚本只 `connectOverCDP`，不 spawn/不 taskkill Chrome，结束时只关自己的 page/context。
- **冷启动**：`page.goto(preview, domcontentloaded)` → `load` → `networkidle` → 再静置 8 s 观察；确认此时无任何点击、引擎为 IMG.LY [pressed]。
- **网络证据**：Playwright `page.on('request'/'response'/'requestfinished'/'requestfailed'/'console'/'pageerror'/'download')` + 独立 CDP `Network.*` 事件（含 `errorText` / `blockedReason` / `corsErrorStatus`）。原始数据见 `network-requests.json`、`network-cdp.json`、`console.json`、`page-errors.json`。
- **UI 时间线**：页面内注入只读 MutationObserver + 捕获阶段 click 监听，记录加载态/取消按钮/toast/失败卡片/下载按钮的出现时刻；**不修改应用代码、不拦截/改写任何线上请求**。
- **下载一致性**：点击「下载结果」保存文件；同时 `fetch()` 页面右侧“处理后图片”的 blob 计算 SHA-256，对比下载文件 SHA-256、字节数、PNG IHDR 尺寸；Pillow 读取 alpha 分布。
- **数据有效性**：一次中间轮次（v2，12:29 左右）在冷启动静置期间被共享 Chrome 上的**外部 CUA 点击**把引擎切到 BiRefNet，选图瞬间即失败，该轮全部作废（其截图已删除，未用于本报告）。最终 v3 使用 lead 协调的 2 分钟无输入窗口 + 测试窗口移出屏幕，并在选图前断言“0 次点击事件且引擎=IMG.LY”通过（`interference:clear`）。`archive-run1/` 为更早的干净冷启动轮，用于交叉验证。
- **恢复专项**：因 v3 的等待函数会把“上一轮残留 toast”误判成新的失败，v3 的 `recovery.r1_switchback_imgly.outcome` / `r3b_imgly_recovery.outcome` 字段不可直接采信；恢复结论以同轮的真实 DOM 状态/UI 事件/下载哈希 + 独立的 `p0-recovery-qa.mjs`（每次失败后显式等 toast 消失再操作、优先判成功）为准。详见 §7 与 §10。

---

## 3. 步骤 1：首次加载首页（冷启动）

**结果：通过，且选图前零模型/运行时请求。**

- HTTP **200**；DOMContentLoaded @1,136 ms；load @1,917 ms；之后静置 8 s 无新请求。
- 请求总数 **16**，全部为同源页面资源，全部 200；无 HF / jsDelivr / cas-bridge / worker chunk 672 / ORT chunk 654 / staticimgly 请求。
- 控制台：选图前 **0 条**（`console.json` 最早一条在 10,918 ms，已是选图后 IMG.LY 的日志）；`pageerror` **0**；dialog **0**。
- 页面状态：引擎 **IMG.LY [pressed]**、BiRefNet 未选中；上传区「选择图片 / 或拖放图片至此处」；提示「切换引擎可用同一张图片对比效果」。截图：`screenshots/01-home-cold.png`。

### 3.1 冷启动 16 个请求（全部 200）

| # | 请求（同源，省略域名） | 类型 | 状态 | 开始(ms) | 耗时(ms) | 大小(B) |
|---|---|---|---|---|---|---|
| 1 | `/` | document | 200 | 146 | 778 | — |
| 2 | `/_next/static/media/22a5144ee8d83bca-s.p.woff2` | font | 200 | 938 | 250 | 29,288 |
| 3 | `/_next/static/media/780e62dd06e3be92-s.p.ttf` | font | 200 | 938 | 960 | — |
| 4 | `/_next/static/media/7d4881bb7e1bf84d-s.p.woff2` | font | 200 | 939 | 923 | 23,108 |
| 5 | `/_next/static/css/13f5159a2f95aa34.css` | stylesheet | 200 | 939 | 170 | — |
| 6 | `/_next/static/chunks/webpack-f82bad7562196fdb.js` | script | 200 | 939 | 921 | — |
| 7 | `/_next/static/chunks/4260f46d-83db15b8f45f3339.js` | script | 200 | 939 | 925 | — |
| 8 | `/_next/static/chunks/647-540f80a5ce6abb3c.js` | script | 200 | 939 | 932 | — |
| 9 | `/_next/static/chunks/main-app-4171c93e8a551660.js` | script | 200 | 939 | 934 | — |
| 10 | `/_next/static/chunks/506-a84d75e934b6d222.js` | script | 200 | 940 | 964 | — |
| 11 | `/_next/static/chunks/811-0c9028f9c4155fae.js` | script | 200 | 940 | 965 | — |
| 12 | `/_next/static/chunks/app/layout-1cef639e8e238202.js` | script | 200 | 940 | 966 | — |
| 13 | `/_next/static/chunks/a4d253b2-e273ef518ec3f7e7.js` | script | 200 | 940 | 966 | — |
| 14 | `/_next/static/chunks/234-ba798e159233ccc6.js` | script | 200 | 940 | 966 | — |
| 15 | `/_next/static/chunks/app/page-b406ba26998e30d2.js` | script | 200 | 940 | 967 | — |
| 16 | `/_next/image?url=%2Ficon.png&w=32&q=75` | image | 200 | 1,221 | 683 | 90,654 |

> 无 Content-Length 的多为压缩/分块响应，属正常。完整明细：`network-requests.json`（`ms < 10775`）。

### 3.2 选图前模型/运行时请求计数

| huggingface.co | cdn.jsdelivr.net | cas-bridge/xethub | staticimgly.com | worker 672 | ORT chunk 654 |
|---|---|---|---|---|---|
| **0** | **0** | **0** | **0** | **0** | **0** |

---

## 4. 步骤 2：默认 IMG.LY 处理 og.png

**结果：成功。**

| 指标 | 值 |
|---|---|
| 选图 | `filechooser`（真实点击「选择图片」→ 选 `remove-bg/public/og.png`） |
| 选图 → 出结果（主测） | **65,706 ms**（约 65.7 s） |
| 交叉观测（干净冷上下文/轮次） | 38,186 ms（archive 轮）、41,684 ms（恢复专项基线） |
| 成功后页面 | 文案「左侧 原图 · 右侧及下载 IMG.LY」；显示对比滑块 + 「选择其他图片」+「下载结果」；引擎 IMG.LY；无 toast |
| 处理结果 | 显示 `blob:` PNG，natural 3984×2442，complete=true |
| 下载按钮 | 出现并可点击；`download.failure() = null` |

### 4.1 网络：全部是 IMG.LY 自身资源

| 主机 | 请求数 | 状态 | 说明 |
|---|---|---|---|
| `staticimgly.com`（`/@imgly/background-removal-data/1.7.0/dist/`） | **29** | 全部 **200** | 22 × 4,194,304 B 分片；1 × 3,431,207 B（wasm）；1 × 72,324 B；1 × 25,539 B；4 个无 Content-Length（`resources.json` 等） |
| 合计可计字节 | 25 个有 Content-Length | — | **95,803,758 B ≈ 91.4 MiB / 95.8 MB**（实际略高，4 个无长度） |
| `blob:`（IMG.LY 内部 worker/资源） | 21 | — | 非外部请求 |
| `huggingface.co` / `cdn.jsdelivr.net` / `cas-bridge` / worker 672 / ORT 654 | **0** | — | 只使用 IMG.LY 时完全不触碰 BiRefNet/第三方运行时 |

### 4.2 时间线（主测，ms 为相对脚本启动）

| 时刻 | 事件 |
|---|---|
| 10,919 | 选图完成；引擎 IMG.LY；出现「移除背景中...」 |
| 10,918–10,919 | 控制台 `Config` + `Loading model... isnet_fp16`；`resources.json` 200 |
| 11,596–11,598 | 首批模型分片（4 MiB）+ 72,324 B 文件开始 |
| 18,585 → 20,948 | `fetch:/models/isnet_fp16` 5% → 10% |
| 54,393 / 56,595 | 模型 fetch 90% / **100%** |
| 57,468–57,902 | 第二个 `resources.json`、最后 4 MiB 分片、`3,431,207 B wasm` |
| 61,119 / 61,601 | ORT wasm fetch 100% / mjs 100% |
| 62,390 → 76,577 | compute：decode 0% → inference 25% → mask 50% → encode 100% |
| **76,625** | 判定成功：出现「下载结果」与「右侧及下载 IMG.LY」（选图后 65,706 ms） |

### 4.3 下载与右侧结果一致性

| 检查 | 结果 |
|---|---|
| 建议文件名 | `bg-removed-imgly-og.png.png`（注意 **.png.png**，见 P2） |
| 保存文件 | `downloads/imgly-bg-removed-imgly-og.png.png`，**3,252,744 B** |
| 下载 SHA-256 | `241e1551c833e3c54fa5a0200ab260b82e5fbdfcc5fac253c81a5cd3349ee5da` |
| 右侧「处理后图片」blob | 3,252,744 B，SHA-256 **完全一致**；`contentType: image/png` |
| 尺寸 | 下载 IHDR 3984×2442；右侧 `naturalWidth/Height` 3984×2442 → 一致 |
| PNG IHDR | 3984×2442，bit depth 8，**color type 6（RGBA）**，interlace 0 |
| 跨轮次样本 | 5 个下载文件（主测 2 次 + 恢复专项 3 次）SHA-256 **全部相同** |
| Pillow alpha | min 0 / max 254；alpha=0 占 **33.27%**、0<alpha<255 占 **66.73%**、alpha>128 占 **8.90%**、alpha=255 为 0；bbox 覆盖整幅；非空图 |
| 截图 | `screenshots/02-imgly-result.png`、`screenshots/recovery-01-imgly-baseline.png` |

> 观察：IMG.LY 输出的 alpha 最大值为 254（没有完全不透明像素），主体靠半透明 alpha 呈现，视觉上正常；仅记录，不判定为缺陷。

---

## 5. 步骤 3：BiRefNet Lite FP16（P0 失败）

### 5.1 结果

**点击后约 0.2–0.3 s 失败，未下载任何模型，未产生结果。**

- 第一次点击：UI 点击事件后约 **5 ms** 出现加载态（spinner + 「取消处理」），约 **223 ms** 后同时出现 toast 与「处理失败」卡片（见 §5.3）。
- 失败时页面明确呈现：
  - toast：`BiRefNet Lite FP16 处理失败，请重试或切换引擎`
  - 卡片标题：`处理失败`；按钮：`选择其他图片`
  - 引擎仍为 **BiRefNet Lite FP16 [pressed]**；无「下载结果」；「取消处理」已消失
- 网络：只发出 1 个请求（worker 脚本 chunk 672），被浏览器拦截；**HF 0 / jsDelivr 0 / cas-bridge 0 / ORT chunk 654 0**。
- 页面错误：`pageerror` 0；控制台 1 条 error（page 侧 `worker.onerror` 打印），原文见 §5.4。
- 没有卡在 loading：明确失败。主测首次失败检测 187 ms、恢复专项首次失败 275 ms（均从点击返回算起）；重试时 UI 上已有失败态，检测为毫秒级。

### 5.2 网络请求与失败原因（主测第 1 次）

| 项目 | 值 |
|---|---|
| 请求 | `GET https://ade8b7d0.remove-bg-5my.pages.dev/_next/static/chunks/672.2790422c4d25a88c.js`（worker 脚本，`resourceType: script`） |
| 发起 / 失败时刻 | 78,329 ms / 78,533 ms（**204 ms**） |
| Playwright requestfailed | **`net::ERR_BLOCKED_BY_RESPONSE`** |
| CDP `Network.loadingFailed` | `errorText: net::ERR_BLOCKED_BY_RESPONSE`；**`blockedReason: coep-frame-resource-needs-coep-header`**；`canceled: false`；无 HTTP status（响应未被接受） |
| HF / jsDelivr / cas-bridge | 0 / 0 / 0 |
| 模型/运行时请求 | 0（chunk 654、jsDelivr wasm、模型 fetch 均未执行） |
| 实际下载字节 | 0（未到模型下载） |

**所有尝试（主测 + 恢复专项）均复现同一拦截：**

| 轮次 | 场景 | chunk 672 请求(ms) | 失败(ms) | 结果 |
|---|---|---|---|---|
| 主测 | 首次点击 BiRefNet | 78,329 | 78,533（ERR_BLOCKED_BY_RESPONSE） | 失败 |
| 主测 | 切回 IMG.LY 后再点 BiRefNet（重试） | 81,071 | 81,072 | 失败 |
| 主测 | 失败后「选择其他图片」重选 og.png（引擎仍 BiRefNet） | 82,437 | 82,438 | 失败 |
| 主测 | 自动点「取消处理」测试 | 97,928 | 97,930 | 仍被拦截（UI 回 IMG.LY） |
| 恢复专项 | 首次点击 / 重试 / 重选 / 取消测试 | 44,681 / 49,816 / 54,866 / 74,004 | 44,865 / 49,817 / 54,867 / 74,005 | 全部 `coep-frame-resource-needs-coep-header` |

> 合计 8/8 次尝试在 worker 脚本加载阶段被拦截；`workerChunk672` 总计 4（主测）/ 4（恢复专项）。**从未进入 `predict()` 的 `fetch(model)`。**

### 5.3 精确 UI 时间线（主测首次点击，相对点击监听时刻）

| 偏移 | 事件 |
|---|---|
| 0 ms | click `BiRefNet Lite FP16` |
| +5 ms | 页面出现「取消处理」+「移除背景中...」；引擎 BiRefNet [pressed] |
| +223 ms | toast「BiRefNet Lite FP16 处理失败，请重试或切换引擎」+ h3「处理失败」同时出现；取消按钮消失 |
| 之后 | 停留失败卡片，直到主动操作 |

截图：`screenshots/03-after-click-birefnet.png`、`04-birefnet-failure.png`、`04b-birefnet-failure-settled.png`、`recovery-02-birefnet-failure.png`。

### 5.4 失败原文（原样）

**页面 toast：**
```
BiRefNet Lite FP16 处理失败，请重试或切换引擎
```
**页面卡片标题：**
```
处理失败
```
**Playwright page console 捕获的唯一 error（`console.json`，78,534 ms）：**
```
Error
    at l.onerror (https://ade8b7d0.remove-bg-5my.pages.dev/_next/static/chunks/app/page-b406ba26998e30d2.js:1:76487)
```
**CDP 网络层（`network-cdp.json`）：**
```
url:           https://ade8b7d0.remove-bg-5my.pages.dev/_next/static/chunks/672.2790422c4d25a88c.js
errorText:     net::ERR_BLOCKED_BY_RESPONSE
blockedReason: coep-frame-resource-needs-coep-header
canceled:      false
```
> 说明：worker 脚本从未执行，因此没有 worker 内 `console.error`（没有 `Worker` target）；`runBiRefNet` 的 `worker.onerror` 抛出空 message 的 Error，页面 `console.error(error)` 打印出上面栈，同时 `toast.error` 显示通用文案。CDP 的 `ERR_BLOCKED_BY_RESPONSE` 是否以额外一条 DevTools 网络错误显示不在本次 page console 捕获范围内（未捕获到），以 CDP 为准。

### 5.5 根因：静态 worker 脚本缺少 COEP 头（非 HF、非 GPU、非逻辑异常）

**同一时刻的响应头对比（`header-evidence.json`，Node 直连抓取；浏览器行为与 CDP 一致）：**

| 资源 | HTTP | `Cross-Origin-Embedder-Policy` | `Cross-Origin-Opener-Policy` | `Cross-Origin-Resource-Policy` | `Access-Control-Allow-Origin` | Content-Type |
|---|---|---|---|---|---|---|
| 预览 `/`（HTML） | 200 | **require-corp** | **same-origin** | (无) | `*` | text/html; charset=utf-8 |
| 预览 `/_next/static/chunks/672.2790422c4d25a88c.js`（worker） | 200 | **(无)** | **(无)** | **(无)** | `*` | application/javascript |
| 预览 `/_next/static/chunks/9eb58d66.44efb8a92e708dea.js`（ORT bundle） | 200 | **(无)** | **(无)** | **(无)** | `*` | application/javascript |
| 预览 `/_next/static/chunks/app/page-b406ba26998e30d2.js` | 200 | **(无)** | **(无)** | **(无)** | `*` | application/javascript |
| **本地 Next dev** `http://127.0.0.1:3100/` | 200 | **require-corp** | **same-origin** | (无) | (无) | text/html; charset=utf-8 |
| **本地 Next dev** `http://127.0.0.1:3100/_next/static/chunks/webpack.js?...` | 200 | **require-corp** | **same-origin** | (无) | (无) | application/javascript; charset=UTF-8 |

- `next.config.ts` 的 `headers()` 对 `/(.*)` 设置了 `COOP: same-origin` 与 `COEP: require-corp`；**本地 Next dev 对静态 JS 也生效**（上表最后一行），所以本地 worker 能加载。
- 预览由 Cloudflare 托管：HTML 路由带上了 COEP/COOP，但 **`/_next/static/*` 由 CDN 直接返回，丢失了这两个头**。ACAO `*` 虽然有，但对“COEP 页面创建 dedicated worker”无效；Chrome 明确需要 worker 脚本响应自身带 COEP（`coep-frame-resource-needs-coep-header`）。
- 结论：这是**部署层响应头传播问题**，触发条件正是“HTML 是 cross-origin isolated（COEP require-corp） + worker 脚本响应缺 COEP”。不是 HF 被墙（代码压根没到 fetch 模型）、不是 WebGPU（WebGPU 可用）、不是 Worker 代码逻辑异常。

**静态构建核对：** 已下载的线上 worker chunk（`deploy/worker-672.js`）与仓库 `src/lib/birefnet.worker.ts` 一致：模型 URL 直连 `https://huggingface.co/shozebDev/birefnet-lite-512-onnx/resolve/a1ef059c89d8982b4b5f801915024d8e2d55ea87/onnx/model_fp16.onnx`；`ort.env.wasm.wasmPaths = https://cdn.jsdelivr.net/npm/onnxruntime-web@1.21.0-dev.20250206-d981b153d3/dist/`；无 hf-mirror、无代理/cas-bridge、无 fetch 超时、无进度回调。**构建产物中不存在 cas-bridge 或代理层**。

### 5.6 直接网络诊断（QA 脚本在应用流程结束后主动发起，非应用请求）

| 目标 | 环境 | 结果 | 耗时 | 原始信息 |
|---|---|---|---|---|
| HF 模型 URL | **Chrome 页面 fetch** | ❌ | **21,215 ms** | `TypeError: Failed to fetch`；CDP `net::ERR_CONNECTION_TIMED_OUT`；console `Failed to load resource: net::ERR_CONNECTION_TIMED_OUT`；`abortedByTest=false` |
| HF 模型 URL | Node 直连 | ❌ | 10,735 ms | `TypeError: fetch failed`；cause `UND_ERR_CONNECT_TIMEOUT`：`Connect Timeout Error (attempted addresses: 173.208.182.68:443, 2a03:2880:f117:83:face:b00c:0:25de:443, timeout: 10000ms)` |
| HF 模型 URL | DNS | 污染 | 14 ms | A `173.208.182.68`（另一时刻为 `157.240.8.36`）+ AAAA `2a03:2880:f117:...`；均为 Facebook 网段，非 HF |
| `hf-mirror.com` 同路径 | **Chrome 页面 fetch**（Range） | ❌ | **488 ms** | `TypeError: Failed to fetch`；CDP `net::ERR_FAILED`，`corsErrorStatus: { corsError: "MissingAllowOriginHeader" }`；console：`Access to fetch at 'https://hf-mirror.com/.../model_fp16.onnx' from origin 'https://ade8b7d0.remove-bg-5my.pages.dev' has been blocked by CORS policy: No 'Access-Control-Allow-Origin' header is present on the requested resource.` |
| `hf-mirror.com` 同路径 | Node（Range 0-1023） | ✅ 206 | 1,645 ms | `Content-Range: bytes 0-1023/98451949`；302→**`cas-bridge.xethub.hf.co`**（Xet CAS 签名 URL），再 206 |
| `cdn.jsdelivr.net/.../ort-wasm-simd-threaded.jsep.wasm` | **Chrome 页面 fetch**（Range） | ✅ **206** | **192 ms** | 1,024 B；`Content-Range: bytes 0-1023/23013109`；ACAO `*`；wasm magic `00 61 73 6d 01 00 00 00` |
| 同上 | Node（Range） | ✅ 206 | 3,616 ms | `bytes 0-1023/23013109`，application/wasm |

**解读：**
- **应用内**这些请求一次都没有发生（0 HF / 0 jsDelivr / 0 cas-bridge）。
- 若修好 COEP，本机网络下 **HF 主站仍会 21 s 超时**；简单替换成 `hf-mirror.com` 在浏览器内会因 **CORS** 失败（Node 才可通，且 302 到 cas-bridge）；需要**支持 CORS（+ Range）的镜像/代理，或最稳妥：把 98.45 MB 模型自托管到同源**（顺带规避 CORS 与 DNS 污染），并加 fetch 超时、重试、下载进度。
- jsDelivr 在本环境可用；但 ORT wasm 23,013,109 B（约 21.9 MiB）会增加冷启动体积，也可考虑同源自托管。
- 任务提到的 **cas-bridge**：应用流程 0 次。它是 HF LFS 的最终重定向目标（Node 侧 hf-mirror 的 302 目标即 `cas-bridge.xethub.hf.co`）；若 HF 可达，直连 URL 也会 302 到该类 CDN。本次因为 HF 不可达/worker 未加载，从未发出。

---

## 6. 步骤 4：设备 / WebGPU 可用性

见 §1 表。要点：

- UA：`Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36`
- 屏幕 1920×1080，viewport 1440×900，DPR 1；`hardwareConcurrency=16`、`deviceMemory=32`。
- `navigator.gpu` 存在；`requestAdapter()` 返回 **非空 adapter**（NVIDIA / ampere）；`getPreferredCanvasFormat()=bgra8unorm`；adapter 19 个 features（含 shader-f16、subgroups、timestamp-query）。
- WebGL2：NVIDIA GeForce RTX 3060 Ti（ANGLE D3D11）。
- `crossOriginIsolated=true`（COOP/COEP 生效），理论可启用多线程 wasm（应用代码 `numThreads = min(hardwareConcurrency, 4)`）。
- 结论：**环境具备 WebGPU，BiRefNet 的“优先 WebGPU”路径有硬件条件；失败与 GPU 无关。**（首轮 `forceFallbackAdapter` 返回 false 并打印 `No available adapters.`，系探针自身行为；主测不再调用 fallback，控制台无该警告。）

---

## 7. 步骤 5：复查（零模型请求 / 取消 / 重试 / 换图）

> 恢复专项（`recovery-evidence.json`）为无歧义数据源；主测（`p0-evidence.json`）交叉印证。

| 场景 | 操作 | 实测结果 | 证据 |
|---|---|---|---|
| **只 IMG.LY 是否零模型请求** | 冷启动 + IMG.LY 处理全程 | 对 **HF / jsDelivr / cas-bridge / worker 672 / ORT 654 = 0**；但 IMG.LY 自身 **29 个 staticimgly 请求 / ≥95.8 MB** | §3.2、§4.1；`network-requests.json` |
| **失败后切回 IMG.LY** | 失败卡片下点「IMG.LY」 | 立即（恢复专项 **3 ms**）显示缓存的 IMG.LY 结果；下载可用且 SHA 与基线一致；期间仅 `blob:` 内部资源，无新模型/运行时请求（主测 R1 记录：仅 2 个 blob 请求）；旧 toast 可能仍在屏幕上短暂停留 | `screenshots/05-switchback-imgly.png`、`recovery-03-switchback.png`；主测 `recovery.r1_switchback_imgly.requestsSinceClick` |
| **失败后重试 BiRefNet** | 结果页再点 BiRefNet | 再次点击仍 0.2–0.3 s 失败；worker 672 再次 `ERR_BLOCKED_BY_RESPONSE`；出现新 toast；重试永远不能成功 | 主测 R2（81,071→81,072）；恢复专项 retry（49,816→49,817） |
| **失败后换图** | 「选择其他图片」→ 重选 `og.png`（引擎仍是 BiRefNet） | 正常回到上传区；重选后**自动再次走 BiRefNet 并立即失败**（chunk 672 再次被拦截）；页面仍停在 BiRefNet 失败卡片。要恢复必须显式点「IMG.LY」 | 主测 R3a（82,437→82,438；uploader=true）；恢复专项 reselect（54,866→54,867；uploader=true） |
| **切 IMG.LY 后重算/下载** | 失败状态下点「IMG.LY」（同一张已选图，结果已被清空） | 自动用 IMG.LY 重算并成功：主测约 14.7 s（82,689 出现 decode 0% → 97,419 encode 100% → 97,422 出现下载按钮/进入结果态）；恢复专项 **14,076 ms**，且该次重算**无新的 staticimgly 请求**（走内存缓存）；下载 SHA 与基线一致 | 主测 `recovery.r3b_imgly_recovery.state`、`ui-events.json`；恢复专项 `recover_imgly`（download hashMatch=true）；`screenshots/recovery-07-imgly-success.png` |
| **取消处理** | 结果页点 BiRefNet 后自动点「取消处理」（MutationObserver） | 取消按钮在点击后 **2 ms** 出现并被点击；**3 ms 内** UI 回到 IMG.LY 缓存结果（pressed=IMG.LY、有下载按钮），**无 toast、无失败卡片**；但 worker chunk 请求仍被发出并拦截（取消无法避免该请求，只是终止流程） | 恢复专项 cancel（点击 BiRefNet → +2 ms 出现取消按钮并自动点击 → +5 ms 回到 IMG.LY 结果；墙钟 1915444→1915446→1915449）；主测 R4 `uiEvents`（click 1720957 → +2 ms cancel 可见 → +3 ms 自动点击取消 → +5 ms 回结果）；`recovery-08-cancel.png` |
| **取消按钮的实际可用性** | 人工视角 | 当前预览失败只需 ~0.2 s，取消按钮存在窗口约 180–230 ms，**人工基本无法点到**；它的存在对当前坏链路没有实际意义。修复模型下载后该按钮才真正有价值（代码上 abort→terminate worker 生效） | §5.3、§7 上两行 |
| **页面 JS 崩溃** | 全程 | `pageerror` **0**；`dialogs` 0；仅预期内的 console error（worker.onerror ×3 主测 / ×3 恢复、诊断 fetch ×3） | `page-errors.json`、`console.json` |

**关键体验问题（P1/P0 相关）：**
- toast 写「请重试或切换引擎」，但当前预览**重试必败**；错误卡片只提供「选择其他图片」，没有「切换到 IMG.LY」的直接 CTA。
- 失败后点「选择其他图片」再选图，**引擎仍停在 BiRefNet**，会静默重试坏掉的引擎并再次失败；用户若不注意顶部引擎切换，会反复失败。

---

## 8. P0/P1 风险清单与修复建议

| 级别 | 编号 | 问题 | 证据 | 影响 | 建议 |
|---|---|---|---|---|---|
| **P0** | P0-1 | 公网预览静态 worker 脚本缺少 COEP（HTML 有 COEP/COOP，静态 chunk 无），Chrome 以 `coep-frame-resource-needs-coep-header` 拦截 BiRefNet worker | §5.2/§5.5；8/8 次尝试失败；预览 chunk 头 vs 本地 dev 头 | **BiRefNet 100% 不可用**；用户看到「处理失败」，98 MB 模型永远不会开始下载 | 在部署层为 `/_next/static/*`（至少 worker chunk）补齐与 HTML 相同的响应头：`Cross-Origin-Embedder-Policy: require-corp` + `Cross-Origin-Opener-Policy: same-origin`（Cloudflare Pages 可用 `_headers` 或等价 CDN 响应头规则；本项目本地 Next 已对全部路由生效）。可选再加 `Cross-Origin-Resource-Policy: same-origin`。发布后用 `curl -I` 验证 chunk 带 COEP，并用本脚本复测。**不要只依赖 COOP/COEP 加在 HTML。** 若改为删除 COEP/COOP（让页面不 cross-origin isolate），worker 也可加载，但会失去多线程 wasm（`numThreads` 变 1），需权衡。 |
| **P0** | P0-2 | 模型 URL 直连被污染的 `huggingface.co`；无镜像/回退/超时/进度；即便修好 COEP，本机网络仍会在 21 s 超时；直接换 `hf-mirror.com` 浏览器 CORS 失败 | §5.6；Chrome 21,215 ms `ERR_CONNECTION_TIMED_OUT`；Node 10,735 ms；mirror CORS `MissingAllowOriginHeader`；模型 98,451,949 B | 修好 P0-1 后 BiRefNet 在本网络仍大概率不可用；对国内用户是常态性风险；冷下载 98 MB 无进度/无超时 | **首选同源自托管模型**（与页面同源，规避 DNS/CORS/COEP；可用 Cloudflare R2/Pages 静态或代理），并确认响应带 COEP（若保留 COEP 方案）；或提供**支持 CORS + Range 的镜像/HA 代理**并做 fallback；加 fetch 超时（如 60 s）、重试、进度/cancel；验证 98.45 MB 下载与 session 创建成功 |
| **P1** | P1-1 | 失败恢复路径差：错误卡片无切换引擎 CTA；重试必败仍提示重试；换图后沿用失败引擎 | §7 | 用户反复失败，误判整体不可用；客服成本 | 错误卡片增加「用 IMG.LY 重试」按钮/自动 fallback；换图时如果上轮引擎失败，提示或回退到 IMG.LY；toast 按错误类型给具体原因 |
| **P1** | P1-2 | IMG.LY 首次处理也要拉 ≥95.8 MB 静态资源，冷启动 38–66 s，仅 spinner 无进度/无预估 | §4；主测 65.7 s；两次 38.2/41.7 s | 默认链路首次体验慢，移动网络更差；页面“第一次要下载模型”文案未给大小/进度 | 给出进度/阶段提示或缓存提示；评估静态资源 CDN 与缓存策略（响应内容哈希分片 + immutable）；可预取或压缩；至少在 UI 显示进度 |
| **P2** | P2-1 | 下载文件名重复后缀：`bg-removed-imgly-og.png.png` | §4.3 | 轻微观感问题 | `download` 属性去掉重复 `.png`（如 fileName 去扩展名或只加一次后缀） |
| **观察** | O-1 | IMG.LY 输出 alpha max=254（无 255 完全不透明），66.73% 像素为半透明 | §4.3 Pillow | 视觉正常；若产品要求完全不透明主体可再评估 | 记录即可；非阻断 |
| **观察** | O-2 | 任务提到的 cas-bridge 在应用流程为 0 请求 | §5.2/§5.6 | 因为 HF 未达；若后续直连 HF，resolve 会 302 到 `cas-bridge.xethub.hf.co`，需评估其 CORS 与国内可达性 | 修复 P0 后把 HF/cas-bridge/jsDelivr 全部纳入复测 |
| **观察** | O-3 | 下方静态 ORT 媒体文件 `/_next/static/media/ort-wasm-simd-threaded.jsep.*.wasm` 被打进产物，但运行时 wasmPaths 指向 jsDelivr | `deploy/worker-672.js` | 构建体积冗余；当前不触发 | 可后续清理；若改为同源 wasm 可复用 |

**验收建议：** 在 P0-1/P0-2 修复并重新部署后，至少复测：① 预览 chunk 672 响应头含 COEP；② 点 BiRefNet 后 worker 真正执行，记录 HF/镜像 + jsDelivr（或同源）请求与 HTTP 状态；③ 98.45 MB 模型下载/超时/进度表现；④ 成功出图则验证尺寸/下载哈希，失败则给出明确原因且可取消/切回/换图；⑤ 仅 IMG.LY 时确认仍零 HF/jsDelivr/worker 请求。

---

## 9. 复现方式

需要先由具备权限的会话在沙箱外启动共享 Chrome（本次由 lead 启动，独立 profile、`--remote-debugging-port=9333`、`--no-proxy-server`，并保持运行）。**下列脚本只 connectOverCDP，不启动、不 taskkill、不关闭 Chrome**；会创建并关闭自己的 context，并把自己的测试窗移到屏幕外（left=-3000）。

```powershell
# 主测：冷启动 + IMG.LY + BiRefNet + 恢复 + Chrome 内诊断（约 2 分钟）
node remove-bg/qa/p0/p0-preview-qa.mjs

# 恢复专项（约 80 秒）
node remove-bg/qa/p0/p0-recovery-qa.mjs

# Node 侧 DNS / HF / 镜像 / jsDelivr / 本地 dev 响应头
node remove-bg/qa/p0/p0-node-diagnostics.mjs
node remove-bg/qa/p0/header-evidence.mjs

# 下载 PNG 的 IHDR/alpha 分析（Pillow）
& '<bundled python>' remove-bg/qa/p0/analyze_png.py

# 线上构建产物静态核对（worker URL / 模型 URL / 是否含 cas-bridge）
node remove-bg/qa/p0/fetch-deploy.mjs
```

环境变量：`P0_CDP`（默认 `http://127.0.0.1:9333`）、`P0_URL`（默认被测预览）、`P0_OUTCOME_TIMEOUT`（默认 240000 ms；本轮 BiRefNet 实际 ~0.2 s 即失败，未用到超时）。

---

## 10. 证据文件索引（均在 `remove-bg/qa/p0/`）

### 10.1 核心数据

| 文件 | 内容 |
|---|---|
| `p0-evidence.json` | 主测（v3）总证据：meta、step1/2/3、设备、恢复、诊断、UI 时间线、失败原文 |
| `recovery-evidence.json` | 恢复专项无歧义证据（切回 / 重试 / 换图 / 重算 / 取消；含下载哈希） |
| `network-requests.json` / `network-cdp.json` | 主测全部 Playwright 请求与 CDP 网络事件（含 blockedReason / errorText / corsErrorStatus / headers） |
| `console.json` / `page-errors.json` / `dialogs.json` | 页面控制台、pageerror、dialog 原始记录（主测） |
| `timeline.json` / `ui-events.json` | 主测脚本阶段时间线与页面 DOM 状态/点击事件 |
| `device.json` | UA、屏幕、CPU、WebGPU/WebGL 明细 |
| `browser-diagnostics.json` / `node-diagnostics.json` | Chrome 内 / Node 侧 HF、hf-mirror、jsDelivr 诊断原始结果与请求记录 |
| `header-evidence.json` | 预览 HTML/静态 chunk 与本地 dev 的 COEP/COOP/CORP/ACAO 响应头原文 |
| `png-analysis.json` | 5 个下载 PNG 的尺寸/RGBA/alpha 统计/SHA-256 |
| `recovery-requests.json` / `recovery-timeline.json` | 恢复专项请求与时间线 |
| `run.log` / `recovery-run.log` | 两次运行的原始控制台日志 |
| `archive-run1/` | 早先干净冷启动轮（12:21–12:24）的 JSON 证据与日志，已不含重复截图/下载件 |
| `deploy/worker-672.js` 等 | 线上 worker/ORT/页面 chunk 静态核对文件 |

### 10.2 截图（`screenshots/`）

| 文件 | 内容 |
|---|---|
| `01-home-cold.png` | 冷启动首页：IMG.LY 选中、未选图、无模型请求 |
| `02-imgly-result.png` | IMG.LY 成功结果与下载按钮 |
| `03-after-click-birefnet.png` | 点击 BiRefNet 后瞬间（加载/失败过渡） |
| `04-birefnet-failure.png` | 失败 toast + 处理失败卡片（toast 仍可见） |
| `04b-birefnet-failure-settled.png` | toast 消失后的失败卡片，引擎仍 BiRefNet |
| `05-switchback-imgly.png` | 失败后切回 IMG.LY：缓存结果立即出现、下载按钮可用（旧 toast 尚在） |
| `06-birefnet-retry-failure.png` | 重试 BiRefNet 再次失败 |
| `07-uploader-after-failure.png` | 失败后「选择其他图片」回到上传区 |
| `08-reselect-birefnet-failure.png` | 重选 og.png 后仍走 BiRefNet 并失败 |
| `09-imgly-recovered.png` | 失败后切 IMG.LY 的重算加载态（脚本误判时截取；成功态见 recovery-07） |
| `10-cancel-test.png` | 自动取消测试后停在 IMG.LY 缓存结果、无 toast |
| `recovery-01` ~ `recovery-08` | 恢复专项：基线成功、失败、切回、重试失败、上传区、重选失败、IMG.LY 重算成功、取消后结果 |

### 10.3 下载件（`downloads/`）

- `imgly-bg-removed-imgly-og.png.png`（主测）
- `imgly-switchback-bg-removed-imgly-og.png.png`（主测切回下载）
- `recovery-baseline-bg-removed-imgly-og.png.png`
- `recovery-switchback-bg-removed-imgly-og.png.png`
- `recovery-imgly-again-bg-removed-imgly-og.png.png`
- 全部 3,252,744 B，SHA-256 `241e1551c833e3c54fa5a0200ab260b82e5fbdfcc5fac253c81a5cd3349ee5da`

### 10.4 脚本

- `p0-preview-qa.mjs`（主流程 + 诊断；v3 最终版）
- `p0-recovery-qa.mjs`（恢复专项；修复了 stale-toast 误判）
- `p0-node-diagnostics.mjs`、`header-evidence.mjs`、`fetch-deploy.mjs`、`analyze_png.py`

### 10.5 已知脚本/数据注意事项（透明披露）

1. 主测 v3 的 `recovery.r1_switchback_imgly.outcome = "failure"`、`recovery.r3b_imgly_recovery.outcome = "failure"` 是等待函数把**上一轮残留 toast** 误判为新失败的脚本问题；同轮后续真实状态/UI 事件/下载哈希与恢复专项均证明实际是成功（见 §7）。`p0-recovery-qa.mjs` 已修正（等 toast 消失、优先判成功、grace）。
2. `p0-evidence.json.step1.consoleCount` 原先生成时误用了收尾的全局计数 47；已按时间窗更正为 **0**（并在字段旁加说明；`console.json` 原始数据未动，最早一条在选图后 10,918 ms）。脚本已修正该统计。
3. `countNet` 的 `otherExternal` 会把 `blob:` 内部资源计入；判断外部请求请以 huggingface/jsdelivr/casBridge/staticimgly/workerChunk672/ortChunk654 分项为准。
4. 一次中间轮（v2）因共享 Chrome 上外部 CUA 点击污染而作废，未纳入本报告；该轮截图 `02-imgly-failure.png` 已删除。
5. 测试环境为共享 headed Chrome + CDP（窗口移出屏幕），WebGPU 结果只代表该机（RTX 3060 Ti）；结论中的网络不可达只代表本次测试网络。
