// The npm alias keeps its original package name in its own type declarations.
// Re-expose those types under the alias specifier used by the BiRefNet worker.
declare module "onnxruntime-web-birefnet/webgpu" {
  export * from "onnxruntime-web";
}
