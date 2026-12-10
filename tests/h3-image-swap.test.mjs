import test from "node:test";
import assert from "node:assert/strict";
import { openingMoment, cameraPhrase, resolveH3ImageModels, swapPrompt, swapMegapixels, buildH3ImageSwapWorkflow } from "../worker/h3-image-swap.mjs";

const info = {
  UNETLoader: { input: { required: { unet_name: [["minimax_h3_ref2va_pruned_int8_convrot.safetensors", "minimax_h3_image_pruned_int8_convrot.safetensors"]] } } },
  CLIPLoader: { input: { required: { clip_name: [["qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors"]] } } },
  VAELoader: { input: { required: { vae_name: [["minimax_h3_video_vae_fp16.safetensors", "minimax_h3_image_vae_fp16.safetensors"]] } } },
  LoraLoaderModelOnly: { input: { required: { lora_name: [["studio/abc.safetensors", "h3_image_character_swap_v1.safetensors"]] } } },
};

test("resolves the H3 Image files, not the video models", () => {
  const models = resolveH3ImageModels(info);
  assert.equal(models.unet, "minimax_h3_image_pruned_int8_convrot.safetensors");
  assert.equal(models.vae, "minimax_h3_image_vae_fp16.safetensors");
  assert.equal(models.lora, "h3_image_character_swap_v1.safetensors");
});

test("names the missing file when something is not installed", () => {
  assert.throws(() => resolveH3ImageModels({ ...info, UNETLoader: { input: { required: { unet_name: [[]] } } } }), /H3 Image model/);
  assert.throws(() => resolveH3ImageModels({ ...info, LoraLoaderModelOnly: { input: { required: { lora_name: [["studio/x.safetensors"]] } } } }), /character swap LoRA/);
});

test("prompt keeps the scene outfit unless clothing is directed, and is gender neutral", () => {
  const plain = swapPrompt({ direction: "She smiles" });
  assert.match(plain, /Keep the clothing from <Picture 1>/);
  assert.doesNotMatch(plain, /woman/i);
  assert.match(swapPrompt({ direction: "wearing a red dress" }), /Follow the requested clothing change/);
  assert.doesNotMatch(swapPrompt({ direction: "wearing a red dress" }), /Keep the clothing from/);
  assert.match(swapPrompt({ scene: "Taking a selfie in her bedroom mirror" }), /mirror reflection/);
  assert.doesNotMatch(swapPrompt({}), /mirror reflection/);
});

test("graph edits the scene with one reference, 6 steps, cfg 1 and the swap LoRA at 1.0", () => {
  const graph = buildH3ImageSwapWorkflow({ models: resolveH3ImageModels(info), scene: "scene.png", reference: "ref.png", prompt: "p", megapixels: 2, seed: 7, output: "studio/x" });
  const nodes = Object.values(graph);
  const sampler = nodes.find((n) => n.class_type === "KSampler").inputs;
  assert.equal(sampler.steps, 6);
  assert.equal(sampler.cfg, 1);
  assert.equal(sampler.seed, 7);
  assert.equal(nodes.find((n) => n.class_type === "LoraLoaderModelOnly").inputs.strength_model, 1);
  const conditioning = nodes.find((n) => n.class_type === "MiniMaxH3ImageConditioning").inputs;
  assert.deepEqual(conditioning["images.image_0"], ["6", 0]);
  assert.deepEqual(conditioning["images.image_1"], ["8", 0]);
  assert.equal(graph[5].inputs.image, "scene.png");
  assert.equal(graph[8].inputs.image, "ref.png");
  assert.equal(graph[6].inputs.megapixels, 2);
  assert.equal(nodes.filter((n) => n.class_type === "SaveImage").length, 1);
});

test("megapixels follow the still resolution setting", () => {
  assert.equal(swapMegapixels({ still_resolution: "standard" }), 1);
  assert.equal(swapMegapixels({ quality: "high" }), 2);
  assert.equal(swapMegapixels({ quality: "standard", still_resolution: "high" }), 2);
  assert.throws(() => buildH3ImageSwapWorkflow({ models: {}, scene: "s.png" }), /scene image and a character reference/);
});

import { isH3ImageLora } from "../worker/h3-image-swap.mjs";
test("only LoRAs named for H3 Image are applied, never the swap adapter twice", () => {
  assert.equal(isH3ImageLora("[H3 Image] Super-Detail"), true);
  assert.equal(isH3ImageLora("Realism People"), false);
  assert.equal(isH3ImageLora("[H3 Image] Character swap (Akatz v1)"), false);
});

