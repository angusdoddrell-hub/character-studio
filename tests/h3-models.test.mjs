import test from "node:test";
import assert from "node:assert/strict";
import { resolveH3Models, resolveQwenPromptModel } from "../worker/h3-models.mjs";

test("resolves H3 model files from the pod's actual node registry", () => {
  const info = {
    UNETLoader: { input: { required: { unet_name: [["minimax_h3_ref2va.safetensors", "minimax_h3_fl2va.safetensors"]] } } },
    CLIPLoader: { input: { required: { clip_name: [["qwen3vl_32b_minimax_h3.safetensors"]] } } },
    VAELoader: { input: { required: { vae_name: [["minimax_h3_video_vae.safetensors", "minimax_h3_audio_vae.safetensors"]] } } },
  };
  assert.equal(resolveH3Models(info).ref, "minimax_h3_ref2va.safetensors");
  assert.throws(() => resolveH3Models({}), /Install H3 Ref2VA/);
  assert.equal(resolveQwenPromptModel([{ id: "qwen2.5-3b-instruct-q4_k_m" }]), "qwen2.5-3b-instruct-q4_k_m");
  assert.throws(() => resolveQwenPromptModel([]), /Install the Qwen/);
});
