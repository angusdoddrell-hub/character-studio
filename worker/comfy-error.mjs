export function comfyError(detail) {
  if (!detail?.exception_message) return "ComfyUI failed. Check the pod log for the failing node.";
  const message = String(detail.exception_message);
  const node = detail.node_type || "a workflow node";
  if (/nvrtc.*(?:failed to open|cannot open).*libnvrtc-builtins/i.test(message))
    return `ComfyUI failed at ${node}: the pod cannot load CUDA 13 NVRTC builtins. Update the pod image or register its CUDA library directory with ldconfig.`;
  const short = message.length > 900 ? message.slice(-900).trimStart() : message;
  return `ComfyUI failed at ${node}: ${short}`;
}
