// Minimal stand-in for the RunPod ComfyUI pod, for dry runs of the Cinema pipeline without a GPU.
// Run it next to a worker copy with COMFY_URL=http://127.0.0.1:8189 COMFY_REMOTE=true COMFYUI_PASSWORD=x and DRY_OUT set; it records every submitted workflow to prompts.jsonl.
import http from "node:http";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
const out = process.env.DRY_OUT || "/dry/out"; mkdirSync(out, { recursive: true });
const history = {}; let prompts = 0;
const lists = {
  UNETLoader: { unet_name: [["minimax_h3_ref2va_fp8.safetensors", "minimax_h3_fl2va_fp8.safetensors", "minimax_h3_image_pruned_int8_convrot.safetensors"]] },
  CLIPLoader: { clip_name: [["qwen3vl_32b_minimax_h3.safetensors"]] },
  VAELoader: { vae_name: [["minimax_h3_video_vae.safetensors", "minimax_h3_audio_vae.safetensors", "minimax_h3_image_vae.safetensors"]] },
  LoraLoaderModelOnly: { lora_name: [["h3_image_character_swap_v1.safetensors"]] },
};
function dims(graph) {
  let w = 576, h = 1024, seconds = 5;
  for (const n of Object.values(graph)) {
    const i = n.inputs || {};
    if (typeof i.width === "number" && typeof i.height === "number") { w = i.width; h = i.height; }
    for (const k of ["length", "duration", "seconds"]) if (typeof i[k] === "number" && n.class_type?.includes("Video")) seconds = Math.max(1, Math.min(15, i[k] > 60 ? i[k] / 24 : i[k]));
  }
  return { w: w - (w % 2), h: h - (h % 2), seconds };
}
http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x"); const json = (o, s = 200) => { res.writeHead(s, { "Content-Type": "application/json" }); res.end(JSON.stringify(o)); };
  const body = await new Promise((r) => { const c = []; req.on("data", (d) => c.push(d)); req.on("end", () => r(Buffer.concat(c))); });
  const p = url.pathname;
  if (p === "/system_stats") return json({ system: {} });
  if (p.startsWith("/object_info/")) { const name = decodeURIComponent(p.slice(13)); return json({ [name]: { input: { required: lists[name] || {} } } }); }
  if (p === "/studio/assets/status") { const kind = url.searchParams.get("kind"), ext = url.searchParams.get("ext") || "bin", sha = url.searchParams.get("sha") || ""; return json({ exists: true, name: `${kind}_${sha.slice(0, 10)}.${ext}` }); }
  if (p === "/studio/assets/fetch") return json({ status: "complete", name: `lora_${randomUUID().slice(0, 6)}.safetensors` });
  if (p === "/yi/api/rewrite") { const b = JSON.parse(body.toString()); return json({ prompt: (b.mode === "i2v" ? "VIDEO: " : "STILL: ") + b.idea }); }
  if (p === "/yi/api/studio-h3-graph") {
    const b = JSON.parse(body.toString()); appendFileSync(`${out}/graphs.jsonl`, JSON.stringify({ mode: b.mode, width: b.width, height: b.height, duration: b.duration, steps: b.steps, loras: b.loras, prompt: b.prompt }) + String.fromCharCode(10));
    const g = { 1: { class_type: "MiniMaxH3ImageToVideo", inputs: { width: b.width, height: b.height, length: b.duration, prompt: b.prompt } }, 2: { class_type: "SaveVideo", inputs: { video: ["1", 0] } } };
    (b.loras || []).forEach((l, i) => { g[10 + i] = { class_type: "LoraLoaderModelOnly", inputs: { lora_name: l.name, strength_model: l.strength } }; });
    return json(g);
  }
  if (p === "/queue") return json({ queue_running: [], queue_pending: [] });
  if (p === "/interrupt") return json({});
  if (p === "/history") return json(history);
  if (p.startsWith("/history/")) { const id = decodeURIComponent(p.slice(9)); return json(history[id] ? { [id]: history[id] } : {}); }
  if (p === "/prompt") {
    const { prompt, client_id, extra_data } = JSON.parse(body.toString()); const id = randomUUID(); prompts++;
    appendFileSync(`${out}/prompts.jsonl`, JSON.stringify({ n: prompts, id, prompt }) + "\n");
    const still = Object.values(prompt).some((n) => n.class_type === "SaveImage");
    const file = `${id}.${still ? "png" : "mp4"}`; const d = dims(prompt);
    try {
      if (still) execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", `testsrc2=size=${d.w}x${d.h}:rate=1`, "-frames:v", "1", `${out}/${file}`]);
      else execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", `testsrc2=size=${d.w}x${d.h}:rate=24:duration=${d.seconds}`, "-f", "lavfi", "-i", `sine=frequency=440:duration=${d.seconds}`, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", `${out}/${file}`]);
    } catch (e) { console.error("fake media failed", e.message); return json({ error: "media" }, 500); }
    const outputs = { 99: still ? { images: [{ filename: file, subfolder: "", type: "output" }] } : { videos: [{ filename: file, subfolder: "", type: "output" }] } };
    setTimeout(() => { history[id] = { prompt: [prompts, id, prompt, extra_data || {}, []], outputs, status: { status_str: "success", completed: true, messages: [] } }; }, 700);
    console.log(`[fake pod] prompt ${prompts} ${still ? "still" : "video"} ${d.w}x${d.h} ${d.seconds}s`);
    return json({ prompt_id: id, number: prompts, node_errors: {} });
  }
  if (p === "/view") { const f = `${out}/${url.searchParams.get("filename")}`; if (!existsSync(f)) return json({ error: "missing" }, 404); res.writeHead(200, { "Content-Type": "application/octet-stream" }); return res.end(readFileSync(f)); }
  if (p === "/studio/assets") return json({ complete: true, name: "uploaded.bin" });
  console.log("[fake pod] unhandled", req.method, req.url); json({ error: "unhandled" }, 404);
}).listen(8189, "127.0.0.1", () => console.log("[fake pod] listening"));
