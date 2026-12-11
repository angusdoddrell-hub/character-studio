import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

test("only the requested pod model is used and saved prompts reach Qwen", async () => {
  const dir = await mkdtemp(join(tmpdir(), "studio-qwen-"));
  process.env.STUDIO_DB_PATH = join(dir, "studio.db");
  process.env.COMFY_URL = "https://example.test";
  process.env.COMFYUI_PASSWORD = "test-password";
  process.env.DEEPSEEK_API_KEY = "fixture-key";
  process.env.STUDIO_ENABLE_QWEN = "1"; // Qwen is opt-in; the test exercises it on purpose.
  const { qwenModel, qwenAvailability, saveQwenPrompt } = await import("../worker/qwen.mjs");
  const { writeCaption } = await import("../worker/captions.mjs");
  const { db } = await import("../lib/local-db.mjs");
  const originalFetch = globalThis.fetch;
  let id = "qwen2.5-3b";
  let vision = true;
  const sent = [];
  try {
    globalThis.fetch = async (url, options) => {
      if (url === "https://api.deepseek.com/chat/completions") {
        sent.push({ provider: "DeepSeek", body: JSON.parse(options.body) });
        return Response.json({ choices: [{ message: { content: '{"caption":"City lights"}' } }] });
      }
      assert.equal(url.origin, "https://example.test");
      assert.match(options.headers.Authorization, /^Basic /);
      if (url.pathname === "/qwen/v1/models") return Response.json({ data: [{ id }] });
      if (url.pathname === "/qwen/props") return Response.json({ modalities: { vision } });
      assert.equal(url.pathname, "/qwen/v1/chat/completions");
      sent.push({ provider: "Qwen", body: JSON.parse(options.body) });
      return Response.json({ choices: [{ message: { content: '{"caption":"Rooftop light"}' } }] });
    };
    assert.deepEqual(await qwenAvailability(), { ready: false, vision: false });
    id = qwenModel;
    saveQwenPrompt("fixture", "caption", "Use dry humor.");
    const image = "data:image/jpeg;base64,AA==";
    assert.deepEqual(await writeCaption({ userId: "fixture", provider: "qwen", draft: "Rooftop", image }),
      { caption: "Rooftop light", provider: "Qwen" });
    assert.equal(sent[0].body.model, "orcarouter/Qwen3.8-Flash-Next-Uncensored-GGUF");
    assert.match(sent[0].body.messages[0].content, /Use dry humor/);
    assert.deepEqual(sent[0].body.messages[1].content[1], { type: "image_url", image_url: { url: image } });
    vision = false;
    assert.deepEqual(await writeCaption({ userId: "fixture", image }), { caption: "City lights", provider: "DeepSeek" });
    assert.deepEqual(sent.map((request) => request.provider), ["Qwen", "DeepSeek"]);
    assert.equal(sent[1].body.messages[1].content[1].image_url.url, image);
    // Choosing Qwen explicitly never silently falls back to DeepSeek.
    await assert.rejects(writeCaption({ userId: "fixture", provider: "qwen", image }), /Qwen could not write a caption/);
    assert.equal(sent.length, 2);
    await assert.rejects(writeCaption({ userId: "fixture" }), /Load an image or video frame/);
  } finally {
    globalThis.fetch = originalFetch;
    db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
