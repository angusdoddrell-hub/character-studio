import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { publicAddress, resolvePublic } from "../worker/download.mjs";
import { validateSafetensors } from "../worker/media.mjs";
import { Profile, Copy } from "../worker/deepseek.mjs";

test("blocks private, metadata, loopback, mapped, multicast and reserved addresses", () => {
  for (const ip of [
    "127.0.0.1",
    "10.0.0.1",
    "172.16.0.1",
    "192.168.1.1",
    "169.254.169.254",
    "0.0.0.0",
    "100.64.0.1",
    "224.0.0.1",
    "192.0.2.1",
    "::1",
    "::",
    "fc00::1",
    "fe80::1",
    "::ffff:127.0.0.1",
  ])
    assert.equal(publicAddress(ip), false, ip);
  assert.equal(publicAddress("8.8.8.8"), true);
  assert.equal(publicAddress("2606:4700:4700::1111"), true);
});
test("rejects URL credentials, alternate ports, mixed private DNS answers and HTTP", async () => {
  const lookup = async () => [{ address: "8.8.8.8", family: 4 }];
  for (const url of [
    "http://example.com/a",
    "https://u:p@example.com/a",
    "https://example.com:8443/a",
    "file:///etc/passwd",
  ])
    await assert.rejects(() => resolvePublic(url, lookup));
  await assert.rejects(() =>
    resolvePublic("https://example.com", async () => [
      { address: "8.8.8.8", family: 4 },
      { address: "127.0.0.1", family: 4 },
    ]),
  );
});
test("pins DNS answer while preserving signed URL query and TLS hostname", async () => {
  const value = await resolvePublic(
    "https://cdn.example.com/a?signature=abc",
    async () => [{ address: "8.8.8.8", family: 4 }],
  );
  assert.equal(value.address.address, "8.8.8.8");
  assert.equal(value.url.hostname, "cdn.example.com");
  assert.equal(value.url.search, "?signature=abc");
});
test("public DNS fallback is used only after lookup failure and still rejects private answers", async () => {
  const failed = async () => { const e = new Error("DNS failed"); e.code = "ENOTFOUND"; throw e; };
  const safe = await resolvePublic("https://cdn.example.com/file?secret=x", failed, async (host) => {
    assert.equal(host, "cdn.example.com");
    return [{ address: "8.8.8.8", family: 4 }];
  });
  assert.equal(safe.address.address, "8.8.8.8");
  await assert.rejects(() => resolvePublic("https://example.com/file", failed, async () => [{ address: "127.0.0.1", family: 4 }]));
});
test("rejects pickle/HTML disguised as safetensors and out of range tensor offsets", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "studio-test-"));
  const file = path.join(dir, "model.safetensors");
  try {
    await writeFile(file, "<html>not a LoRA</html>");
    await assert.rejects(() => validateSafetensors(file));
    for (const end of [4, 500]) {
      const header = Buffer.from(
        JSON.stringify({
          weight: { dtype: "F32", shape: [1], data_offsets: [0, end] },
        }),
      );
      const prefix = Buffer.alloc(8);
      prefix.writeBigUInt64LE(BigInt(header.length));
      await writeFile(file, Buffer.concat([prefix, header, Buffer.alloc(4)]));
      if (end === 4) await validateSafetensors(file);
      else await assert.rejects(() => validateSafetensors(file));
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
test("DeepSeek responses must provide bounded structured profile and scene content", () => {
  assert.equal(
    Profile.safeParse({
      name: "A",
      bio: "B",
      username: "studio_a",
      physical_description: "Freckles",
      hair_color: "Brown",
      eye_color: "Green",
      clothing: "Blue shirt",
      distinctive_features: "Round glasses",
      visual_prompt: "D",
      tags: ["quiet"],
    }).success,
    true,
  );
  assert.equal(Profile.safeParse({ name: "A" }).success, false);
  assert.equal(
    Copy.safeParse({ caption: "", prompt: "a", negative: "b" }).success,
    false,
  );
});
