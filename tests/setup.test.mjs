import test from "node:test";
import assert from "node:assert/strict";
import { workerConfig, installedEngines } from "../worker/config.mjs";
import { buildWorkflow, MODELS } from "../worker/workflows.mjs";
import { preflight } from "../worker/preflight.mjs";
test("CPU worker cannot claim render jobs or advertise a GPU", () => {
  const c = workerConfig({ WORKER_ROLE: "cpu" });
  assert.deepEqual(c.kinds, ["import", "profile", "video_caption"]);
  assert.deepEqual(c.engines, []);
});
test("remote readiness only advertises engines with their required model files", () => {
  const info = {
    CLIPLoader: { input: { required: { clip_name: [[MODELS.clip]] } } },
    VAELoader: { input: { required: { vae_name: [[MODELS.vae]] } } },
    UNETLoader: {
      input: { required: { unet_name: [[MODELS.animate, MODELS.high]] } },
    },
    CLIPVisionLoader: { input: { required: { clip_name: [[MODELS.vision]] } } },
    LoraLoaderModelOnly: {
      input: { required: { lora_name: [[MODELS.animateLora]] } },
    },
  };
  for (const mode of ["animate", "remix"])
    for (const n of Object.values(
      buildWorkflow({ mode, quality: "high", loras: [] }),
    ))
      info[n.class_type] ??= {};
  assert.deepEqual(installedEngines(info, ["animate", "remix"]), ["animate"]);
  info.UNETLoader.input.required.unet_name[0].push(MODELS.low);
  assert.deepEqual(installedEngines(info, ["animate", "remix"]), [
    "animate",
    "remix",
  ]);
  delete info.OnnxDetectionModelLoader;
  assert.deepEqual(installedEngines(info, ["animate", "remix"]), ["remix"]);
  assert.deepEqual(installedEngines({}, ["animate", "remix"]), []);
});
test("quick-test GPU worker exposes only the installed engine", () => {
  const c = workerConfig({ WORKER_ROLE: "gpu", MODEL_PRESET: "animate" });
  assert.deepEqual(c.kinds, ["render"]);
  assert.deepEqual(c.engines, ["animate"]);
});
test("full preset retains both video engines and invalid roles fail closed", () => {
  assert.deepEqual(workerConfig({}).engines, ["animate", "remix"]);
  assert.throws(() => workerConfig({ MODEL_PRESET: "typo" }));
  assert.throws(() => workerConfig({ WORKER_ROLE: "typo" }));
});
test("unconfigured preflight reports blockers without starting GPU or generation requests", async () => {
  const checks = await preflight({});
  assert.deepEqual(
    checks.filter((c) => !c.ok).map((c) => c.name),
    ["Studio password", "DeepSeek"],
  );
  assert.equal(
    checks.find((c) => c.name === "Local database and media")?.ok,
    true,
  );
});
