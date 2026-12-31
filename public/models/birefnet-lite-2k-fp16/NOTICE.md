# BiRefNet Lite 2K ONNX (FP16) — model notice

The files in this directory are byte-identical parts of `onnx/model_fp16.onnx`.
Concatenating the `model_fp16.part-*.bin` files in order reproduces the original ONNX file.
The parts keep every file below Cloudflare Pages' 25 MiB per-file limit.

- Source: https://huggingface.co/anudit/BiRefNet_lite-2K-ONNX/tree/fddd2c2081fc0b0b595b88d8d6e89f649994d6cb
- Revision: `fddd2c2081fc0b0b595b88d8d6e89f649994d6cb`
- Upstream model: https://huggingface.co/ZhengPeng7/BiRefNet_lite-2K and https://github.com/ZhengPeng7/BiRefNet
- Size: 91,435,003 bytes (4 parts)
- SHA-256: `30359ab09268c342c71308f836db45485c5f8ac4f4b55c268dce99cf174bc25b`

## License

MIT. The Hugging Face model card for the ONNX export states `license: mit`; the
upstream BiRefNet project is MIT. The MIT text and copyright notice are in
`public/licenses/MIT.txt`.

ONNX export credit: anudit. Model credit: Zheng Peng et al., *Bilateral Reference for
High-Resolution Dichotomous Image Segmentation* (CAAI AIR 2024).
