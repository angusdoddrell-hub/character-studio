import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { clipPlan, dimensions } from "../worker/presets.mjs";
import { buildWorkflow, validateGraph, MODELS } from "../worker/workflows.mjs";
import { displayDimensions } from "../worker/media.mjs";
import { workflows, defaultStack, previewWorkflow, compatibleBuiltin, relight, accelerator } from "../lib/workflow-catalog.mjs";
const input = {
  image: "studio/reference.png",
  video: "studio/motion.mp4",
  prompt: "Scene",
  negative: "Artifacts",
  seed: 42,
  quality: "draft",
  output: "studio/result",
};
test("quality workflows and downloaded graphs keep relighting separate from speed distillation", async () => {
  // The downloadable graphs are generated files (git-ignored), so build them here instead of assuming they exist.
  execFileSync(process.execPath, ["scripts/export-workflows.mjs"], { cwd: new URL("..", import.meta.url), stdio: "ignore" });
  for (const recipe of workflows) {
    const stack = defaultStack(recipe.id);
    const preview = previewWorkflow(recipe, stack);
    const file = new URL("../public/workflows/" + recipe.id + ".api.json", import.meta.url);
    const exported = JSON.parse(await readFile(file, "utf8"));
    for (const graph of [preview, exported]) {
      const nodes = Object.values(graph);
      const weights = nodes.filter(n => n.class_type === "LoraLoaderModelOnly").map(n => n.inputs.lora_name);
      const sampler = nodes.find(n => ["KSampler", "KSamplerAdvanced"].includes(n.class_type)).inputs;
      if (recipe.mode === "animate") {
        const accelerated = recipe.quality !== "standard";
        assert.deepEqual(weights, accelerated ? [MODELS.animateLora] : []);
        assert.equal(sampler.steps, accelerated ? 6 : 20);
        assert.equal(nodes.find(n => n.class_type === "ModelSamplingSD3").inputs.shift, accelerated ? 8 : 5);
        assert.equal(nodes.some(n => n.class_type === "ImageCompositeMasked"), false);
        const output = graph[nodes.find(n => n.class_type === "CreateVideo").inputs.images[0]];
        assert.equal(graph[output.inputs.image[0]].class_type, "VAEDecode");
      } else {
        assert.deepEqual(weights, []);
        assert.equal(sampler.steps, recipe.mode === "imagine" ? 50 : 20);
        assert.equal(compatibleBuiltin(recipe.id, relight), false);
        assert.equal(compatibleBuiltin(recipe.id, accelerator), false);
      }
    }
  }
});
test("ten-second windowed render stays within 81 model frames with overlap; short check and legacy single pass remain available", () => {
  assert.deepEqual(clipPlan(1000, "windowed"), {total:240,capacity:80,count:3});
  assert.equal(clipPlan(1000, "preview").count,1);
  assert.equal(clipPlan(1000,"check").total,48);
  assert.equal(clipPlan(13,"check").total,13);
});
test("rotated phone clips use their upright display aspect", () => {
  assert.deepEqual(displayDimensions({width:1920,height:1080,side_data_list:[{rotation:-90}]}), {width:1080,height:1920});
  assert.deepEqual(displayDimensions({width:720,height:576,sample_aspect_ratio:"16:15"}), {width:768,height:576});
});
test("match-source framing keeps the complete motion frame on a multiple-of-16 canvas", () => {
  assert.deepEqual(dimensions("draft", "source", 1920, 1080), {
    width: 512,
    height: 288,
  });
  const portrait = dimensions("standard", "source", 1080, 1920);
  assert.equal(portrait.height, 640);
  assert.equal(portrait.width % 16, 0);
});
test("upper-body variation has explicit relaxed pose processing and preserves sampler settings", () => {
  const graph = buildWorkflow({
    ...input,
    mode: "remix",
    motion_guidance: "relaxed",
    width: 512,
    height: 288,
  });
  const nodes = Object.values(graph);
  assert.ok(
    nodes.some(
      (n) =>
        n.class_type === "StudioRelaxPose" && n.inputs.upper_fraction === 0.55,
    ),
  );
  assert.ok(
    nodes.some(
      (n) =>
        n.class_type === "Wan22FunControlToVideo" && n.inputs.height === 288,
    ),
  );
  assert.ok(
    nodes
      .filter((n) => n.class_type === "KSamplerAdvanced")
      .every((n) => n.inputs.steps === 20 && n.inputs.cfg === 3.5),
  );
  assert.throws(() =>
    buildWorkflow({ ...input, mode: "animate", motion_guidance: "relaxed" }),
  );
});
test("preprocessed pose recipe bypasses detection and cannot be used with Animate", () => {
  const graph = buildWorkflow({ ...input, mode: "remix", control: "pose" });
  assert.equal(
    Object.values(graph).some((n) => n.class_type === "DWPreprocessor"),
    false,
  );
  const condition = Object.values(graph).find(
    (n) => n.class_type === "Wan22FunControlToVideo",
  );
  assert.equal(
    graph[condition.inputs.control_video[0]].class_type,
    "GetVideoComponents",
  );
  assert.throws(
    () => buildWorkflow({ ...input, mode: "animate", control: "pose" }),
    /original video/,
  );
});
for (const mode of ["animate", "remix"])
  test(`${mode} graph preserves identity, pose, seed, and optional LoRA through valid links`, () => {
    const graph = buildWorkflow({
      ...input,
      mode,
      lora: "studio/test.safetensors",
      lora_strength: 0.65,
    });
    const nodes = Object.values(graph);
    for (const node of nodes)
      for (const value of Object.values(node.inputs))
        if (Array.isArray(value))
          assert.ok(graph[value[0]], `Missing linked node ${value[0]}`);
    assert.ok(nodes.some((n) => n.class_type === (mode === "animate" ? "PoseAndFaceDetection" : "DWPreprocessor")));
    if (mode === "animate") {
      const condition = nodes.find(n => n.class_type === "WanAnimateToVideo");
      assert.equal(graph[condition.inputs.background_video[0]].class_type, "DrawMaskOnImage");
      assert.equal(graph[condition.inputs.character_mask[0]].class_type, "BlockifyMask");
    }
    assert.ok(
      nodes.some(
        (n) =>
          n.inputs.lora_name === "studio/test.safetensors" &&
          n.inputs.strength_model === 0.65,
      ),
    );
    assert.ok(
      nodes.some((n) => n.inputs.seed === 42 || n.inputs.noise_seed === 42),
    );
    assert.ok(
      nodes.some((n) => n.inputs.width === 512 && n.inputs.length === 49),
    );
    assert.ok(nodes.some((n) => n.class_type === "StudioFastSaveVideo"));
    if (mode === "animate")
      assert.ok(nodes.some((n) => n.class_type === "TrimVideoLatent"));
    else
      assert.equal(
        nodes.filter((n) => n.class_type === "KSamplerAdvanced").length,
        2,
      );
  });
test("missing nodes and unavailable model weights fail before GPU submission", () => {
  assert.throws(
    () => validateGraph({ 1: { class_type: "Missing", inputs: {} } }, {}),
    /node missing/,
  );
  assert.throws(
    () =>
      validateGraph(
        { 1: { class_type: "UNETLoader", inputs: { unet_name: "missing" } } },
        { UNETLoader: { input: { required: { unet_name: [["available"]] } } } },
      ),
    /Unavailable model/,
  );
});
test("every runtime model has an immutable checksum-verified download", async () => {
  const models = JSON.parse(
    await readFile(
      new URL("../runpod/models.lock.json", import.meta.url),
      "utf8",
    ),
  );
  for (const name of Object.values(MODELS))
    assert.ok(
      models.some((m) => m.name === name),
      name,
    );
  assert.ok(models.some((m) => m.name === "yolox_l.onnx"));
  assert.ok(
    models.some((m) => m.name === "dw-ll_ucoco_384_bs5.torchscript.pt"),
  );
  for (const m of models) {
    assert.match(m.sha256, /^[a-f0-9]{64}$/);
    assert.match(m.url, /\/resolve\/[a-f0-9]{40}\//);
  }
});
