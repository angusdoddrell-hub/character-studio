import test from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { detectLoraStage, inspectLora, trainingCaptions } from "../lib/lora-inspect.mjs";
import { loraType, loraFitsStage } from "../lib/h3-image-lora.mjs";
import { buildH3ImageSwapWorkflow, buildH3ImageGenerateWorkflow } from "../worker/h3-image-swap.mjs";
import { buildH3Workflow } from "../worker/h3-workflows.mjs";
import { addLoraTriggers } from "../worker/h3-prompt.mjs";
import { videoPhoneFinishFilter, videoPhoneFinish, probe } from "../worker/media.mjs";

const run = promisify(execFile);

// --- What the file says it was trained for ---------------------------------

test("training metadata decides the stage; nothing is guessed without it", () => {
  // Values copied from real files in the library.
  assert.equal(detectLoraStage({ metadata: { "modelspec.architecture": "minimaxh3image/lora", ss_base_model_version: "minimax_h3_image" } }).stage, "image");
  assert.equal(detectLoraStage({ metadata: { "modelspec.architecture": "minimaxh3/lora", ss_base_model_version: "minimax_h3" } }).stage, "video");
  assert.equal(detectLoraStage({ metadata: { base_model: "minimax-h3-fl2va" } }).stage, "video");
  assert.equal(detectLoraStage({ metadata: {}, tensors: ["diffusion_model.audio_patch_proj.weight"] }).stage, "video");
  assert.equal(detectLoraStage({ metadata: { ss_output_name: "Instapic_H3" }, tensors: ["lora_unet_blocks_0.alpha"] }).stage, "unknown");
  // "image" must win over the "h3" substring it contains.
  assert.equal(detectLoraStage({ metadata: { ss_base_model_version: "minimax_h3_image" } }).stage, "image");
});

test("a blank type falls back to the name, which is why an image LoRA with a plain name was treated as video", () => {
  assert.equal(loraType({ name: "Candid Amatuer Iphone", lora_type: "" }), "video");
  assert.equal(loraFitsStage({ name: "Candid Amatuer Iphone", lora_type: "" }, "still"), false);
  // After the type is corrected it fits the opening frame and not the video.
  const fixed = { name: "Candid Amatuer Iphone", lora_type: "image" };
  assert.equal(loraFitsStage(fixed, "still"), true);
  assert.equal(loraFitsStage(fixed, "video"), false);
});

