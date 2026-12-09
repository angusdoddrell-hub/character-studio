import test from "node:test";
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdtemp, mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import "../worker/media.mjs";

let available = true;
try { execFileSync("ffmpeg", ["-version"], { stdio: "ignore" }); } catch { available = false; }

test("coordinator chains a scene and saves its completed segments", { skip: !available && "requires FFmpeg", timeout: 90000 }, async () => {
  const root = await mkdtemp(path.join(tmpdir(), "studio-long-worker-"));
  const owner = randomUUID(), character = randomUUID(), reference = randomUUID(), jobId = randomUUID();
  const media = path.join(root, "media"), work = path.join(root, "work");
  await mkdir(path.join(media, owner), { recursive: true });
  const image = path.join(media, owner, `${reference}.png`), video = path.join(root, "sample.mp4");
  const ff = (args) => execFileSync("ffmpeg", ["-nostdin", "-y", "-v", "error", ...args], { stdio: "pipe" });
  ff(["-f", "lavfi", "-i", "color=red:size=64x96", "-frames:v", "1", "-threads", "1", image]);
  ff(["-f", "lavfi", "-i", "color=blue:size=64x96:rate=24:duration=2", "-c:v", "libx264", "-pix_fmt", "yuv420p", video]);
  const png = await readFile(image), clip = await readFile(video), prompts = new Map(), builds = [], rewrites = [];
  let videoSubmissions = 0;
  const schema = {
    UNETLoader: { input: { required: { unet_name: [["minimax_h3_ref2va.safetensors", "minimax_h3_fl2va.safetensors"]] } } },
    CLIPLoader: { input: { required: { clip_name: [["qwen3vl_32b_minimax_h3.safetensors"]] } } },
    VAELoader: { input: { required: { vae_name: [["minimax_h3_video_vae.safetensors", "minimax_h3_audio_vae.safetensors"]] } } },
    MiniMaxH3ReferenceToVideo: {}, MiniMaxH3ImageToVideo: {},
  };
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    const send = (value) => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify(value)); };
    const body = async () => { let text = ""; for await (const chunk of req) text += chunk; return text ? JSON.parse(text) : {}; };
    if (url.pathname === "/system_stats") return send({});
    if (url.pathname.startsWith("/object_info/")) { const name = decodeURIComponent(url.pathname.split("/").pop()); return send({ [name]: schema[name] || {} }); }
    if (url.pathname === "/yi/api/rewrite") { const data = await body(); rewrites.push(data); const prefix = data.mode === "i2i" ? (data.character_tags || []).map((tag, i) => `<Picture ${i + 1}> is ${tag} — that exact face and hair.`).join(" ") + " " : ""; return send({ prompt: prefix + data.idea }); }
    if (url.pathname === "/yi/api/studio-seedvr2-ready") return send({ installed: true });
    if (url.pathname === "/yi/api/studio-qwen-edit-ready") return send({ installed: true });
    if (url.pathname === "/yi/api/studio-h3-graph") { const data = await body(); builds.push(data); const still = data.mode === "i2i"; return send({ 1: { class_type: still ? "SaveImage" : "SaveVideo", inputs: {} } }); }
    if (url.pathname === "/studio/assets/status") return send({ exists: true, name: `${url.searchParams.get("sha")}.png` });
    if (url.pathname === "/prompt") { const data = await body(); const type = Object.values(data.prompt).some((node) => node.class_type === "SaveImage") ? "SaveImage" : "SaveVideo"; if (type === "SaveVideo" && ++videoSubmissions === 2) { res.statusCode = 400; return send({ error: "simulated rejection" }); } const id = randomUUID(); prompts.set(id, type); return send({ prompt_id: id, node_errors: {} }); }
    if (url.pathname.startsWith("/history/")) { const id = url.pathname.split("/").pop(), still = prompts.get(id) === "SaveImage"; return send({ [id]: { status: { completed: true }, outputs: { 1: { [still ? "images" : "videos"]: [{ type: "output", filename: still ? "output.png" : "output.mp4" }] } } } }); }
    if (url.pathname === "/view") { res.end(url.searchParams.get("filename").endsWith(".png") ? png : clip); return; }
    if (url.pathname === "/internal/logs/raw") return send({ entries: [] });
    res.statusCode = 404; send({ error: "missing" });
  });
  server.on("upgrade", (_req, socket) => socket.destroy());
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  process.env.STUDIO_DB_PATH = path.join(root, "studio.db");
  const db = await import("../lib/local-db.mjs");
  db.insert("assets", { id: reference, user_id: owner, kind: "image", name: "Reference", path: `${owner}/${reference}.png`, size: png.length });
  db.insert("characters", { id: character, user_id: owner, asset_id: reference, name: "Example", bio: "", appearance: "", visual_prompt: "" });
  db.enqueue(owner, "h3", { character_id: character, references: [reference], brief: "Turn slowly", audio_direction: "Soft steps and room ambience.", seconds: 2, quality: "standard", seed: 42, still_only: false, auto_caption: false, loras: [], long_scene: { segment_directions: ["Turn", "Pause"] } }, jobId);
  const mockFile = path.join(root, "mock-deepseek.mjs");
  await writeFile(mockFile, `const original=globalThis.fetch;globalThis.fetch=async (url,options)=>String(url).startsWith('https://api.deepseek.com/')?Response.json({choices:[{message:{content:JSON.stringify({image:'A room with a blue jacket.',video:'Walk fast in the room.'})}}]}):original(url,options);`);
  const child = spawn(process.execPath, ["--import", pathToFileURL(mockFile).href, path.resolve("worker/index.mjs")], { cwd: root, env: { ...process.env, DEEPSEEK_API_KEY: "test", STUDIO_PASSWORD: "test", STUDIO_MEDIA_ROOT: media, STUDIO_WORK_ROOT: work, COMFY_URL: `http://127.0.0.1:${server.address().port}`, COMFY_REMOTE: "true", COMFYUI_PASSWORD: "test", WORKER_ROLE: "gpu" }, stdio: ["ignore", "pipe", "pipe"] });
  let log = ""; child.stdout.on("data", (data) => { log += data; }); child.stderr.on("data", (data) => { log += data; });
  try {
    let job;
    for (let i = 0; i < 160; i++) { job = db.get("jobs", { id: jobId }); if (["complete", "failed"].includes(job.status)) break; await sleep(250); }
    assert.equal(job.status, "failed", `expected simulated rejection: ${job.error || "timed out"}\n${log}`);
    assert.equal(job.result.long_scene.segments.filter((part) => part.done).length, 1);
    db.retryRender(owner, jobId);
    for (let i = 0; i < 160; i++) { job = db.get("jobs", { id: jobId }); if (["complete", "failed"].includes(job.status)) break; await sleep(250); }
    assert.equal(job.status, "complete", `${job.error || "timed out"}\n${log}`);
    assert.equal(job.result.long_scene.segments.filter((part) => part.done).length, 2);
    assert.ok(rewrites.filter((item) => item.mode === "i2v").every((item) => item.soundscape === "Soft steps and room ambience."));
    assert.ok(job.result.long_scene.segments.every((part) => part.video_prompt.includes("overall_soundscape: Soft steps and room ambience.")));
    assert.ok(db.get("generations", { id: jobId, user_id: owner }));
    assert.ok(job.result.long_scene.segments.every((part) => db.get("assets", { id: part.asset_id, user_id: owner })));
    const realVideoBuilds = builds.filter((item) => item.mode === "i2v" && item.init_image !== "planned.png");
    assert.equal(realVideoBuilds.length, 3);
    assert.notEqual(realVideoBuilds[0].init_image, realVideoBuilds[1].init_image, "second segment should use the previous video's final frame");
    assert.equal(realVideoBuilds[1].init_image, realVideoBuilds[2].init_image, "retry should reuse the saved boundary frame");

    const cinemaId = randomUUID();
    const common = { scene_prompt: "Walk slowly in the room.", references: [reference], loras: [], clothing: "" };
    db.enqueue(owner, "h3", { character_id: character, references: [reference], reference_views: { [reference]: "portrait" }, brief: "One story", seconds: 2, quality: "standard", seed: 21, still_only: false, auto_caption: false, loras: [], cinema: { shots: [{ ...common, direction: "Walk fast", seconds: 2 }, { ...common, direction: "Wave", seconds: 5, clothing: "blue jacket" }] } }, cinemaId);
    let film;
    for (let i = 0; i < 200; i++) { film = db.get("jobs", { id: cinemaId }); if (["complete", "failed"].includes(film.status)) break; await sleep(250); }
    assert.equal(film.status, "complete", `${film.error || "timed out"}\n${log}`);
    assert.equal(film.result.long_scene.segments.filter((part) => part.done).length, 2);
    assert.notEqual(film.result.long_scene.segments[0].opening_frame_id, film.result.long_scene.segments[1].opening_frame_id);
    assert.ok(rewrites.some((item) => item.mode === "i2i" && item.character_tags?.includes("the previous shot continuity reference")));
    assert.ok(rewrites.some((item) => item.mode === "i2i" && item.idea.includes("blue jacket")));
    assert.ok(rewrites.some((item) => item.mode === "i2v" && item.idea.includes("Walk fast") && !item.idea.includes("Walk slowly")));
    assert.ok(film.result.long_scene.segments[0].effective_directions.video.includes("Walk fast"));
    const filmStills = builds.filter((item) => item.mode === "i2i").slice(-2);
    assert.match(filmStills[0].prompt, /<Picture 1>: portrait view/);
    assert.match(filmStills[1].prompt, /<Picture 1>: portrait view/);
    assert.match(filmStills[1].prompt, /<Picture 2> is the previous shot's final frame/);
    assert.doesNotMatch(filmStills[1].prompt, /continuity reference — that exact face/);
    assert.equal(filmStills[0].ref_images.length, 1);
    assert.equal(filmStills[1].ref_images.length, 2, "the next opening frame must receive the previous tail as a separate reference");
    assert.ok(builds.some((item) => item.mode === "i2v" && item.duration === 5 && item.init_image !== "planned.png"));

    const enhanceId = randomUUID();
    db.enqueue(owner, "enhance", { asset_id: reference, strength: 0, scale: 2 }, enhanceId);
    let enhanced;
    for (let i = 0; i < 160; i++) { enhanced = db.get("jobs", { id: enhanceId }); if (["complete", "failed"].includes(enhanced.status)) break; await sleep(250); }
    assert.equal(enhanced.status, "complete", `${enhanced.error || "timed out"}\n${log}`);
    assert.equal(enhanced.result.asset_id, enhanceId);
    assert.equal(db.get("image_derivatives", { id: enhanceId, user_id: owner }).original_asset_id, reference);

    const fullFrameId = randomUUID();
    db.enqueue(owner, "h3", { character_id: character, references: [reference], brief: "A portrait", seconds: 2, quality: "high", seed: 17, still_only: true, still_quality: "full", auto_caption: false, loras: [] }, fullFrameId);
    let fullFrame;
    for (let i = 0; i < 160; i++) { fullFrame = db.get("jobs", { id: fullFrameId }); if (["complete", "failed"].includes(fullFrame.status)) break; await sleep(250); }
    assert.equal(fullFrame.status, "complete", `${fullFrame.error || "timed out"}\n${log}`);
    assert.equal(builds.filter((item) => item.mode === "i2i").at(-1).steps, 20);

    const editId = randomUUID();
    db.enqueue(owner, "image_edit", { asset_id: reference, prompt: "Turn to a side view" }, editId);
    let edited;
    for (let i = 0; i < 160; i++) { edited = db.get("jobs", { id: editId }); if (["complete", "failed"].includes(edited.status)) break; await sleep(250); }
    assert.equal(edited.status, "complete", `${edited.error || "timed out"}\n${log}`);
    assert.equal(edited.result.workflow["8"].inputs.prompt, "Turn to a side view");
    assert.equal(db.get("image_derivatives", { id: editId, user_id: owner }).original_asset_id, reference);
  } finally {
    child.kill(); await Promise.race([once(child, "exit"), sleep(5000)]).catch(() => {});
    await new Promise((resolve) => server.close(resolve));
    db.db.close(); delete process.env.STUDIO_DB_PATH;
    await rm(root, { recursive: true, force: true });
  }
});
