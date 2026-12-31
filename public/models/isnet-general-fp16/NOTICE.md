# IS-Net general-use ONNX (FP16) — model notice

The files in this directory are byte-identical parts of `onnx/model_fp16.onnx`.
Concatenating the `model_fp16.part-*.bin` files in order reproduces the original ONNX file.
The parts keep every file below Cloudflare Pages' 25 MiB per-file limit.

- Source: https://huggingface.co/Ko033/isnet-general-use-onnx/tree/5349b617911fd60c619b52f32e2b593517b78df3
- Revision: `5349b617911fd60c619b52f32e2b593517b78df3`
- Upstream model / code: https://github.com/xuebinqin/DIS (IS-Net, Dichotomous Image Segmentation)
- Size: 88,141,111 bytes (4 parts)
- SHA-256: `0857167263ad816d67c26852b99c2861e46a86c9a889527061a5eb2a6f90d32c`

## License

Apache License 2.0. The Hugging Face model card for the ONNX export states
`license: apache-2.0`, and the upstream DIS repository is Apache-2.0. The full license
text is in `public/licenses/Apache-2.0.txt`.

ONNX export credit: Ko033. Upstream credit: Xuebin Qin et al., *Highly Accurate
Dichotomous Image Segmentation with Separable Masked Enhancement* (IS-Net / DIS).
