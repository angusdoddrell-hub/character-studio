import test from "node:test";
import assert from "node:assert/strict";
import {
  buildH3Workflow,
  h3Frames,
  H3_PREVIEW_STEPS,
  h3StillSteps,
  optimizeH3PreviewGraph,
} from "../worker/h3-workflows.mjs";

const models = { ref: "ref.safetensors", video: "video.safetensors", clip: "clip.safetensors", vae: "vae.safetensors", audioVae: "audio.safetensors" };
const base = { models, prompt: "A portrait", width: 832, height: 480, seed: 42, steps: 20, output: "studio/test" };

test("H3 still uses all reference images and its reference checkpoint", () => {
  const graph = buildH3Workflow({ ...base, mode: "image", references: ["one.png", "two.png"] });
  assert.equal(graph[1].inputs.unet_name, models.ref);
  assert.equal(graph[12].class_type, "MiniMaxH3ReferenceToVideo");
  assert.deepEqual(graph[12].inputs["ref_images.ref_image_1"], ["71", 0]);
  assert.equal(graph[9].class_type, "SaveImage");
});

test("full first frames use 20 steps while older and fast drafts retain 8", () => {
  assert.equal(h3StillSteps({ still_only: true, still_quality: "full" }), 20);
  assert.equal(h3StillSteps({ still_only: true, still_quality: "fast" }), 8);
  assert.equal(h3StillSteps({ still_only: true }), 8);
  assert.equal(h3StillSteps({ still_only: false }), 20);
});

test("fast H3 preview lowers the still sampler step count", () => {
  const graph = buildH3Workflow({ ...base, mode: "image", references: ["one.png"] });
  optimizeH3PreviewGraph(graph);
  assert.equal(graph[30].inputs.steps, H3_PREVIEW_STEPS);
});

test("fast H3 preview rejects an unexpected graph shape", () => {
  assert.throws(
    () => optimizeH3PreviewGraph({}),
    /exactly one sampler/,
  );
});

test("H3 video uses its first frame and a supported frame count", () => {
  const graph = buildH3Workflow({ ...base, mode: "video", firstFrame: "first.png", seconds: 2 });
  assert.equal(graph[1].inputs.unet_name, models.video);
  assert.equal(graph[12].class_type, "MiniMaxH3ImageToVideo");
  assert.equal(graph[12].inputs.length, 56);
  assert.equal(h3Frames(2), 56);
  assert.equal(graph[9].class_type, "SaveVideo");
  assert.throws(() => buildH3Workflow({ ...base, mode: "video" }), /first frame/);
});