test("extra H3 Image LoRAs chain after the swap adapter into the sampler", () => {
  const graph = buildH3ImageSwapWorkflow({ models: resolveH3ImageModels(info), scene: "s.png", reference: "r.png", prompt: "p", seed: 1, output: "o",
    loras: [{ name: "studio/a.safetensors", strength: 0.5 }, { name: "studio/b.safetensors", strength: 0.8 }] });
  assert.deepEqual(graph[20].inputs.model, ["4", 0]);
  assert.deepEqual(graph[21].inputs.model, ["20", 0]);
  assert.deepEqual(graph[11].inputs.model, ["21", 0]);
  assert.equal(graph[21].inputs.strength_model, 0.8);
});

import { deepseekPrompts } from "../worker/qwen.mjs";
test("every DeepSeek instruction is editable and non-empty", () => {
  for (const id of ["system", "scene_prompt", "swap_variation", "shot", "cinema_overall", "long_scene", "cinema_shot", "audio", "cinema_resolve", "caption", "image", "video", "profile"]) {
    assert.ok(deepseekPrompts[id]?.text.length > 40, id);
    assert.ok(deepseekPrompts[id].label);
  }
});

import { generatePrompt, generateSize, buildH3ImageGenerateWorkflow } from "../worker/h3-image-swap.mjs";
test("expression and hairstyle requests relax only the matching keep-clause", () => {
  const smile = swapPrompt({ direction: "laughing, eyes closed" });
  assert.match(smile, /Change the face to match the requested expression/);
  assert.match(smile, /hairstyle, hair length and skin/);
  const ponytail = swapPrompt({ direction: "hair in a long ponytail" });
  assert.match(ponytail, /follow the requested hair change/);
  assert.match(ponytail, /expression and gaze direction/);
  assert.doesNotMatch(swapPrompt({ direction: "she keeps walking, hair moving in the breeze" }), /requested hair change/);
});

test("without a scene the character reference is the only image and no swap LoRA is used", () => {
  assert.match(generatePrompt({ direction: "on a sofa" }), /Action: on a sofa./);
  assert.deepEqual(generateSize({ quality: "high" }), { width: 1088, height: 1920 });
  const graph = buildH3ImageGenerateWorkflow({ models: { unet: "u", clip: "c", vae: "v" }, reference: "r.png", prompt: "p", width: 1088, height: 1920, seed: 1, output: "o" });
  assert.deepEqual(graph[11].inputs.model, ["1", 0]);
  assert.equal(Object.values(graph).filter((n) => n.class_type === "LoadImage").length, 1);
  assert.equal(graph[9].inputs["images.image_0"][0], "8");
});

test("quality steps are ascending, 9:16 and 32-aligned, and only Draft uses a 1 MP first frame", async () => {
  const { h3Resolutions } = await import("../lib/h3-resolution.mjs");
  const sizes = Object.values(h3Resolutions);
  sizes.forEach(({ width, height }, index) => {
    assert.equal(width % 32, 0); assert.equal(height % 32, 0);
    assert.ok(Math.abs(width / height - 9 / 16) < 0.01);
    if (index) assert.ok(width > sizes[index - 1].width);
  });
  for (const key of Object.keys(h3Resolutions)) assert.equal(swapMegapixels({ quality: key }), key === "standard" ? 1 : 2);
});

test("outfit and makeup get their own prompt sections", () => {
  const swap = swapPrompt({ direction: "waves", outfit: "red dress", makeup: "red lip" });
  assert.match(swap, /Outfit: dress the person in exactly this: red dress/);
  assert.match(swap, /Makeup: red lip\./);
  const made = generatePrompt({ direction: "waves", outfit: "red dress", makeup: "red lip", setting: "a kitchen" });
  assert.match(made, /Setting: a kitchen\..*Outfit: wearing exactly this: red dress.*Makeup: red lip\..*Action: waves\./);
});

test("a cinema opening frame keeps only the first moment of the action", () => {
  assert.equal(openingMoment("Camera: front-camera selfie. She holds the phone up, blinks, then smiles and waves."), cameraPhrase("front-camera selfie") + " She holds the phone up, blinks.");
  assert.equal(openingMoment("She walks away from the camera."), "She walks away from the camera.");
  assert.equal(openingMoment(""), "");
});
