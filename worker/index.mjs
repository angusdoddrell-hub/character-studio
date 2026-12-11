import { createReadStream, existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import {
  mkdir,
  rm,
  stat,
  readFile,
  realpath,
  copyFile,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { download } from "./download.mjs";
import { workerConfig } from "./config.mjs";
import { mediaPath, mediaRoot } from "../lib/local-media.mjs";
import {
  query,
  get,
  insert,
  update,
  remove,
  claim,
  followup,
} from "../lib/local-db.mjs";
import { podHeaders, pushToPod, pullOutput, downloadLoraOnPod, downloadKnownLoraOnPod } from "./pod-client.mjs";
import { replacementAdapters, replacementPrompt, applyReplacementGraph } from "./h3-scene-replacement.mjs";
import {
  normalizeImage,
  validateReferenceImage,
  validateSafetensors,
  probe,
  burnVideoCaption,
  encodeH3Video,
  videoCaptionSample,
  lastFrame,
  joinH3Segments,
  cropToAspect,
  phoneFinish,
  videoPhoneFinish,
} from "./media.mjs";
import { resolveH3Models } from "./h3-models.mjs";
import { resolveH3ImageModels, swapPrompt, swapMegapixels, buildH3ImageSwapWorkflow, isH3ImageLora, loraType, generatePrompt, openingMoment, generateSize, buildH3ImageGenerateWorkflow } from "./h3-image-swap.mjs";
import {
  H3_PREVIEW_STEPS,
  h3StillSteps,
  optimizeH3PreviewGraph,
} from "./h3-workflows.mjs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { deepseek, Profile, CinemaPrompts } from "./deepseek.mjs";
import { writeQwen, qwenModel, deepseekPromptText } from "./qwen.mjs";
import { writeCaption } from "./captions.mjs";
import { assembleH3Directions, fitSceneTiming, retainScenePrompt, splitShotDirection, addExpressionDirection, applySoundscape, addLoraTriggers, keepShotContinuous, addIdentityDetails, addReferenceIdentity } from "./h3-prompt.mjs";
import { h3Resolution } from "../lib/h3-resolution.mjs";
import { cinemaReferences } from "../lib/cinema.mjs";
import { seedVrWorkflow } from "./seedvr-workflow.mjs";
import { comfyError } from "./comfy-error.mjs";
import { qwenImageEditWorkflow } from "./qwen-image-edit.mjs";
import { applyRenderEvent, renderNodes, watchRenderProgress } from "./h3-progress.mjs";
// In Docker the web app saves Settings to STUDIO_ENV_PATH; read them here too so a restart picks up a new pod URL or password.
if (process.env.STUDIO_ENV_PATH && existsSync(process.env.STUDIO_ENV_PATH)) {
  for (const [key, value] of Object.entries(parseEnv(readFileSync(process.env.STUDIO_ENV_PATH, "utf8")))) if (value !== "") process.env[key] = value;
}
if (!process.env.STUDIO_PASSWORD)
  throw Error("Set STUDIO_PASSWORD in .env.local");
const root = process.env.COMFY_ROOT || "/workspace/ComfyUI",
  comfy = (process.env.COMFY_URL || "http://127.0.0.1:8189").replace(/\/$/, ""),
  worker = randomUUID(),
  pidFile = path.resolve("data", "worker.pid"),
  config = workerConfig(),
  remote = process.env.COMFY_REMOTE === "true",
  workRoot = process.env.STUDIO_WORK_ROOT || path.join(root, "temp", "studio");
await mkdir(path.dirname(pidFile), { recursive: true });
await writeFile(pidFile, String(process.pid));
let ready = !remote,
  podOnline = !remote,
  engines = remote ? [] : [...config.engines, "h3-cancellation-v1", "openai-captions-v1", "h3-long-scene-v1", "h3-cinema-v1", "h3-cinema-v2"],
  stopping = false;
process.on("SIGTERM", () => (stopping = true));
process.on("SIGINT", () => (stopping = true));
async function api(endpoint, init = {}) {
  const res = await fetch(comfy + endpoint, {
    ...init,
    headers: { ...(remote ? podHeaders() : {}), ...init.headers },
    signal: init.signal ?? AbortSignal.timeout(30000),
  });
  if (!res.ok) {
    // ComfyUI explains a rejected workflow in the body; keep a short, readable part of it.
    let detail = "";
    if (endpoint.startsWith("/prompt")) try { const body = await res.json(); detail = Object.values(body.node_errors || {}).flatMap((node) => (node.errors || []).map((e) => `${node.class_type}: ${e.message} (${e.details || ""})`)).join("; ") || body.error?.message || ""; } catch { /* no readable body */ }
    throw Error(`ComfyUI ${endpoint.split("?")[0]} returned HTTP ${res.status}${detail ? ": " + detail.slice(0, 300) : ""}`);
  }
  return res.json();
}
// The global ComfyUI registry evaluates unrelated custom-node schemas, including optional plugins.
async function nodeSchemas(classes) {
  const names = [...new Set(classes)];
  const info = {};
  for (let offset = 0; offset < names.length; offset += 6) {
    const chunk = names.slice(offset, offset + 6);
    const entries = await Promise.all(
      chunk.map((name) => api("/object_info/" + encodeURIComponent(name))),
    );
    Object.assign(info, ...entries);
  }
  return info;
}
function owned(table, id, user) {
  const a = get(table, { id, user_id: user });
  if (!a) throw Error("Owned item not found");
  return a;
}
function patch(job, values) {
  let stageResult = values.result ?? job.result ?? {};
  if (job.kind === "h3" && values.stage && values.stage !== job.stage) {
    const now = Date.now();
    const timings = [...(stageResult.stage_timings ?? [])];
    if (stageResult.stage_started_at && job.stage) timings.push({ stage: job.stage, started_at: stageResult.stage_started_at, ended_at: now });
    stageResult = { ...stageResult, stage_started_at: now, stage_timings: timings.slice(-100), progress_stage: values.stage };
  }
  const res = update("jobs", job.id, {
    ...values,
    ...(job.kind === "h3" && values.stage && !values.status
      ? { result: stageResult }
      : {}),
    updated_at: new Date().toISOString(),
  });
  Object.assign(job, res);
}
class GenerationCancelled extends Error {}
async function checkCancellation(job) {
  if (job.kind !== "h3" || !get("jobs", { id: job.id })?.cancel_requested) return;
  if (!job.prompt_id && job.result?.submission_started)
    throw Error("Submission status is uncertain. Check the ComfyUI queue before assuming the render has stopped.");
  if (job.prompt_id) {
    const post = async (endpoint, body) => {
      const response = await fetch(comfy + endpoint, { method: "POST",
        headers: { ...(remote ? podHeaders() : {}), "Content-Type": "application/json" },
        body: JSON.stringify(body), signal: AbortSignal.timeout(30000) });
      if (!response.ok) throw Error(`Could not cancel on ComfyUI (HTTP ${response.status}).`);
    };
    const readQueue = async () => {
      const queue = await api("/queue");
      if (!Array.isArray(queue.queue_running) || !Array.isArray(queue.queue_pending))
        throw Error("ComfyUI returned an unreadable queue; cancellation could not be confirmed.");
      return queue;
    };
    const queue = await readQueue();
    if (queue.queue_pending?.some((entry) => entry[1] === job.prompt_id))
      await post("/queue", { delete: [job.prompt_id] });
    if (queue.queue_running?.some((entry) => entry[1] === job.prompt_id))
      await post("/interrupt", { prompt_id: job.prompt_id });
    for (let attempt = 0; attempt < 30; attempt++) {
      const current = await readQueue();
      if (![...current.queue_running, ...current.queue_pending].some((entry) => entry[1] === job.prompt_id))
        throw new GenerationCancelled("Generation cancelled.");
      await sleep(2000);
    }
    throw Error("ComfyUI did not confirm cancellation. Check its queue on the pod.");
  }
  throw new GenerationCancelled("Generation cancelled.");
}
async function fetchAsset(a, dest) {
  await copyFile(mediaPath(a.path), dest);
}
async function storeAsset(job, file, kind, name, id = job.id) {
  const ext = path.extname(file),
    key = `${job.user_id}/${id.replace(/^render-/, "")}${ext}`,
    size = (await stat(file)).size,
    target = mediaPath(key);
  await mkdir(path.dirname(target), { recursive: true });
  await copyFile(file, target);
  return insert(
    "assets",
    { id, user_id: job.user_id, kind, name, path: key, size, storage: "local" },
    true,
  );
}
async function profile(job, imageAsset, dir) {
  patch(job, { stage: "Writing character profile" });
  const { character_id, feedback } = job.payload;
  const existing = character_id ? owned("characters", character_id, job.user_id) : null;
  const profileRevision = existing && feedback ? {
    profile: Object.fromEntries([...Object.keys(Profile.shape), "preserve_details"].map((key) => [key, existing[key]])),
    feedback,
  } : undefined;
  const source = path.join(dir, "reference-upload"),
    png = path.join(dir, "reference.png");
  await fetchAsset(imageAsset, source);
  await normalizeImage(source, png);
  const image = `data:image/png;base64,${(await readFile(png)).toString("base64")}`;
  const local = !process.env.DEEPSEEK_API_KEY && await writeQwen({
    userId: job.user_id, jobId: job.id, purpose: "Character profile", keys: ["profile"],
    input: profileRevision || { task: "Create a profile using the reference image." }, image,
    requireVision: true, schema: Profile, maxTokens: 2000,
    format: "Use string keys name, username, bio, physical_description, hair_color, eye_color, clothing, distinctive_features, visual_prompt, plus a tags array of strings. Use 'not visible' for unknown appearance. Username uses lowercase letters, numbers, and underscores.",
  });
  if (!local) patch(job, { stage: "Writing character profile with DeepSeek" });
  const content = local || await deepseek(
      "Create an editable fictional character profile from the visible reference. Describe only visible traits. Do not identify the person or infer sensitive traits. Keep visual_prompt and appearance fields limited to the subject. Omit poses, activities, scene, camera and lighting. Keep stable appearance details concrete and concise; do not invent unseen clothing or features.",
      image,
      Profile,
      {
        userId: job.user_id,
        jobId: job.id,
        purpose: "Character profile",
        profileRevision,
      },
    );
  const appearance = [
    content.physical_description,
    content.hair_color && `Hair: ${content.hair_color}`,
    content.eye_color && `Eyes: ${content.eye_color}`,
    content.clothing && `Clothing: ${content.clothing}`,
    content.distinctive_features &&
      `Distinctive features: ${content.distinctive_features}`,
  ]
    .filter(Boolean)
    .join(". ");
  const values = { ...content, appearance, model: local ? qwenModel : (process.env.DEEPSEEK_MODEL || "deepseek-flash") };
  if (character_id) {
    if (!update("characters", character_id, values)) throw Error("Character unavailable.");
  } else {
    insert("characters", { id: job.id, user_id: job.user_id, asset_id: imageAsset.id, ...values }, true);
  }
  if (job.payload.render_after) {
    const id = followup(job.id);
    patch(job, { result: { ...job.result, render_job_id: id } });
  }
}
async function importFile(job, dir) {
  patch(job, { stage: "Downloading and validating linked file" });
  const raw = path.join(dir, "download"),
    kind = job.payload.kind;
  await download(
    job.payload.url,
    raw,
    kind === "image" ? 20 * 1024 ** 2 : 5 * 1024 ** 3,
  );
  let file;
  if (kind === "lora") {
    await validateSafetensors(raw);
    file = path.join(dir, "weights.safetensors");
    await copyFile(raw, file);
  } else if (kind === "image") {
    file = path.join(dir, "reference.png");
    await normalizeImage(raw, file);
  } else {
    const info = await probe(raw);
    if (
      !info.streams.some((s) => s.codec_type === "video") ||
      !(Number(info.format.duration) > 0)
    )
      throw Error("Invalid video duration or stream");
    file = path.join(dir, "motion.mp4");
    const { execFile } = await import("node:child_process"),
      { promisify } = await import("node:util");
    await promisify(execFile)(
      "ffmpeg",
      [
        "-y",
        "-v",
        "error",
        "-protocol_whitelist",
        "file,pipe",
        "-i",
        raw,
        "-an",
        "-vf",
        "scale='min(1920,iw)':'min(1920,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2:flags=lanczos",
        "-c:v",
        "libx264",
        "-crf",
        "16",
        "-preset",
        "fast",
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart",
        file,
      ],
      { timeout: 1800000 },
    );
  }
  const a = await storeAsset(job, file, kind, job.payload.name);
  if (kind === "lora") {
    let triggers = job.payload.trigger_words || "";
    const url = new URL(job.payload.url);
    const version = url.hostname.toLowerCase() === "civitai.com" && url.pathname.match(/^\/api\/download\/models\/(\d+)/)?.[1];
    if (!triggers && version) {
      try {
        const metadata = path.join(dir, "civitai-metadata.json");
        await download(`https://civitai.com/api/v1/model-versions/${version}`, metadata, 2 * 1024 ** 2);
        const data = JSON.parse(await readFile(metadata, "utf8"));
        if (Array.isArray(data.trainedWords)) triggers = data.trainedWords.filter((word) => typeof word === "string").join(", ").slice(0, 2000);
      } catch { /* A private or unavailable metadata API should not block an imported file. */ }
    }
    insert("lora_metadata", { id: a.id, user_id: job.user_id, source_url: job.payload.url, trigger_words: triggers, lora_type: job.payload.lora_type || "" }, true);
  }
  if (kind === "image") await profile(job, a, dir);
}
async function findSubmitted(key) {
  const queue = await api("/queue");
  for (const e of [
    ...(queue.queue_running || []),
    ...(queue.queue_pending || []),
  ])
    if (e[3]?.extra_pnginfo?.studio_job_id === key) return e[1];
  const h = await api("/history?max_items=1000");
  for (const [id, item] of Object.entries(h))
    if (item.prompt?.[3]?.extra_pnginfo?.studio_job_id === key) return id;
  return null;
}
async function renderWindow(
  job,
  dir,
  build,
  key,
  label,
  copy,
  model,
  attachments,
  h3 = false,
) {
  if (!h3) throw Error("Unsupported render pass.");
  const clientId = job.result?.submission_started ? job.result.render_client_id || worker : randomUUID();
  const early = [];
  const current = () => job.result?.render_progress?.[h3];
  const save = (pass) => patch(job, { result: { ...job.result, render_progress: { ...job.result?.render_progress, [h3]: pass } } });
  function receive({ type, data }) {
    if (!job.prompt_id) {
      if (early.length < 200) early.push({ type, data });
      return;
    }
    if (data.prompt_id !== job.prompt_id || !current()) return;
    const next = applyRenderEvent(current(), renderNodes(job.result.workflow || {}, h3), type, data);
    if (JSON.stringify(next) !== JSON.stringify(current())) {
      try { save(next); }
      catch (error) { console.warn("Could not save render progress", error.message); }
    }
  }
  let watcher;
  const connect = async () => {
    const nodes = renderNodes(job.result.workflow || {}, h3);
    save({ total: Object.keys(nodes).length, done: [], node: null, nodeType: null, step: null, ...current(), connected: false });
    watcher = watchRenderProgress(comfy, remote ? podHeaders() : {}, clientId, receive, () => {
      if (current()?.connected) {
        try { save({ ...current(), connected: false }); }
        catch (error) { console.warn("Could not update render progress connection", error.message); }
      }
    });
    await watcher.started;
  };
  try {
    return await executeRenderWindow(job, dir, build, key, label, copy, model, attachments, h3, {
      clientId, connect,
      flush: () => early.splice(0).forEach(receive),
      finish: () => {
        if (current()) save({ ...applyRenderEvent(current(), renderNodes(job.result.workflow || {}, h3), "execution_success", {}), connected: false });
      },
    });
  } finally {
    watcher?.close();
  }
}

async function executeRenderWindow(job, dir, build, key, label, copy, model, attachments, h3, progress) {
  await checkCancellation(job);
  const promptPurpose = job.kind === "image_edit" ? "Image editing" : job.kind === "enhance" ? "Image enhancement" : "Video generation";
  if (!job.prompt_id) {
    if (job.result?.submission_started) {
      const recovered = await findSubmitted(key);
      if (!recovered)
        throw Error(
          "Submission uncertain. Inspect the ComfyUI queue before retrying.",
        );
      patch(job, { prompt_id: recovered });
      await progress.connect();
    } else {
      const graph = await build();
      await checkCancellation(job);
      if (
        !get("ai_prompts", {
          job_id: job.id,
          provider: "RunPod / ComfyUI",
          purpose: promptPurpose,
        })
      )
        insert("ai_prompts", {
          id: randomUUID(),
          user_id: job.user_id,
          job_id: job.id,
          provider: "RunPod / ComfyUI",
          model,
          purpose: promptPurpose,
          system_prompt: null,
          user_prompt: JSON.stringify({
            positive: copy.prompt,
            negative: copy.negative,
          }),
          attachments: [
            ...attachments,
          ],
        });
      patch(job, {
        stage: "Submitting " + label,
        result: {
          ...job.result,
          submission_started: true,
          render_client_id: progress.clientId,
          workflow: graph,
          workflow_version: "your-imagination-140376a",
          render_progress: { ...job.result?.render_progress, [h3]: undefined },
        },
      });
      let submitted;
      try {
        await progress.connect();
        submitted = await api("/prompt", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            prompt: graph,
            client_id: progress.clientId,
            extra_data: { extra_pnginfo: { studio_job_id: key } },
          }),
        });
        if (
          !submitted.prompt_id ||
          Object.keys(submitted.node_errors || {}).length
        )
          throw Error("ComfyUI rejected workflow");
      } catch (error) {
        if (
          /ComfyUI rejected workflow|ComfyUI \/prompt returned HTTP 4\d\d/.test(
            error.message,
          )
        )
          patch(job, { result: { ...job.result, submission_started: false } });
        throw error;
      }
      patch(job, { prompt_id: submitted.prompt_id });
      progress.flush();
      await checkCancellation(job);
    }
  } else await progress.connect();
  patch(job, { stage: "Submitted " + label + " to ComfyUI" });
  let complete;
  let nextQueueCheck = 0;
  let nextLogCheck = 0;
  let missingChecks = 0;
  const deadline = Date.now() + 7200000;
  while (Date.now() < deadline) {
    await checkCancellation(job);
    if (remote && Date.now() >= nextLogCheck) {
      nextLogCheck = Date.now() + 15000;
      try {
        const logs = await api("/internal/logs/raw", { signal: AbortSignal.timeout(2500) });
        const entry = (logs.entries || []).slice(-100).reverse().find((item) =>
          Date.parse(item.t.endsWith("Z") ? item.t : `${item.t}Z`) >= (job.result?.render_started_at ?? 0) &&
          /Requested to load|prepared for dynamic VRAM loading|CLIP\/text encoder model load device|Model storage policy|VAE load device/i.test(item.m || ""));
        if (entry) {
          const message = String(entry.m).replace(/\x1b\[[0-9;]*m/g, "").replace(/paths=\[.*$/, "").trim().slice(0, 200);
          const value = { text: message, at: entry.t };
          if (JSON.stringify(job.result?.pod_message) !== JSON.stringify(value))
            patch(job, { result: { ...job.result, pod_message: value } });
        }
      } catch { /* Diagnostics must never interrupt a render. */ }
    }
    const h = await api(`/history/${encodeURIComponent(job.prompt_id)}`),
      item = h[job.prompt_id];
    if (item?.status?.status_str === "error") {
      patch(job, {
        prompt_id: null,
        result: { ...job.result, submission_started: false },
      });
      const detail = item.status.messages?.findLast(([type]) => type === "execution_error")?.[1];
      throw Error(comfyError(detail));
    }
    if (item?.status?.completed) {
      complete = item;
      progress.finish();
      break;
    }
    if (remote && !item && Date.now() >= nextQueueCheck) {
      const queue = await api("/queue");
      if (!Array.isArray(queue.queue_running) || !Array.isArray(queue.queue_pending))
        throw Error("ComfyUI returned an unreadable queue. Retry to check the existing prompt.");
      const running = queue.queue_running.some((entry) => entry[1] === job.prompt_id);
      const pending = queue.queue_pending.some((entry) => entry[1] === job.prompt_id);
      missingChecks = running || pending ? 0 : missingChecks + 1;
      if (missingChecks >= 3) {
        // A prompt can finish between the history and queue requests.
        const history = await api("/history/" + encodeURIComponent(job.prompt_id));
        if (history[job.prompt_id]) continue;
        patch(job, {
          prompt_id: null,
          result: { ...job.result, missing_prompt_id: job.prompt_id, submission_started: false },
        });
        throw Error("ComfyUI lost this prompt from its queue and history. Retry to upload the inputs and submit this pass again.");
      }
      const stage = running ? "Rendering " + label : pending ? "Queued on ComfyUI · " + label : "Checking missing ComfyUI prompt · " + label;
      if (job.stage !== stage) patch(job, { stage });
      nextQueueCheck = Date.now() + 15000;
    }
    await sleep(5000);
  }
  if (!complete) throw Error("Render timeout");
  const f = Object.values(complete.outputs || {})
    .flatMap((o) => [
      ...(o.videos || []),
      ...(o.images || []),
      ...(o.gifs || []),
    ])
    .find((f) => f.type === "output" && (h3 === "still" ? /\.png$/i : /\.(mp4|webm)$/i).test(f.filename));
  if (!f) throw Error(h3 === "still" ? "No still image output" : "No video output");
  let renderedOutput;
  if (remote) {
    if (h3) patch(job, { stage: "Downloading " + label + " from the pod" });
    renderedOutput = path.join(dir, h3 === "still" ? "still-raw.png" : "generation-raw.mp4");
    await pullOutput(comfy, f, renderedOutput);
  } else {
    const base = await realpath(path.join(root, "output"));
    renderedOutput = await realpath(
      path.resolve(base, f.subfolder || "", f.filename),
    );
    if (!renderedOutput.startsWith(base + path.sep))
      throw Error("Unsafe output path");
  }
  return renderedOutput;
}

async function renderH3(job, dir, override, segment) {
  if (!remote) throw Error("Connect an H3 RunPod pod first.");
  const p = override || job.payload;
  const character = owned("characters", p.character_id, job.user_id);
  const models = job.result?.models || resolveH3Models(await nodeSchemas(["UNETLoader", "CLIPLoader", "VAELoader"]));
  let prompts = job.result?.prompts || p.prepared_prompts;
  if (!prompts) {
    patch(job, { stage: "Preparing scene prompts" });
    const roles = p.references.map((id) => id === p.scene_asset_id ? "scene" : id === p.continuity_asset_id ? "continuity" : "identity");
    const referenceViews = p.references.map((id, index) => roles[index] === "identity" ? (p.reference_views?.[id] || "unlabeled") : "unlabeled");
    const referenceTags = roles.map((role) => role === "scene" ? "the scene reference image" : role === "continuity" ? "the previous shot continuity reference" : character.name);
    let direction = splitShotDirection(p.brief);
    let effectiveScene = p.cinema_shot ? fitSceneTiming(p.scene_prompt || "", p.seconds) : (p.scene_prompt || "");
    if (p.cinema_override && (p.cinema_override.special || p.cinema_override.clothing)) {
      let resolved = job.result?.cinema_resolved;
      if (!resolved) {
        patch(job, { stage: "Applying shot instructions with DeepSeek" });
        try {
          resolved = await deepseek(deepseekPromptText(job.user_id, "cinema_resolve"), null, CinemaPrompts, { userId: job.user_id, jobId: job.id, purpose: "Cinema instruction resolution", editorInput: p.cinema_override });
        } catch (error) { throw Error(`DeepSeek could not apply the shot instructions: ${error.message}`); }
        patch(job, { result: { ...job.result, cinema_resolved: resolved } });
      }
      direction = { still: resolved.image, video: resolved.video };
      effectiveScene = "";
    }
    const format = (body) => api("/yi/api/rewrite", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ recipe: "h3", ...body }),
    });
    const [still, video] = await Promise.all([
      format({ idea: assembleH3Directions(effectiveScene, direction.still), mode: "i2i", h3_path: "r2va", ref_count: roles.length,
        scene_flags: roles.map((role) => role === "scene"),
        character_tags: referenceTags }),
      // The graph uses FL2VA, but only supplies a first frame. The formatter's
      // fl2va mode incorrectly assumes a second, final-frame reference.
      format({ idea: assembleH3Directions(effectiveScene, direction.video), mode: "i2v", h3_path: "i2v", has_image: true, duration: p.seconds, want_audio: true, ...(p.audio_direction ? { soundscape: p.audio_direction } : {}) }),
    ]);
    const sceneIndex = roles.indexOf("scene");
    const sceneDirection = sceneIndex < 0 ? "" : `\n<Picture ${sceneIndex + 1}> is the scene reference: match its visible setting, background, camera composition, and the subject's pose and body placement as closely as possible. Use the character references for identity and appearance. Respect explicit user changes.`;
    const continuityIndex = roles.indexOf("continuity");
    const continuityDirection = continuityIndex < 0 ? "" : `\n<Picture ${continuityIndex + 1}> is the preceding shot's final frame: preserve the character and outfit unless an explicit clothing change is requested. ${sceneIndex < 0 ? "Keep the setting and lighting unless the shot direction asks for a change." : "Use the scene reference for the new setting, pose and composition."}`;
    if (!still.prompt?.trim() || !video.prompt?.trim()) throw Error("The pod did not return both H3 prompts.");
    const replacement = p.still_method === "replacement" && !p.continuity_asset_id;
    // The scene image supplies composition. Its saved motion prompt remains in
    // the video prompt; only an explicit shot direction changes the still.
    // A cinema shot's action describes the whole clip, so its frame keeps the scene's own pose and uses only the first moment of a custom shot.
    const replacementDirection = p.cinema_shot ? (p.scene_asset_id ? "" : openingMoment(direction.still)) : direction.still.trim();
    const swap = p.still_method === "swap" && !p.continuity_asset_id;
    if (swap && !p.scene_asset_id && !replacementDirection && !p.setting) throw Error("Without a scene, describe the photo in the shot direction.");
    const stillPrompt = swap ? (p.scene_asset_id ? swapPrompt({ direction: replacementDirection, scene: effectiveScene, outfit: p.outfit, makeup: p.makeup, background: Boolean(p.background_asset_id) }) : generatePrompt({ direction: replacementDirection, outfit: p.outfit, makeup: p.makeup, setting: p.setting, background: Boolean(p.background_asset_id) })) : replacement ? addLoraTriggers(replacementPrompt({ count: roles.filter(r => r === "identity").length, scene: Boolean(p.scene_asset_id), direction: replacementDirection, identity: p.identity_details }), p.comparison_prompt_loras || p.loras, "still") : addLoraTriggers(addIdentityDetails(addReferenceIdentity(retainScenePrompt(still.prompt + sceneDirection + continuityDirection, effectiveScene), roles, referenceViews, referenceTags), p.identity_details), p.comparison_prompt_loras || p.loras, "still");
    prompts = { still: p.previous_still_prompt || stillPrompt, video: addLoraTriggers(addIdentityDetails(keepShotContinuous(addExpressionDirection(applySoundscape(retainScenePrompt(video.prompt, effectiveScene), p.audio_direction, `${effectiveScene}\n${p.brief || ""}`))), p.identity_details, "video"), p.loras, "video"), provider: "Scene and reference images" };
    if (!prompts.still?.trim() || !prompts.video?.trim()) throw Error("The pod did not return both H3 prompts.");
  }
  if (!job.result?.prompts) patch(job, { result: { ...job.result, models, prompts } });
  // A LoRA counts as an image LoRA by the type chosen when it was added, else by its name.
  const isImageLoraAsset = (j, id) => { const asset = owned("assets", id, j.user_id); return loraType({ name: asset.name, lora_type: get("lora_metadata", { id, user_id: j.user_id })?.lora_type }) === "image" && !/character swap/i.test(asset.name); };
  const stage = async (id, index, preserveOriginal = false) => {
    const asset = owned("assets", id, job.user_id);
    if (asset.kind !== "image") throw Error("Expected a reference image.");
    if (preserveOriginal) {
      const original = mediaPath(asset.path);
      await validateReferenceImage(original);
      return pushToPod(comfy, original, "image");
    }
    const file = path.join(dir, "reference-" + index + ".png");
    await normalizeImage(mediaPath(asset.path), file);
    return pushToPod(comfy, file, "image");
  };
  // Library LoRAs reach the pod by direct Hugging Face download when possible, otherwise by upload.
  const stagePodLoras = async (selected, still) => {
    const staged = [];
    for (const [index, lora] of selected.entries()) {
      const asset = owned("assets", lora.asset_id, job.user_id);
      const imported = get("jobs", { id: lora.asset_id, user_id: job.user_id, kind: "import", status: "complete" });
      const source = get("lora_metadata", { id: lora.asset_id, user_id: job.user_id })?.source_url || imported?.payload?.url;
      let direct = false;
      try { direct = new URL(source).hostname.toLowerCase() === "huggingface.co"; } catch {}
      const label = `${still ? "opening-frame" : "video"} LoRA ${index + 1}/${selected.length}: ${asset.name}`;
      patch(job, { stage: `${direct ? "Downloading" : "Uploading"} ${label}` });
      const file = mediaPath(asset.path);
      await validateSafetensors(file);
      const name = direct
        ? await downloadLoraOnPod(comfy, file, source, (bytes, total) => {
            const stage = `Downloading ${label} · ${Math.floor(bytes / total * 100)}%`;
            if (job.stage !== stage) patch(job, { stage });
          }, () => checkCancellation(job))
        : await pushToPod(comfy, file, "lora");
      staged.push({ name, strength: lora.weight });
    }
    return staged;
  };
  const frameId = p.first_frame_id || p.shot_frame_id || job.result?.frame_id || randomUUID();
  const graphFor = (params, signal) => api("/yi/api/studio-h3-graph", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
    signal,
  });
  const parameters = (phase) => ({
    mode: phase === "still" ? "i2i" : "i2v",
    h3_path: phase === "still" ? "r2va" : "fl2va",
    ref_unet: models.ref, unet: models.video, clip: models.clip,
    vae: models.vae, audio_vae: models.audioVae,
    ...h3Resolution(p, phase),
    duration: p.seconds, seed: p.seed,
    steps: phase === "still" ? h3StillSteps(p) : 8,
    prompt: prompts[phase],
  });
  for (const phase of ["still", "video"]) {
    await checkCancellation(job);
    if (phase === "still" && (p.first_frame_id || (p.shot_frame_id ? job.result?.current_shot_frame_id === p.shot_frame_id : job.result?.frame_id))) continue;
    if (phase === "video" && p.still_only) break;
    const still = phase === "still";
    const build = async () => {
      patch(job, { stage: still ? "Uploading opening-frame references" : "Uploading the first frame for video" });
      const planVideoNodes = async () => {
        // Building a graph does not queue a render. Count the video nodes before its input exists.
        const planned = (p.loras || []).filter((lora) => lora.stage === "video" && lora.weight !== 0)
          .map((lora, i) => ({ name: `planned-${i}.safetensors`, strength: lora.weight }));
        const plan = await graphFor({ ...parameters("video"), init_image: "planned.png", loras: planned }, AbortSignal.timeout(3000)).catch(() => null);
        if (plan) patch(job, { result: { ...job.result, planned_video_nodes: Object.keys(renderNodes(plan, "video")).length } });
      };
      if (still && p.still_method === "swap" && !p.continuity_asset_id) {
        const identity = p.references.find((id) => id !== p.scene_asset_id && id !== p.continuity_asset_id);
        if (!identity) throw Error("H3 Image needs a character reference.");
        // Models cached from an earlier frame of this film may have been resolved without the swap LoRA (a new-photo shot), so resolve again when a swap needs it.
        const imageModels = (job.result?.image_models && (!p.scene_asset_id || job.result.image_models.lora)) ? job.result.image_models : resolveH3ImageModels(await nodeSchemas(["UNETLoader", "CLIPLoader", "VAELoader", "LoraLoaderModelOnly"]), { swap: Boolean(p.scene_asset_id) });
        if (!p.scene_asset_id) {
          // No scene: write a new photo from the shot direction, with the character as <Picture 1>.
          const reference = await stage(identity, 0, true);
          const background = p.background_asset_id ? await stage(p.background_asset_id, "background", true) : undefined;
          const extra = await stagePodLoras((p.loras || []).filter((lora) => lora.stage === "still" && lora.weight !== 0 && isImageLoraAsset(job, lora.asset_id)), true);
          patch(job, { result: { ...job.result, image_models: imageModels } });
          if (!p.still_only) await planVideoNodes();
          return buildH3ImageGenerateWorkflow({ models: imageModels, reference, background, prompt: prompts.still, ...generateSize(p), seed: p.seed, loras: extra, output: "studio/" + job.id + "-gen" });
        }
        // Video is always 9:16 and centre-crops its first frame, so swap only the part that survives.
        const sceneAsset = owned("assets", p.scene_asset_id, job.user_id);
        const cropped = path.join(dir, "scene-9x16.png");
        await cropToAspect(mediaPath(sceneAsset.path), cropped, 9, 16);
        const scene = await pushToPod(comfy, cropped, "image");
        const reference = await stage(identity, 0, true);
        const background = p.background_asset_id ? await stage(p.background_asset_id, "background", true) : undefined;
        // Only library LoRAs named "[H3 Image] ..." are made for this model; Ref2VA adapters would corrupt it.
        const stillLoras = (p.loras || []).filter((lora) => lora.stage === "still" && lora.weight !== 0);
        const compatible = stillLoras.filter((lora) => isImageLoraAsset(job, lora.asset_id));
        const skipped = stillLoras.length - compatible.length;
        const extra = await stagePodLoras(compatible, true);
        patch(job, { result: { ...job.result, image_models: imageModels,
          ...(skipped ? { swap_notice: `${skipped} first-frame LoRA${skipped === 1 ? " was" : "s were"} not applied: only LoRAs marked for Image work with the H3 Image swap.` } : {}) } });
        if (!p.still_only) await planVideoNodes();
        return buildH3ImageSwapWorkflow({ models: imageModels, scene, reference, background, prompt: prompts.still, megapixels: swapMegapixels(p), seed: p.seed, loras: extra, output: `studio/${job.id}-swap` });
      }
      const params = parameters(phase);
      const replacement = still && p.still_method === "replacement" && !p.continuity_asset_id;
      const characterRefs = replacement ? p.references.filter(id => id !== p.scene_asset_id) : p.references;
      if (still) params.ref_images = await Promise.all(characterRefs.map((id, index) => stage(id, index, replacement)));
      else params.init_image = await stage(frameId, 0);
      params.loras = await stagePodLoras((p.loras || []).filter((lora) => lora.stage === phase && lora.weight !== 0), still);
      let sceneImage;
      if (replacement) {
        if (!params.ref_images.length) throw Error("The replacement workflow needs a character reference image.");
        if (p.scene_asset_id) sceneImage = await stage(p.scene_asset_id, "scene", true);
        for (const [index, adapter] of replacementAdapters.entries()) {
          patch(job, { stage: `Preparing replacement adapter ${index + 1}/${replacementAdapters.length}` });
          const name = await downloadKnownLoraOnPod(comfy, adapter, (bytes, total) => {
            const stage = `Downloading replacement adapter ${index + 1}/${replacementAdapters.length} · ${Math.floor(bytes / total * 100)}%`;
            if (job.stage !== stage) patch(job, { stage });
          }, () => checkCancellation(job));
          params.loras.push({ name, strength: 1 });
        }
      }
      const graph = await graphFor(params);
      if (replacement) applyReplacementGraph(graph, { scene: sceneImage, width: params.width, height: params.height });
      if (still && !p.still_only) await planVideoNodes();
      if (still && !replacement && h3StillSteps(p) === H3_PREVIEW_STEPS) {
        // The upstream graph clamps stills to 20 steps; keep standalone previews fast.
        optimizeH3PreviewGraph(graph);
      }
      const applied = Object.values(graph).filter((node) => node.class_type === "LoraLoaderModelOnly");
      if (params.loras.some((lora) => !applied.some((node) => node.inputs.lora_name === lora.name && node.inputs.strength_model === lora.strength)))
        throw Error("The H3 workflow rejected one of the selected LoRAs.");
      return graph;
    };
    const raw = await renderWindow(job, dir, build, job.id + (segment ? `-segment-${segment.index}` : "") + "-" + phase,
      "H3 " + phase, { prompt: prompts[phase], negative: "" },
      still ? models.ref : models.video, [], phase);
    if (still) {
      patch(job, { stage: "Saving the opening frame" });
      let saved = raw;
      if (p.phone_finish && p.still_method === "swap" && !p.continuity_asset_id) {
        saved = path.join(dir, "still-phone.png");
        await phoneFinish(raw, saved);
      }
      await storeAsset(job, saved, "image", character.name + " opening frame", frameId);
      patch(job, { prompt_id: null, result: { ...job.result, frame_id: job.result?.frame_id || frameId, ...(p.shot_frame_id ? { current_shot_frame_id: frameId } : {}), submission_started: false } });
    } else {
      const output = path.join(dir, "h3.mp4");
      let captioned = false;
      // Optional handheld-phone finish; it runs before captioning so the caption stays crisp.
      let source = raw;
      if (p.video_finish) {
        patch(job, { stage: "Applying the phone-video finish" });
        try {
          source = path.join(dir, "h3-phone.mp4");
          await videoPhoneFinish(raw, source, { phase: ((p.seed || 0) % 997) / 7 });
        } catch (error) {
          console.error("Phone-video finish failed", job.id, error.message);
          source = raw;
          patch(job, { result: { ...job.result, finish_notice: `The video was saved without the phone finish: ${String(error.message).slice(0, 180)}` } });
        }
      }
      if (p.auto_caption) {
        patch(job, { stage: "Adding an AI caption" });
        try {
          const image = await videoCaptionSample(source, path.join(dir, "caption-sample.jpg"));
          const { caption, provider } = await writeCaption({
            provider: p.caption_provider || "auto",
            userId: job.user_id, jobId: job.id, description: p.brief, image,
          });
          await encodeH3Video(source, output, p.seconds, caption);
          captioned = true;
          patch(job, { result: { ...job.result, caption_notice: `Caption added by ${provider}.` } });
        } catch (error) {
          console.error("Automatic caption failed", job.id, error.message);
          patch(job, { result: { ...job.result, caption_notice: `The video was saved without a caption: ${String(error.message).slice(0, 180)}` } });
        }
      }
      patch(job, { stage: "Encoding and saving the video" });
      if (!captioned) await encodeH3Video(source, output, p.seconds);
      const asset = await storeAsset(job, output, "video", character.name + (segment ? ` segment ${segment.index + 1}.mp4` : " H3 video.mp4"), segment?.asset_id || job.id);
      if (segment) return { asset, prompts, frameId };
      insert("generations", { id: job.id, user_id: job.user_id, character_id: character.id, job_id: job.id,
        asset_id: asset.id, caption: p.brief.slice(0, 120), prompt: prompts.video,
        settings: { ...p, mode: "h3", first_frame_id: frameId }, workflow_version: "your-imagination-140376a" }, true);
    }
  }
}

