import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { pushToPod, podHeaders } from "../worker/pod-client.mjs";
import { downloadHeaders, normalizeDownloadUrl } from "../worker/download.mjs";
test("Hugging Face file pages resolve to the file without changing other hosts", () => {
  assert.equal(normalizeDownloadUrl("https://huggingface.co/fal/repo/blob/main/a.safetensors?download=true"), "https://huggingface.co/fal/repo/resolve/main/a.safetensors?download=true");
  assert.equal(normalizeDownloadUrl("https://huggingface.co.evil.example/fal/repo/blob/main/a.safetensors"), "https://huggingface.co.evil.example/fal/repo/blob/main/a.safetensors");
  assert.equal(normalizeDownloadUrl("https://huggingface.co/fal/repo/resolve/main/a.safetensors"), "https://huggingface.co/fal/repo/resolve/main/a.safetensors");
});
test("pod transfer uses bounded chunks and skips a verified cached LoRA", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "studio-pod-")),
    file = path.join(root, "test.safetensors");
  const data = Buffer.alloc(9 * 1024 ** 2, 7);
  await writeFile(file, data);
  let uploaded = Buffer.alloc(0),
    complete = false,
    requests = 0;
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    assert.equal(
      req.headers.authorization,
      "Basic " + Buffer.from("studio:test-password").toString("base64"),
    );
    if (req.method === "GET") {
      res.end(
        JSON.stringify({
          exists: complete,
          offset: uploaded.length,
          name: "studio/test.safetensors",
        }),
      );
      return;
    }
    requests++;
    assert.equal(Number(url.searchParams.get("offset")), uploaded.length);
    let parts = [];
    for await (const part of req) parts.push(part);
    const chunk = Buffer.concat(parts);
    assert.ok(chunk.length <= 8 * 1024 ** 2);
    uploaded = Buffer.concat([uploaded, chunk]);
    complete = uploaded.length === data.length;
    if (complete)
      assert.equal(
        createHash("sha256").update(uploaded).digest("hex"),
        url.searchParams.get("sha"),
      );
    res.end(
      JSON.stringify({
        complete,
        offset: uploaded.length,
        name: "studio/test.safetensors",
      }),
    );
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  process.env.COMFY_URL = base;
  process.env.COMFYUI_PASSWORD = "test-password";
  try {
    assert.equal(
      await pushToPod(base, file, "lora"),
      "studio/test.safetensors",
    );
    assert.equal(requests, 2);
    await pushToPod(base, file, "lora");
    assert.equal(requests, 2);
  } finally {
    delete process.env.COMFY_URL;
    delete process.env.COMFYUI_PASSWORD;
    await new Promise((resolve) => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  }
});
test("pod and Civitai credentials are restricted to their intended destinations", () => {
  assert.throws(
    () =>
      podHeaders({ COMFY_URL: "http://example.com", COMFYUI_PASSWORD: "test" }),
    /HTTPS/,
  );
  assert.equal(
    downloadHeaders(
      new URL("https://civitai.com/api/download/models/1"),
      "token",
    ).Authorization,
    "Bearer token",
  );
  assert.equal(
    downloadHeaders(new URL("https://other.example/file"), "token")
      .Authorization,
    undefined,
  );
  assert.equal(
    downloadHeaders(new URL("https://civitai.com.evil.example/file"), "token")
      .Authorization,
    undefined,
  );
});
