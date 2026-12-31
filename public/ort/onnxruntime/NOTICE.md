# ONNX Runtime Web — runtime notice

The local models in this app use the `onnxruntime-web` 1.31.1 WebGPU distribution:

- `ort-wasm-simd-threaded.asyncify.mjs` (53,457 bytes, SHA-256 `59cf781530e1a16df2a291d78798e3ec1152467edaec402d6f9599d85047c302`)
- `ort-wasm-simd-threaded.asyncify.wasm` (28,747,738 bytes, SHA-256 `ca319e9539cd0f1e291cf56074760121eaf39650f5dbf84b6e52c07f4b2944ec`)

The WASM binary is split into byte-identical parts under `public/ort/onnxruntime/1.31.1/`
at build time so every file stays under Cloudflare Pages' 25 MiB limit. The parts are
generated from `node_modules/onnxruntime-web-birefnet` by `scripts/prepare-runtime.mjs`.

The app also keeps IMG.LY's pinned `onnxruntime-web@1.21.0-dev.20250206-d981b153d3`
for its own pipeline; that dependency is not redistributed by this directory.

Source: https://www.npmjs.com/package/onnxruntime-web/v/1.31.1 and
https://github.com/microsoft/onnxruntime

## License

MIT License

Copyright (c) Microsoft Corporation

A copy of the MIT text is in `public/licenses/MIT.txt`; the original notice is
reproduced below.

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
