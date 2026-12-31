# BiRefNet Lite 512 ONNX (FP16) — model notice

The files in this directory are the `onnx/model_fp16.onnx` weights from:

- Source: https://huggingface.co/shozebDev/birefnet-lite-512-onnx/tree/a1ef059c89d8982b4b5f801915024d8e2d55ea87
- Revision: `a1ef059c89d8982b4b5f801915024d8e2d55ea87`
- Upstream model: https://huggingface.co/ZhengPeng7/BiRefNet_lite and https://github.com/ZhengPeng7/BiRefNet
- Size: 98,451,949 bytes
- SHA-256: `cdcc278ab17011c8507c83f368935527a7cde826dec4dff7f3dc6e18474f4a81`

The weights are split into four byte-identical parts (`model_fp16.part-000.bin` …
`model_fp16.part-003.bin`, 24 MiB maximum) so they stay below Cloudflare Pages' 25 MiB
per-file limit. Concatenating the parts in order reproduces the original ONNX file.

## License

MIT. The Hugging Face model card for the ONNX export states that it is MIT, same as the
original BiRefNet. The upstream BiRefNet license is reproduced below.

```
MIT License

Copyright (c) 2024 ZhengPeng

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

ONNX export credit: shozebDev. Model credit: Zheng Peng et al., *Bilateral Reference
for High-Resolution Dichotomous Image Segmentation* (CAAI AIR 2024).
