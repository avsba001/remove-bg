# 小型本地模型研究记录（P2）

- 日期：2026-12-31
- 环境：Chrome 159.0.8154.113，NVIDIA Ampere (RTX 3060 Ti)，32GB 内存；WebGPU 用 9334/9339，WASM 用 9337（`--disable-gpu --disable-features=WebGPU`）；ORT 1.31.1（1.30.0、1.21 仅作对照）。
- 说明：task-3（model-lab）最终未产出正式报告/清单（INVALID_REQUEST）；本文件由主代理根据 `qa/model-research/results/` 中原始 JSON 与其脚本整理，原始结果保留。

## 候选与许可

| 候选 | 体积 | 许可 | 结论 |
|---|---:|---|---|
| BiRefNet Lite 2K ONNX fp16 (`anudit/BiRefNet_lite-2K-ONNX`) | 91.4 MB | MIT | 接入；输入上限 1536 |
| IS-Net (`Ko033/isnet-general-use-onnx`) | 88.1 MB | Apache-2.0 | 接入 |
| MODNet (`Xenova/modnet`) | 13.0 MB | Apache-2.0 | 接入（人像） |
| RMBG-2.0 | ~514 MB | gated / license:other | 不接入 |
| BiRefNet 完整版 / Portrait ONNX fp16 | ~490 MB | 超 100MB | 不接入 |

## 输入/输出规格

- **BiRefNet Lite 2K**：`input_image` [1,3,H,W]，ImageNet mean `[0.485,0.456,0.406]`、std `[0.229,0.224,0.225]`，`output_image` logits→sigmoid。动态 H/W；安全长边 1024/1536，H/W 为 64 的倍数。2048/2560 在 WebGPU 下输出近均匀低置信遮罩，不采用。
- **IS-Net**：`input_image` [1,3,1024,1024]，mean/std 0.5；`output_image` 概率 [0,1]，需再 min-max。
- **MODNet**：`input` 概率输出；mean/std 0.5；最短边 512、边长 32 的倍数（760×512 非 32 倍数失败；768×512 成功）；输出即 alpha 概率。
- **Lite 512**：`input_image` [1,3,512,512]，ImageNet，`output_image` logits→sigmoid。

## 原始结果摘要

- `primary-webgpu-birefnet-isnet.json`：2K 在 1024×768、1024×704 的 WebGPU 原始 logits 约 [-22,20]、alpha 均值 0.228–0.257；IS-Net 1024 输出概率 0–1。
- `sweep-webgpu.json` / `sweep-check*.json`：2K 在 1024、1536 正常；2048、2560 异常（raw 范围约 [-0.23,3.24]，近均匀低置信）；与 `qa/tests/p2-2k-only.mjs` 修复前现象互相印证。
- `primary-wasm-9337.json`：2K WASM 1024×768 raw 约 [-22.9,16.6]，alpha 均值 0.2277；IS-Net、MODNet 在 WASM 下也正常；WebGPU 尝试均因无 GPU adapter 失败。
- `modnet-variants.json`、`modnet-portrait`：MODNet 变体与尺寸规则确认。
- `browser-ort-*.json`（P1 研究）：ORT 1.21 WebGPU 在 512 输出空遮罩（322 条 WGSL 错误）；1.31.1/1.30.0 无 WGSL 错误、输出接近 WASM；1.31.1 WASM 初始化更慢。

## 对应用实现的结论

1. 采用 ORT 1.31.1（独立别名包），不拆分两版。
2. 2K 桶上限 1536；输入边长为 64 的倍数。
3. IS-Net 1024×1024、MODNet 最短边 512/32 倍数；各自后处理不能套用 BiRefNet 的 sigmoid。
4. 应用内 2K 异常的额外根因是应用 Worker 的输入张量宽高顺序写反（`[1,3,width,height]`），与模型/harness 无关；修复后应用与 harness 结果一致。详见 `qa/p2-models-report.md`。

原始数据：`qa/model-research/results/*.json`；测试脚本：`qa/model-research/*.mjs`、`worker.mjs`、`harness.js`。大体积原始输出目录（`results/*/`）未纳入 git。