// Cinema renders every opening frame first (H3 Image only), then every video, so each model loads once.
// Shots may arrive with an approved first_frame_id from the storyboard; those frames are not redone.
async function renderCinema(job, dir) {
  const p = job.payload;
  const shots = p.cinema.shots;
  const character = owned("characters", p.character_id, job.user_id);
  if (!job.result?.long_scene) {
    patch(job, { result: { ...job.result, long_scene: { current_key: "", segments: shots.map((shot) => ({ asset_id: randomUUID(), end_frame_id: randomUUID(), opening_frame_id: shot.first_frame_id || randomUUID(), frame_done: Boolean(shot.first_frame_id), done: false })) } } });
  }
  const shotPayload = (index, extra) => {
    const shot = shots[index];
    // A scene image already fixes the camera, so an old "Camera: ..." prefix is dropped for scene shots.
    const action = shot.scene_asset_id ? String(shot.direction || "").replace(/^\s*Camera:[^.]*\.\s*/i, "") : shot.direction;
    const brief = [action, shot.clothing ? `Her outfit stays the same throughout: ${shot.clothing}.` : ""].filter(Boolean).join(" ");
    return { ...p, brief, seconds: shot.seconds, still_method: "swap", scene_prompt: shot.scene_prompt, scene_asset_id: shot.scene_asset_id || undefined,
      continuity_asset_id: undefined, cinema_shot: true, outfit: shot.clothing || "", makeup: shot.makeup || "", background_asset_id: shot.background_asset_id, setting: shot.scene_asset_id ? "" : (shot.location || shot.location_description || ""), references: shot.references, loras: shot.loras, cinema_override: undefined, auto_caption: false,
      audio_direction: shot.sound || p.audio_direction || "", seed: (p.seed + index) % 2147483647, ...extra };
  };
  const begin = (key) => {
    const state = job.result.long_scene;
    if (state.current_key === key) return;
    if (job.prompt_id || job.result?.submission_started) throw Error("A previous shot may still be running on the pod. Check its queue before retrying.");
    patch(job, { result: { ...job.result, long_scene: { ...state, current_key: key }, prompts: null, cinema_resolved: null, render_progress: {}, planned_video_nodes: null } });
  };
  const update = (index, values) => {
    const state = job.result.long_scene;
    patch(job, { prompt_id: null, result: { ...job.result, submission_started: false, long_scene: { ...state, segments: state.segments.map((item, i) => i === index ? { ...item, ...values } : item) } } });
  };
  for (let index = 0; index < shots.length; index++) {
    const segment = job.result.long_scene.segments[index];
    if (segment.frame_done) continue;
    await checkCancellation(job);
    begin(`frame:${index}`);
    patch(job, { stage: `Opening frame for shot ${index + 1} of ${shots.length}` });
    await renderH3(job, dir, shotPayload(index, { still_only: true, shot_frame_id: segment.opening_frame_id, first_frame_id: undefined }), { ...segment, index });
    update(index, { frame_done: true, still_prompt: job.result?.prompts?.still });
  }
  if (p.cinema.frames_only) { patch(job, { stage: "Opening frames ready" }); return; }
  for (let index = 0; index < shots.length; index++) {
    const segment = job.result.long_scene.segments[index];
    if (segment.done) continue;
    await checkCancellation(job);
    begin(`video:${index}`);
    patch(job, { stage: `Video for shot ${index + 1} of ${shots.length}` });
    const rendered = await renderH3(job, dir, shotPayload(index, { still_only: false, first_frame_id: segment.opening_frame_id, shot_frame_id: undefined }), { ...segment, index });
    update(index, { done: true, video_prompt: rendered.prompts.video });
  }
  await checkCancellation(job);
  patch(job, { stage: "Joining the shots" });
  const segments = job.result.long_scene.segments;
  const sources = segments.map((segment) => mediaPath(owned("assets", segment.asset_id, job.user_id).path));
  const joined = path.join(dir, "cinema.mp4");
  await joinH3Segments(sources, joined);
  await checkCancellation(job);
  let final = joined;
  if (p.auto_caption) {
    patch(job, { stage: "Adding an AI caption" });
    try {
      const image = await videoCaptionSample(joined, path.join(dir, "caption-sample.jpg"));
      const { caption, provider } = await writeCaption({ provider: p.caption_provider || "auto", userId: job.user_id, jobId: job.id, description: p.brief, image });
      final = path.join(dir, "cinema-captioned.mp4");
      await encodeH3Video(joined, final, shots.reduce((total, shot) => total + shot.seconds, 0), caption);
      patch(job, { result: { ...job.result, caption_notice: `Caption added by ${provider}.` } });
    } catch (error) {
      final = joined;
      patch(job, { result: { ...job.result, caption_notice: `The video was saved without a caption: ${String(error.message).slice(0, 180)}` } });
    }
  }
  const asset = await storeAsset(job, final, "video", `${character.name} cinema.mp4`);
  insert("generations", { id: job.id, user_id: job.user_id, character_id: character.id, job_id: job.id, asset_id: asset.id, caption: (p.brief || shots.map((shot) => shot.direction || shot.location).filter(Boolean).join(" · ")).slice(0, 120) || "Cinema", prompt: segments.map((item) => item.video_prompt).join("\n\n"), settings: { ...p, mode: "h3" }, workflow_version: "your-imagination-140376a" }, true);
}

