import test from "node:test";
import assert from "node:assert/strict";
import { comfyError } from "../worker/comfy-error.mjs";

test("reports missing CUDA builtins instead of the CUDA source dump", () => {
  const message = "#ifdef __HIPCC__\n" + "source\n".repeat(400) + "nvrtc: error: failed to open libnvrtc-builtins.so.13.0.";
  assert.match(comfyError({ node_type: "SeedVR2VideoUpscaler", exception_message: message }), /cannot load CUDA 13 NVRTC builtins/);
  assert.doesNotMatch(comfyError({ node_type: "SeedVR2VideoUpscaler", exception_message: message }), /__HIPCC__/);
});
test("keeps the useful end of long unfamiliar errors", () => {
  assert.match(comfyError({ exception_message: "source\n".repeat(400) + "useful failure" }), /useful failure$/);
});
