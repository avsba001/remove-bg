# 小型本地模型扩展 Implementation Plan

> **完成状态（2026-12-31）**：任务 1–6 已执行；生产构建 exit 0，四模型浏览器验证通过。最终结果见 `qa/p2-models-report.md`。Task 3（model-lab）子代理未交付报告，其原始结果保留在 `qa/model-research/results/`，由主代理整理为 `qa/model-research/report.md`。

> **For agentic workers:** REQUIRED SUB-SKILL: use executing-plans; steps use checkbox syntax for tracking. The user has already approved the scope (“新增 3 个 100M 以下的小模型”); execute inline and commit task by task.

**Goal:** Add BiRefNet Lite 2K, IS-Net and MODNet as local engines beside BiRefNet Lite 512, preserving IMG.LY default and two-engine comparison.

**Architecture:** A shared asset manifest plus a typed model registry drive one generic worker/manager. Each model has its own input sizing, normalization, output transform and cache key; one Worker serves one model, reused across images for that model and terminated on model switch/cancel/idle.

**Tech Stack:** Next.js 15 / React 19 / TypeScript, onnxruntime-web 1.31.1 (aliased), Cache Storage, Web Workers, Node 22 build scripts, Playwright/CDP for browser QA.

**Spec:** docs/superpowers/specs/2026-12-31-small-models-design.md

## Global Constraints

- Default engine stays IMG.LY; local model default is BiRefNet Lite 512.
- New model weights each <100 MB; total weights self-hosted as same-origin chunks ≤24 MiB; runtime shared (28.8 MB).
- Model licenses: BiRefNet family MIT, IS-Net/MODNet Apache-2.0; include notices.
- Do not change high-res default or P3 features; 2K is manual.
- No user images persisted; no default engine change.
- Existing P1 behaviors (progress, diagnostics, verified cache, retry, cancel, 60s idle release, memory warning) remain.

## Review Focus

- 切换本地模型时旧 Worker/会话必须释放，不能累加内存或串用模型权重。
- 2K 的输入尺寸必须为 64 的倍数且不超上限；MODNet 的最短边/32 倍数规则。
- IS-Net 与 MODNet 的输出语义（概率/logits/min-max）不能被套用 BiRefNet 的 logits→sigmoid 而得到错误 alpha。
- 加载一个模型时不能清掉其它模型的缓存；清理缓存必须清掉所有本地模型与旧命名空间。
- 仅 IMG.LY 时不得请求任何模型/运行库；切换模型不应下载未选模型。

## Tasks

### Task 1: Model lab (delegated, task-3) — in progress

- [ ] Download 3 ONNX files, compute SHA-256/bytes, fetch commit SHA/license.
- [ ] Harness: tensor names/shapes, preprocessing/postprocessing, WebGPU+WASM runs, 2K bucket sweep, test PNGs.
- [ ] Deliver qa/model-research/report.md + models.json.

### Task 2: Shared manifest and generic model registry

- [ ] Add src/lib/local-models.manifest.json with runtime + 4 models (new hashes from Task 1; existing Lite 512).
- [ ] Add tests first for sizing/cache helpers in qa/tests/unit-model-sizing.mjs (compile/import via a small JS mirror or tsc; if TS runner unavailable, test via browser diagnostics and build-script validation).
- [ ] Create generic types/registry/cache/manager/worker: local-model.types.ts, local-models.ts, local-model.cache.ts, local-model.ts, local-model.worker.ts.
- [ ] Preserve existing Lite 512 output (input 512, ImageNet, sigmoid, output_image).
- [ ] Verify tsc; run Lite 512 browser smoke; commit.

### Task 3: Add the three models' preprocessing/postprocessing

- [ ] Populate registry specs for 2K, IS-Net, MODNet from Task 1.
- [ ] Implement 64-multiple bucket sizing for 2K; shortest-edge/32 sizing for MODNet; fixed 1024 for IS-Net.
- [ ] Implement per-model normalization/output transforms.
- [ ] Test each model in a browser harness: valid non-empty masks, correct dims, WebGPU/WASM results.
- [ ] Commit.

### Task 4: Assets and build scripts

- [ ] Generalize prepare-model.mjs to prepare-models.mjs reading manifest; validate/chunk 3 new models; support local .cache/models and HF/hf-mirror.
- [ ] Update prepare-runtime.mjs to manifest runtime path (/ort/onnxruntime/1.31.1) and .gitignore.
- [ ] Generate chunks for 2K (91,435,003 B), IS-Net (88,141,111 B), MODNet (12,984,781 B); commit chunks; add NOTICE files.
- [ ] Verify pnpm prepare:assets exits 0; build script validates hashes; existing Lite chunks unchanged.
- [ ] Commit.

### Task 5: UI and state for multiple local models

- [ ] Engine toggle: IMG.LY / 本地 AI; model select with 4 models and default BiRefNet Lite 512.
- [ ] Results/diagnostics/failures keyed by IMG.LY or model id; switching models reuses existing result or runs; model switch disables during loading.
- [ ] Loader/Error/Diagnostics generic (model name, source dims, inference dims/profile, stage labels, backend).
- [ ] Dynamic first-download hint, memory warning, clear-all cache, compare IMG.LY vs current local model, download filename.
- [ ] Commit.

### Task 6: Verification and release

- [ ] tsc, prettier check, production build (prepare assets + next build) exit 0.
- [ ] Browser tests: default IMG.LY zero local requests; each of 4 local models cold/warm; model switch/cache retention; clear cache; failure/retry/cancel on at least one new model; output PNG dims/alpha sanity; 2K manual bucket; MODNet portrait labeling; no console/page errors.
- [ ] Update README + qa/p2-models-report.md with measured results/evidence; note licenses/risks/cap.
- [ ] Independent code review subagent; fix Critical/Important.
- [ ] Commit all; final status.