async function renderLongScene(job, dir) {
  const p = job.payload;
  const cinema = Boolean(p.cinema);
  const shots = cinema ? p.cinema.shots : p.long_scene.segment_directions.map((direction) => ({ direction, seconds: p.seconds }));
  const directions = shots.map((shot) => shot.direction);
  const character = owned("characters", p.character_id, job.user_id);
  if (!job.result?.long_scene) {
    patch(job, { result: { ...job.result, long_scene: { current_index: 0, segments: directions.map(() => ({ asset_id: randomUUID(), end_frame_id: randomUUID(), ...(cinema ? { opening_frame_id: randomUUID() } : {}), done: false })) } } });
  }
  for (let index = 0; index < directions.length; index++) {
    await checkCancellation(job);
    let state = job.result.long_scene;
    if (state.segments[index].done) continue;
    if (state.current_index !== index) {
      if (job.prompt_id || job.result?.submission_started) throw Error("A previous segment may still be running on the pod. Check its queue before retrying.");
      state = { ...state, current_index: index };
      patch(job, { stage: `Preparing segment ${index + 1} of ${directions.length}`, result: { ...job.result, long_scene: state, prompts: null, cinema_resolved: null, render_progress: {}, planned_video_nodes: null } });
    }
    const previous = index ? state.segments[index - 1] : null;
    if (previous && !previous.done) throw Error("Previous segment is incomplete.");
    const direction = directions[index].trim();
    const shot = shots[index];
    const brief = cinema
      ? [p.brief, `Shot ${index + 1} of ${shots.length}. Preserve the character and outfit unless an explicit outfit change is requested.`, direction ? `Shot direction: ${direction}` : "Use subtle, natural movement.", shot.clothing ? `Outfit for this shot: ${shot.clothing}. This outfit overrides clothing from reference images.` : ""].filter(Boolean).join("\n\n")
      : [p.brief, `Segment ${index + 1} of ${directions.length}. Continue the same scene, outfit, character and lighting with natural movement.`, direction ? `This segment: ${direction}` : "Keep the action moving with a subtle, natural variation."].filter(Boolean).join("\n\n");
    const segmentPayload = cinema
      ? { ...p, brief, seconds: shot.seconds, scene_prompt: shot.scene_prompt, scene_asset_id: shot.scene_asset_id, continuity_asset_id: previous?.end_frame_id, references: cinemaReferences(shot.references, shot.scene_asset_id, previous?.end_frame_id), loras: shot.loras, cinema_override: { overall: p.brief, scene: shot.scene_prompt, special: direction, clothing: shot.clothing, seconds: shot.seconds }, shot_frame_id: state.segments[index].opening_frame_id, first_frame_id: undefined, auto_caption: false, seed: (p.seed + index) % 2147483647 }
      : { ...p, brief, first_frame_id: previous?.end_frame_id || p.first_frame_id, auto_caption: false, seed: (p.seed + index) % 2147483647 };
    const rendered = await renderH3(job, dir, segmentPayload, { ...state.segments[index], index });
    await checkCancellation(job);
    patch(job, { stage: `Saving segment ${index + 1} of ${directions.length}` });
    const tail = path.join(dir, `segment-${index}-last.png`);
    await lastFrame(mediaPath(rendered.asset.path), tail);
    await storeAsset(job, tail, "image", `${character.name} segment ${index + 1} final frame`, state.segments[index].end_frame_id);
    const segments = state.segments.map((item, i) => i === index ? { ...item, done: true, still_prompt: rendered.prompts.still, video_prompt: rendered.prompts.video, ...(cinema && job.result?.cinema_resolved ? { effective_directions: job.result.cinema_resolved } : {}) } : item);
    patch(job, { prompt_id: null, result: { ...job.result, submission_started: false, long_scene: { ...state, segments } } });
  }
  await checkCancellation(job);
  patch(job, { stage: "Joining long scene segments" });
  const segments = job.result.long_scene.segments;
  const sources = segments.map((segment) => mediaPath(owned("assets", segment.asset_id, job.user_id).path));
  const joined = path.join(dir, "long-scene.mp4");
  await joinH3Segments(sources, joined);
  await checkCancellation(job);
  let final = joined;
  if (p.auto_caption) {
    patch(job, { stage: "Adding an AI caption" });
    try {
      const image = await videoCaptionSample(joined, path.join(dir, "caption-sample.jpg"));
      const { caption, provider } = await writeCaption({ provider: p.caption_provider || "auto", userId: job.user_id, jobId: job.id, description: p.brief, image });
      final = path.join(dir, "long-scene-captioned.mp4");
      await encodeH3Video(joined, final, shots.reduce((total, shot) => total + shot.seconds, 0), caption);
      patch(job, { result: { ...job.result, caption_notice: `Caption added by ${provider}.` } });
    } catch (error) {
      final = joined;
      patch(job, { result: { ...job.result, caption_notice: `The video was saved without a caption: ${String(error.message).slice(0, 180)}` } });
    }
  }
  const asset = await storeAsset(job, final, "video", `${character.name} ${cinema ? "cinema" : "long scene"}.mp4`);
  insert("generations", { id: job.id, user_id: job.user_id, character_id: character.id, job_id: job.id, asset_id: asset.id, caption: p.brief.slice(0, 120), prompt: segments.map((item) => item.video_prompt).join("\n\n"), settings: { ...p, mode: "h3", first_frame_id: job.result.frame_id }, workflow_version: "your-imagination-140376a" }, true);
}