test("inspectLora reads a real safetensors header and its training captions", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "lora-"));
  try {
    const header = {
      __metadata__: {
        "modelspec.architecture": "minimaxh3image/lora",
        ss_tag_frequency: JSON.stringify({ dataset: { "A photo taken from a few steps away of two friends": 1, "a phone and a sandwich on a plate": 1 } }),
      },
      "diffusion_model.blocks.0.attn.lora_A.weight": { dtype: "F16", shape: [16, 7168], data_offsets: [0, 4] },
    };
    const json = Buffer.from(JSON.stringify(header));
    const length = Buffer.alloc(8);
    length.writeBigUInt64LE(BigInt(json.length));
    const file = path.join(dir, "x.safetensors");
    await writeFile(file, Buffer.concat([length, json, Buffer.alloc(4)]));
    const result = await inspectLora(file);
    assert.equal(result.stage, "image");
    assert.equal(result.captions.count, 2);
    assert.match(result.captions.samples[0], /A photo taken from a few steps away/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("training captions handle missing, broken and huge caption sets", () => {
  assert.deepEqual(trainingCaptions({}), { count: 0, samples: [] });
  assert.deepEqual(trainingCaptions({ ss_tag_frequency: "not json" }), { count: 0, samples: [] });
  const many = Object.fromEntries(Array.from({ length: 500 }, (_, i) => [`caption number ${i} ${"x".repeat(400)}`, 1]));
  const { count, samples } = trainingCaptions({ ss_tag_frequency: JSON.stringify({ d: many }) });
  assert.equal(count, 500);
  assert.ok(samples.length <= 6 && samples.every((s) => s.length <= 200));
});

// --- Where the LoRA ends up in the graph the pod receives -------------------

const models = { unet: "u.safetensors", clip: "c.safetensors", vae: "v.safetensors", lora: "swap.safetensors", ref: "ref.safetensors", video: "vid.safetensors", audioVae: "a.safetensors" };
const loraNodes = (graph) => Object.entries(graph).filter(([, node]) => node.class_type === "LoraLoaderModelOnly");

test("opening-frame LoRAs chain after the swap adapter at the chosen weight and feed the sampler", () => {
  const graph = buildH3ImageSwapWorkflow({
    models, scene: "scene.png", reference: "ref.png", prompt: "p", seed: 1, output: "o",
    loras: [{ name: "candid.safetensors", strength: 0.6 }, { name: "slider.safetensors", strength: 0.25 }],
  });
  const nodes = loraNodes(graph);
  assert.deepEqual(nodes.map(([, n]) => [n.inputs.lora_name, n.inputs.strength_model]), [["swap.safetensors", 1], ["candid.safetensors", 0.6], ["slider.safetensors", 0.25]]);
  // Each LoRA takes the previous LoRA's output, and the sampler uses the last one.
  const [first, second, third] = nodes;
  assert.deepEqual(second[1].inputs.model, [first[0], 0]);
  assert.deepEqual(third[1].inputs.model, [second[0], 0]);
  assert.deepEqual(graph[11].inputs.model, [third[0], 0]);
});

test("without any extra LoRA the sampler uses the swap adapter alone", () => {
  const graph = buildH3ImageSwapWorkflow({ models, scene: "s", reference: "r", prompt: "p", seed: 1, output: "o" });
  assert.equal(loraNodes(graph).length, 1);
  assert.deepEqual(graph[11].inputs.model, ["4", 0]);
});

test("a still generated from a description chains the same LoRAs onto the base model", () => {
  const graph = buildH3ImageGenerateWorkflow({ models, reference: "r", prompt: "p", width: 736, height: 1312, seed: 1, output: "o", loras: [{ name: "candid.safetensors", strength: 0.8 }] });
  const nodes = loraNodes(graph);
  assert.equal(nodes.length, 1);
  assert.equal(nodes[0][1].inputs.strength_model, 0.8);
  assert.deepEqual(nodes[0][1].inputs.model, ["1", 0]);
  assert.deepEqual(graph[11].inputs.model, [nodes[0][0], 0]);
});

test("video LoRAs chain in order and feed the sigma shift", () => {
  const graph = buildH3Workflow({
    mode: "video", models, firstFrame: "f.png", prompt: "p", width: 544, height: 960, seconds: 5, seed: 1, output: "o",
    loras: [{ name: "zy.safetensors", weight: 0.7 }, { name: "people.safetensors", weight: 0.4 }],
  });
  const nodes = loraNodes(graph);
  assert.deepEqual(nodes.map(([, n]) => [n.inputs.lora_name, n.inputs.strength_model]), [["zy.safetensors", 0.7], ["people.safetensors", 0.4]]);
  assert.deepEqual(nodes[0][1].inputs.model, ["1", 0]);
  assert.deepEqual(nodes[1][1].inputs.model, [nodes[0][0], 0]);
  assert.deepEqual(graph[20].inputs.model, [nodes[1][0], 0]);
});

// --- Trigger words -----------------------------------------------------------

test("only active LoRAs for the stage contribute triggers, once each", () => {
  const loras = [
    { stage: "still", weight: 0.6, trigger_words: "cndamiph, flash photo" },
    { stage: "still", weight: 0.3, trigger_words: "Flash Photo" },
    { stage: "still", weight: 0, trigger_words: "muted" },
    { stage: "video", weight: 0.7, trigger_words: "zy_amateurpov" },
    { stage: "still", weight: 0.5, trigger_words: "" },
  ];
  const still = addLoraTriggers("integrated_multimodal_description: A woman at a bar.", loras, "still");
  assert.match(still, /^integrated_multimodal_description: cndamiph, flash photo\. A woman at a bar\.$/);
  assert.doesNotMatch(still, /zy_amateurpov|muted/);
  assert.match(addLoraTriggers("plain", loras, "video"), /zy_amateurpov\.$/);
  assert.equal(addLoraTriggers("plain", [], "still"), "plain");
});

// --- Phone-video finish -------------------------------------------------------

test("the finish filter keeps the size, stays inside the zoom margin and rejects bad sizes", () => {
  const filter = videoPhoneFinishFilter({ width: 544, height: 960 });
  assert.match(filter, /^scale=\d+:\d+:flags=bicubic,rotate=/);
  assert.match(filter, /crop=544:960:/);
  const [, scaledW, scaledH] = /^scale=(\d+):(\d+)/.exec(filter);
  assert.ok(Number(scaledW) % 2 === 0 && Number(scaledH) % 2 === 0, "even dimensions for yuv420p");
  const amplitude = Number(/\+([\d.]+)\*\(sin/.exec(filter)[1]);
  assert.ok(amplitude * 1.9 <= (Number(scaledW) - 544) / 2, "peak wander must not exceed the margin");
  assert.throws(() => videoPhoneFinishFilter({ width: 0, height: 960 }), /size/);
  assert.throws(() => videoPhoneFinishFilter({}), /size/);
  // A huge sway request is clamped rather than exposing black edges.
  const clamped = Number(/\+([\d.]+)\*\(sin/.exec(videoPhoneFinishFilter({ width: 544, height: 960, sway: 0.5 }))[1]);
  assert.ok(clamped * 1.9 <= (Number(scaledW) - 544) / 2);
});

let hasFfmpeg = true;
try { execFileSync("ffmpeg", ["-version"], { stdio: "ignore" }); } catch { hasFfmpeg = false; }

test("the finish keeps size, length and audio, and adds real but bounded handheld movement", { skip: !hasFfmpeg && "ffmpeg is not installed here" }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "finish-"));
  try {
    const width = 270, height = 480, seconds = 4;
    const source = path.join(dir, "in.mp4"), output = path.join(dir, "out.mp4");
    // A white box on black: its position per frame shows exactly how the picture moves.
    await run("ffmpeg", ["-nostdin", "-y", "-v", "error",
      "-f", "lavfi", "-i", `color=c=black:s=${width}x${height}:r=24,drawbox=x=100:y=180:w=70:h=120:color=white:t=fill`,
      "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=44100",
      "-t", String(seconds), "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", source]);
    await videoPhoneFinish(source, output);
    const info = await probe(output);
    const video = info.streams.find((s) => s.codec_type === "video");
    assert.equal(video.width, width);
    assert.equal(video.height, height);
    assert.ok(info.streams.some((s) => s.codec_type === "audio"), "audio is kept");
    assert.ok(Math.abs(Number(info.format.duration) - seconds) < 0.3, "length is kept");
    // Decode to greyscale and find the box's top-left corner in every frame.
    const { stdout } = await run("ffmpeg", ["-nostdin", "-v", "error", "-i", output, "-f", "rawvideo", "-pix_fmt", "gray", "-"], { encoding: "buffer", maxBuffer: 64 * 1024 * 1024 });
    const frameSize = width * height;
    const points = [];
    for (let offset = 0; offset + frameSize <= stdout.length; offset += frameSize) {
      let left = width, top = height;
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (stdout[offset + y * width + x] > 128) { left = Math.min(left, x); top = Math.min(top, y); }
      if (left < width) points.push({ x: left, y: top });
    }
    assert.ok(points.length > 40, `measured ${points.length} frames`);
    const spread = (values) => Math.max(...values) - Math.min(...values);
    const xs = points.map((p) => p.x), ys = points.map((p) => p.y);
    // The box really moves (handheld), but only by a few pixels (no wild shake).
    assert.ok(spread(xs) >= 2 || spread(ys) >= 2, `expected visible sway, got x±${spread(xs)} y±${spread(ys)}`);
    assert.ok(spread(xs) <= 40 && spread(ys) <= 40, `sway too large: x±${spread(xs)} y±${spread(ys)}`);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
