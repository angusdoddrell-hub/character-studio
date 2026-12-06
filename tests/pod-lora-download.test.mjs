import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { downloadLoraOnPod } from "../worker/pod-client.mjs";

test("LoRA preparation starts a pod download and reports its progress", async () => {
  const dir = await mkdtemp(join(tmpdir(), "studio-lora-"));
  const file = join(dir, "test.safetensors");
  await writeFile(file, "test data");
  const oldFetch = globalThis.fetch;
  const oldPassword = process.env.COMFYUI_PASSWORD;
  const oldUrl = process.env.COMFY_URL;
  process.env.COMFYUI_PASSWORD = "test-password";
  process.env.COMFY_URL = "https://pod.example";
  const seen = [];
  try {
    globalThis.fetch = async (url, options) => {
      seen.push({ url, options });
      return Response.json(seen.length === 1
        ? { status: "running", bytes: 5, total: 9 }
        : { status: "complete", name: "studio/example.safetensors" });
    };
    const updates = [];
    const result = await downloadLoraOnPod("https://pod.example", file,
      "https://huggingface.co/example/repo/resolve/main/test.safetensors", (bytes, total) => updates.push([bytes, total]), async () => {});
    assert.equal(result, "studio/example.safetensors");
    assert.deepEqual(updates, [[5, 9]]);
    const body = JSON.parse(seen[0].options.body);
    assert.equal(body.size, 9);
    assert.match(body.sha, /^[a-f0-9]{64}$/);
    assert.match(seen[1].url, /\/studio\/assets\/fetch\?sha=/);
  } finally {
    globalThis.fetch = oldFetch;
    if (oldPassword === undefined) delete process.env.COMFYUI_PASSWORD; else process.env.COMFYUI_PASSWORD = oldPassword;
    if (oldUrl === undefined) delete process.env.COMFY_URL; else process.env.COMFY_URL = oldUrl;
    await rm(dir, { recursive: true, force: true });
  }
});
