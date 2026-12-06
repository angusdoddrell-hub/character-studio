import test from "node:test";
import assert from "node:assert/strict";
import { deepseek, Profile } from "../worker/deepseek.mjs";
test("profile requests use bounded non-thinking JSON with image input and reject blank responses", async () => {
  const originalFetch = globalThis.fetch,
    originalKey = process.env.DEEPSEEK_API_KEY;
  let requestBody;
  process.env.DEEPSEEK_API_KEY = "test";
  const profile = {
    name: "A",
    bio: "B",
    username: "studio_a",
    physical_description: "Freckles",
    hair_color: "Brown",
    eye_color: "Green",
    clothing: "Blue shirt",
    distinctive_features: "Round glasses",
    visual_prompt: "D",
    tags: [],
  };
  try {
    globalThis.fetch = async (url, options) => {
      assert.equal(url, "https://api.deepseek.com/chat/completions");
      const body = JSON.parse(options.body);
      requestBody = body;
      assert.equal(body.thinking.type, "disabled");
      assert.equal(body.response_format.type, "json_object");
      assert.equal(body.messages[1].content[1].type, "image_url");
      return Response.json({
        choices: [
          {
            message: { content: JSON.stringify(profile) },
            finish_reason: "stop",
          },
        ],
      });
    };
    assert.deepEqual(
      await deepseek(
        "Create a fictional profile from visible traits only.",
        "data:image/png;base64,test",
        Profile,
      ),
      profile,
    );
    assert.equal(
      (requestBody.messages[0].content.match(/Output shape example:/g) || [])
        .length,
      1,
    );
    assert.doesNotMatch(
      requestBody.messages[1].content[0].text,
      /Required response shape|JSON sections separately/,
    );
    globalThis.fetch = async () =>
      Response.json({
        choices: [{ message: { content: "  " }, finish_reason: "stop" }],
      });
    await assert.rejects(
      () => deepseek("Write JSON", null, Profile),
      /empty JSON/,
    );
  } finally {
    globalThis.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.DEEPSEEK_API_KEY;
    else process.env.DEEPSEEK_API_KEY = originalKey;
  }
});