async function enhanceImage(job, dir) {
  if (job.result?.asset_id) return;
  if (!remote) throw Error("Connect a compatible RunPod pod first.");
  const source = owned("assets", job.payload.asset_id, job.user_id);
  if (source.kind !== "image") throw Error("Image unavailable.");
  let ready;
  try { ready = await api("/yi/api/studio-seedvr2-ready"); }
  catch { throw Error("This pod image does not support SeedVR2. Use the updated SeedVR2 pod image and install its models in Settings."); }
  if (!ready.installed) throw Error("Download the SeedVR2 enhancement models in Settings first.");
  const info = await probe(mediaPath(source.path));
  const image = info.streams.find((stream) => stream.codec_type === "video");
  if (!image || !image.width || !image.height) throw Error("Could not read the source image dimensions.");
  const resolution = Math.max(16, Math.min(2048, Math.round(Math.min(image.width, image.height) * job.payload.scale / 2) * 2));
  const raw = await renderWindow(job, dir, async () => {
    patch(job, { stage: "Uploading the reference image" });
    const name = await pushToPod(comfy, mediaPath(source.path), "image");
    return seedVrWorkflow(name, resolution, job.payload.strength, Math.floor(Math.random() * 2147483647));
  }, `${job.id}-enhance`, "reference enhancement", { prompt: "SeedVR2 reference enhancement", negative: "" }, "SeedVR2 3B", [], "still");
  patch(job, { stage: "Saving enhanced image" });
  await storeAsset(job, raw, "image", `${source.name} enhanced.png`);
  insert("image_derivatives", { id: job.id, user_id: job.user_id, original_asset_id: source.id, asset_id: job.id, method: "seedvr2-3b" }, true);
  patch(job, { prompt_id: null, result: { ...job.result, submission_started: false, asset_id: job.id, original_asset_id: source.id } });
}

