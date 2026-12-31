import fs from 'node:fs'; import crypto from 'node:crypto';
for (const [name, file] of [['birefnet-lite-2k','../.cache/models/birefnet-lite-2k/model_fp16.onnx'],['isnet-general','../.cache/models/isnet-general-use/model_fp16.onnx'],['modnet-portrait','../.cache/models/modnet/model_fp16.onnx']]) {
  const b = fs.readFileSync(file); console.log(name, b.length, crypto.createHash('sha256').update(b).digest('hex'));
}