import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  beginUpload,
  appendUpload,
  finishUpload,
  uploadOffset,
  mediaPath,
  signMedia,
  verifyMedia,
  byteRange,
} from "../lib/local-media.mjs";
const owner = "00000000-0000-4000-8000-000000000001";
test("local uploads enforce ownership, offsets, completion and safe paths", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "studio-local-"));
  process.env.STUDIO_MEDIA_ROOT = root;
  try {
    const info = await beginUpload(owner, {
      name: "clip.mp4",
      kind: "video",
      size: 6,
    });
    await assert.rejects(
      () =>
        appendUpload(info.id, "someone-else", 0, new Blob(["abc"]).stream()),
      /unavailable/,
    );
    assert.equal(
      await appendUpload(info.id, owner, 0, new Blob(["abc"]).stream()),
      3,
    );
    await assert.rejects(
      () => appendUpload(info.id, owner, 0, new Blob(["abc"]).stream()),
      /offset/,
    );
    await assert.rejects(() => finishUpload(info.id, owner), /incomplete/);
    await assert.rejects(
      () => appendUpload(info.id, owner, 3, new Blob(["toolong"]).stream()),
      /limit/,
    );
    assert.equal(await uploadOffset(info.id, owner), 3);
    await appendUpload(info.id, owner, 3, new Blob(["def"]).stream());
    await finishUpload(info.id, owner);
    assert.equal(await readFile(mediaPath(info.path), "utf8"), "abcdef");
    await finishUpload(info.id, owner);
    assert.throws(() => mediaPath("../private.key"));
    await assert.rejects(() =>
      beginUpload(owner, { name: "evil.html", kind: "image", size: 1 }),
    );
  } finally {
    delete process.env.STUDIO_MEDIA_ROOT;
    await rm(root, { recursive: true, force: true });
  }
});
test("signed local links expire and cannot be moved to another asset", () => {
  process.env.MEDIA_SIGNING_SECRET = "test-only-signing-secret";
  try {
    const expires = Date.now() + 60000,
      signature = signMedia(owner, expires);
    assert.equal(verifyMedia(owner, String(expires), signature), true);
    assert.equal(verifyMedia("other", String(expires), signature), false);
    assert.equal(verifyMedia(owner, String(Date.now() - 1), signature), false);
    assert.equal(verifyMedia(owner, String(expires), "bad"), false);
  } finally {
    delete process.env.MEDIA_SIGNING_SECRET;
  }
});
test("video byte ranges support seeking and reject invalid requests", () => {
  assert.deepEqual(byteRange("bytes=2-5", 10), {
    start: 2,
    end: 5,
    status: 206,
  });
  assert.deepEqual(byteRange("bytes=-3", 10), {
    start: 7,
    end: 9,
    status: 206,
  });
  assert.deepEqual(byteRange("bytes=4-", 10), {
    start: 4,
    end: 9,
    status: 206,
  });
  assert.throws(() => byteRange("bytes=50-60", 10));
  assert.throws(() => byteRange("bytes=0-1,5-6", 10));
});