async function editImage(job, dir) {
  if (job.result?.asset_id) return;
  if (!remote) throw Error("Connect a compatible RunPod pod first.");
  const source = owned("assets", job.payload.asset_id, job.user_id);
  if (source.kind !== "image") throw Error("Image unavailable.");
  let ready;
  try { ready = await api("/yi/api/studio-qwen-edit-ready"); }
  catch { throw Error("This pod image does not support Qwen Image Edit downloads. Update the pod image first."); }
  if (!ready.installed) throw Error("Download all Qwen Image Edit models in Settings first.");
  const raw = await renderWindow(job, dir, async () => {
    patch(job, { stage: "Uploading the source image" });
    const image = await pushToPod(comfy, mediaPath(source.path), "image");
    return qwenImageEditWorkflow(image, job.payload.prompt, Math.floor(Math.random() * 2147483647));
  }, `${job.id}-image-edit`, "Qwen image edit", { prompt: job.payload.prompt, negative: "" }, "Qwen Image Edit 2509", [], "still");
  patch(job, { stage: "Saving edited image" });
  await storeAsset(job, raw, "image", `${source.name} edited.png`);
  insert("image_derivatives", { id: job.id, user_id: job.user_id, original_asset_id: source.id, asset_id: job.id, method: "qwen-image-edit-2509" }, true);
  patch(job, { prompt_id: null, result: { ...job.result, submission_started: false, asset_id: job.id, original_asset_id: source.id } });
}

