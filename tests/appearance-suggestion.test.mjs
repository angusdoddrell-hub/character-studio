import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("appearance suggestions do not inherit image-generation instructions", async () => {
  const dir = await mkdtemp(join(tmpdir(), "studio-appearance-test-"));
  const priorFetch = globalThis.fetch, priorKey = process.env.DEEPSEEK_API_KEY, priorPath = process.env.STUDIO_DB_PATH;
  process.env.STUDIO_DB_PATH = join(dir, "studio.db");
  process.env.DEEPSEEK_API_KEY = "test-key";
  const local = await import("../lib/local-db.mjs");
  const { saveDeepSeekPrompt } = await import("../worker/qwen.mjs");
  const { deepseek, Suggestion } = await import("../worker/deepseek.mjs");
  try {
    saveDeepSeekPrompt("owner", "image", "A detailed cinema shot with camera and lighting.");
    globalThis.fetch = async (_url, options) => {
      const body = JSON.parse(options.body);
      const sent = JSON.stringify(body.messages);
      assert.doesNotMatch(sent, /detailed cinema shot/);
      assert.match(sent, /comma-separated physical keywords/);
      return Response.json({ choices: [{ message: { content: '{"suggestion":"brown hair, blue eyes, freckles"}' } }] });
    };
    assert.equal((await deepseek("Physical keywords", null, Suggestion, { userId: "owner", purpose: "Character appearance suggestion", editorInput: {}, additionalInstruction: "Use comma-separated physical keywords." })).suggestion, "brown hair, blue eyes, freckles");
  } finally {
    globalThis.fetch = priorFetch;
    if (priorKey === undefined) delete process.env.DEEPSEEK_API_KEY; else process.env.DEEPSEEK_API_KEY = priorKey;
    if (priorPath === undefined) delete process.env.STUDIO_DB_PATH; else process.env.STUDIO_DB_PATH = priorPath;
    local.db.close(); await rm(dir, { recursive: true, force: true });
  }
});
