import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { joinH3Segments, lastFrame, probe } from "../worker/media.mjs";

let available = true;
try { execFileSync("ffmpeg", ["-version"], { stdio: "ignore" }); } catch { available = false; }

test("long scene extracts a tail and joins clips with and without audio", { skip: !available && "requires FFmpeg", timeout: 60000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "studio-long-scene-"));
  try {
    const first = join(dir, "one.mp4"), second = join(dir, "two.mp4"), output = join(dir, "joined.mp4"), tail = join(dir, "tail.png");
    const ff = (args) => execFileSync("ffmpeg", ["-nostdin", "-y", "-v", "error", ...args], { stdio: "pipe" });
    ff(["-f", "lavfi", "-i", "color=red:size=64x96:rate=24:duration=1", "-f", "lavfi", "-i", "sine=frequency=440:duration=1", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", first]);
    ff(["-f", "lavfi", "-i", "color=blue:size=64x96:rate=24:duration=1", "-c:v", "libx264", "-pix_fmt", "yuv420p", second]);
    await lastFrame(first, tail);
    assert.ok((await stat(tail)).size > 0);
    await joinH3Segments([first, second], output);
    const info = await probe(output);
    assert.ok(info.streams.some((stream) => stream.codec_type === "audio"));
    assert.ok(info.streams.some((stream) => stream.codec_type === "video" && stream.width === 64 && stream.height === 96));
    assert.ok(Number(info.format.duration) >= 1.9 && Number(info.format.duration) < 2.2);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
