# MODNet portrait ONNX (FP16) — model notice

The files in this directory are byte-identical parts of `onnx/model_fp16.onnx`.
Concatenating the `model_fp16.part-*.bin` files in order reproduces the original ONNX file.
The parts keep every file below Cloudflare Pages' 25 MiB per-file limit.

- Source: https://huggingface.co/Xenova/modnet/tree/fa2fa546052fba4c08921230a26cc69a333fca12
- Revision: `fa2fa546052fba4c08921230a26cc69a333fca12`
- Upstream model / code: https://github.com/ZHKKKe/MODNet
- Size: 12,984,781 bytes (1 part)
- SHA-256: `25f165da9bfd30830a575f1f0490f1acd995975cb349bc02f3d79332e1fe5cf6`

## License

Apache License 2.0. The Hugging Face model card for the ONNX export states
`license: apache-2.0`, and the upstream MODNet repository is Apache-2.0. The full
license text is in `public/licenses/Apache-2.0.txt`.

ONNX export credit: Xenova. Upstream credit: Zhanghan Ke et al., *MODNet: Real-Time
Trimap-Free Portrait Matting via Objective Decomposition* (AAAI 2022).
