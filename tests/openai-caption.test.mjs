import test from "node:test";
import assert from "node:assert/strict";
import { openAiCaption, OPENAI_CAPTION_MODEL } from "../lib/openai-caption.mjs";

test("OpenAI captions send the configured instruction and image to a vision model", async () => {
  const originalFetch = globalThis.fetch, originalKey = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "test-key";
  try {
    globalThis.fetch = async (url, options) => {
      assert.equal(url, "https://api.openai.com/v1/responses");
      const request = JSON.parse(options.body);
      assert.equal(request.model, OPENAI_CAPTION_MODEL);
      assert.match(request.instructions, /Custom caption prompt/);
      assert.equal(request.input[0].content[1].image_url, "data:image/jpeg;base64,YQ==");
      assert.deepEqual(JSON.parse(request.input[0].content[0].text), { draft: "draft", description: "context" });
      return Response.json({ status: "completed", output: [{ content: [{ type: "output_text", text: '{"caption":"A little sunshine."}' }] }] });
    };
    assert.deepEqual(await openAiCaption({ image: "data:image/jpeg;base64,YQ==", instruction: "Custom caption prompt", draft: "draft", description: "context" }), { caption: "A little sunshine.", provider: "OpenAI" });
  } finally { globalThis.fetch = originalFetch; if (originalKey === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = originalKey; }
});

test("OpenAI errors and refusals are surfaced without inventing a caption", async () => {
  const originalFetch = globalThis.fetch, originalKey = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "test-key";
  try {
    globalThis.fetch = async () => Response.json({ error: {} }, { status: 429 });
    await assert.rejects(openAiCaption({ image: "x", instruction: "x" }), /billing limit/);
    globalThis.fetch = async () => Response.json({ status: "completed", output: [{ content: [{ type: "refusal", refusal: "no" }] }] });
    await assert.rejects(openAiCaption({ image: "x", instruction: "x" }), /declined/);
  } finally { globalThis.fetch = originalFetch; if (originalKey === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = originalKey; }
});