async function run(job) {
  const dir = path.join(workRoot, job.id);
  await mkdir(dir, { recursive: true });
  const heartbeat = setInterval(
    () => update("jobs", job.id, { lease_until: Date.now() + 120000 }),
    30000,
  );
  try {
    if (job.kind === "h3" && !job.result?.render_started_at)
      patch(job, { result: { ...job.result, render_started_at: Date.now() } });
    if (job.kind === "import") await importFile(job, dir);
    else if (job.kind === "profile")
      await profile(
        job,
        owned("assets", job.payload.asset_id, job.user_id),
        dir,
      );
    else if (job.kind === "h3") {
      if (job.payload.cinema) await renderCinema(job, dir);
      else if (job.payload.long_scene) await renderLongScene(job, dir);
      else await renderH3(job, dir);
    }
    else if (job.kind === "enhance") await enhanceImage(job, dir);
    else if (job.kind === "image_edit") await editImage(job, dir);
    else if (job.kind === "video_caption") {
      const source = owned("assets", job.payload.asset_id, job.user_id);
      if (source.kind !== "video") throw Error("Video unavailable.");
      const overlay = path.join(dir, "caption.png");
      const output = path.join(dir, "captioned.mp4");
      await writeFile(overlay, Buffer.from(job.payload.overlay.split(",")[1], "base64"));
      patch(job, { stage: "Encoding captioned MP4" });
      try {
        await burnVideoCaption(mediaPath(source.path), overlay, output);
      } catch (error) {
        console.error("Video caption encoding failed", job.id, error.stderr || error.message);
        throw Error("Could not encode this video. Check that the clip is playable and try again.");
      }
      await storeAsset(job, output, "video", `${path.parse(source.name).name.slice(0, 94)} - captioned.mp4`);
    }
    else throw Error("This generation workflow has been retired.");
    await checkCancellation(job);
    patch(job, {
      status: "complete",
      ...(job.kind === "video_caption" ? { payload: { asset_id: job.payload.asset_id } } : {}),
      stage: "Complete",
      error: null,
      lease_until: null,
    });
  } catch (e) {
    const message = String(e.message);
    patch(job, {
      status: e instanceof GenerationCancelled ? "cancelled" : "failed",
      stage: e instanceof GenerationCancelled ? "Cancelled" : "Failed",
      error:
        e instanceof GenerationCancelled ? null : job.kind === "h3" && remote &&
        /HTTP 502|fetch failed|ECONNRESET|ENOTFOUND|ETIMEDOUT/i.test(message)
          ? "RunPod is offline or unreachable; this job was interrupted. Restart the pod and retry."
          : message.slice(0, 500),
      lease_until: null,
    });
  } finally {
    clearInterval(heartbeat);
    if (
      job.kind !== "render" ||
      job.status === "complete" ||
      (!job.result?.next_part && !job.result?.submission_started)
    )
      await rm(dir, { recursive: true, force: true });
  }
}
async function advertise() {
  const staleBefore = Date.now() - 90_000;
  let podReachable = !remote;
  for (const status of query("worker_status"))
    if (Date.parse(status.last_seen) < staleBefore)
      remove("worker_status", status.id);
  if (remote) {
    try {
      await api("/system_stats");
      podReachable = true;
      if (config.kinds.includes("h3")) {
        const info = await nodeSchemas(["UNETLoader", "CLIPLoader", "VAELoader", "MiniMaxH3ReferenceToVideo", "MiniMaxH3ImageToVideo"]);
        if (!info.MiniMaxH3ReferenceToVideo || !info.MiniMaxH3ImageToVideo)
          throw Error("Use the published H3 pod image.");
        resolveH3Models(info);
        engines = ["h3", "h3-cancellation-v1", "openai-captions-v1", "h3-long-scene-v1", "h3-cinema-v1", "h3-cinema-v2"];
        ready = true;
      }
    } catch (error) {
      ready = false;
      engines = podReachable ? ["Pod connected. " + error.message] : [];
    }
  }
  podOnline = podReachable;
  // Advertise coordinator capability even while the pod is offline, so queued
  // cinema jobs cannot be consumed by an older single-shot coordinator.
  if (config.kinds.includes("h3") && !engines.includes("h3-cinema-v1")) engines.push("h3-cinema-v1");
  if (config.kinds.includes("h3") && !engines.includes("h3-cinema-v2")) engines.push("h3-cinema-v2");
  if (config.kinds.includes("h3")) engines.push("h3-lora-triggers-v1");
  if (config.kinds.includes("h3")) engines.push("h3-cinema-resolver-v1");
  if (config.kinds.includes("h3")) engines.push("h3-quality-stills-v1", "h3-image-swap-v1");
  if (config.kinds.includes("import")) engines.push("import-dns-fallback-v1");
  if (config.kinds.includes("enhance")) engines.push("seedvr2-v1");
  if (config.kinds.includes("image_edit")) engines.push("qwen-image-edit-v1");
  const role = ready ? config.role : config.role === "gpu" ? "gpu" : "cpu";
  insert(
    "worker_status",
    {
      id: worker,
      role,
      engines,
      last_seen: new Date().toISOString(),
    },
    true,
  );
}
await advertise();
async function refreshStatus() {
  try {
    await advertise();
  } catch (error) {
    console.error(error);
  } finally {
    if (!stopping) setTimeout(refreshStatus, 30000).unref();
  }
}
setTimeout(refreshStatus, 30000).unref();
console.log("Local studio coordinator running");
while (!stopping) {
  try {
    const job = claim(
      worker,
      remote && !ready
        ? config.kinds.filter((k) => k !== "render" && k !== "h3" && (!["enhance", "image_edit"].includes(k) || podOnline))
        : config.kinds,
    );
    if (job) await run(job);
    else {
      // The web app asks for a restart this way when both run in Docker; the container's restart policy brings the coordinator back.
      const restartFlag = path.resolve("data", "worker.restart");
      if (existsSync(restartFlag)) { await rm(restartFlag, { force: true }); console.log("Restart requested; exiting."); remove("worker_status", worker); process.exit(0); }
      await sleep(3000);
    }
  } catch (e) {
    console.error(e);
    await sleep(10000);
  }
}
remove("worker_status", worker);
