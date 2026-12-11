import { context, failure } from "@/lib/server";
import { h3ResolutionKeys } from "@/lib/h3-resolution.mjs";
import { renderSettings, validateRender } from "@/lib/job-schema";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { characterReferenceIds, selectSceneImage, limitCharacterReferences } from "@/lib/scene-selection.mjs";
import { chooseReferenceViews } from "@/lib/reference-views.mjs";
import { requestJobCancellation } from "@/lib/local-db.mjs";
import { prepareCinemaShots } from "@/lib/cinema.mjs";
import { mergeStudioLoras } from "@/lib/studio-loras.mjs";
const schema = z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("image_edit"), payload: z.object({ asset_id: z.uuid(), prompt: z.string().trim().min(1).max(2000) }) }),
  z.object({
    kind: z.literal("enhance"),
    payload: z.object({ asset_id: z.uuid(), strength: z.number().min(0).max(0.2).default(0), scale: z.union([z.literal(1), z.literal(2)]).default(2) }),
  }),
  z.object({
    kind: z.literal("video_caption"),
    payload: z.object({
      asset_id: z.uuid(),
      overlay: z.string().max(220000).regex(/^data:image\/png;base64,[A-Za-z0-9+/]+=*$/),
    }),
  }),
  z.object({
    kind: z.literal("h3"),
    payload: z.object({
      character_id: z.uuid(), category_id: z.uuid().optional(), scene_asset_id: z.uuid().optional(),
      first_frame_id: z.uuid().optional(), brief: z.string().trim().max(2000).default(""),
      preview_job_id: z.uuid().optional(),
      seconds: z.number().int().min(2).max(10), quality: z.enum(h3ResolutionKeys as [string, ...string[]]),
      still_resolution: z.enum(h3ResolutionKeys as [string, ...string[]]).optional(),
      reference_limit: z.union([z.literal(1), z.literal(2), z.literal(9)]).optional(),
      reference_mode: z.enum(["identity_pair", "front_back", "four_views", "all"]).optional(),
      reference_ids: z.array(z.uuid()).max(50).optional(),
      seed: z.number().int().min(0).max(2147483646).optional(),
      still_only: z.boolean().default(false),
      still_quality: z.enum(["fast", "full"]).optional(),
      still_method: z.enum(["swap", "replacement", "original"]).default("replacement"),
      phone_finish: z.boolean().default(false),
      video_finish: z.boolean().default(false),
      compare_stills: z.boolean().default(false),
      use_identity_details: z.boolean().default(false),
      auto_caption: z.boolean().default(false),
      caption_provider: z.enum(["auto", "openai"]).default("auto"),
      audio_direction: z.string().trim().max(800).default(""),
      long_scene: z.object({ segment_directions: z.array(z.string().trim().max(500)).min(2).max(6) }).optional(),
      studio_loras: z.boolean().default(true),
      cinema: z.object({
        shots: z.array(z.object({
          scene_id: z.union([z.uuid(), z.literal("")]).default(""), location: z.string().trim().max(500).default(""),
          direction: z.string().trim().max(800).default(""), makeup: z.string().trim().max(300).default(""), sound: z.string().trim().max(400).default(""),
          seconds: z.number().int().min(2).max(15), clothing: z.string().trim().max(500).default(""),
          first_frame_id: z.uuid().optional(), location_id: z.string().max(64).default(""),
        })).min(1).max(12),
        frames_only: z.boolean().default(false),
        lora_overrides: z.record(z.string(), z.number().min(-2).max(2).nullable()).optional(),
        indices: z.array(z.number().int().min(0).max(11)).max(12).optional(),
      }).optional(),
      loras: z.array(z.object({ asset_id: z.uuid(), stage: z.enum(["still", "video"]), weight: z.number().min(-2).max(2) })).max(8).default([]),
    }),
  }),
  z.object({
    kind: z.literal("retry_render"),
    payload: z.object({ id: z.string().max(100) }),
  }),
  z.object({
    kind: z.literal("extend"),
    payload: z.object({
      generation_id: z.string().min(1).max(100),
      method: z.enum(["template", "imagine"]),
      direction: z.string().trim().max(1500).default(""),
    }),
  }),
  z.object({
    kind: z.literal("import"),
    payload: z.object({
      url: z
        .url()
        .max(8192)
        .refine((v) => new URL(v).protocol === "https:"),
      kind: z.enum(["image", "video", "lora"]),
      name: z.string().min(1).max(120),
      trigger_words: z.string().trim().max(2000).optional(),
      lora_type: z.enum(["image", "video"]).optional(),
    }),
  }),
  z.object({
    kind: z.literal("profile"),
    payload: z.object({
      asset_id: z.uuid(),
      character_id: z.uuid().optional(),
      feedback: z.string().trim().max(1500).optional(),
      render_after: renderSettings.optional(),
    }),
  }),
  z.object({
    kind: z.literal("render"),
    payload: renderSettings.extend({
      character_id: z.uuid(),
      variation_of: z.string().max(100).optional(),
    }),
  }),
]);
export async function GET(request: Request) {
  try {
    const { db, user } = await context(request);
    const params = new URL(request.url).searchParams;
    const id = params.get("id");
    if (params.get("kind") === "video_caption") {
      const job = id && db.get("jobs", { user_id: user.id, kind: "video_caption", id });
      return Response.json({ job: job ? { id: job.id, status: job.status, stage: job.stage, error: job.error } : null });
    }
    if (params.get("kind") === "enhance" || params.get("kind") === "image_edit") {
      const job = id && db.get("jobs", { user_id: user.id, kind: params.get("kind"), id });
      return Response.json({ job: job ? { id: job.id, status: job.status, stage: job.stage, error: job.error, result: job.result, payload: { asset_id: job.payload.asset_id } } : null }, { headers: { "Cache-Control": "no-store" } });
    }
    const where = { user_id: user.id, kind: "h3" };
    const withCapability = (item: any) => {
      const coordinator = item.worker_id && db.get("worker_status", { id: item.worker_id });
      return { ...item, can_cancel: item.status === "queued" || Boolean(coordinator?.engines?.includes("h3-cancellation-v1")), can_retry: item.status === "failed" && !item.prompt_id && !item.result?.submission_started };
    };
    if (params.get("list") === "1") {
      const active = [
        ...db.query("jobs", { ...where, status: "running" }, { order: "created_at ASC" }),
        ...db.query("jobs", { ...where, status: "queued" }, { order: "created_at ASC" }),
      ];
      const recent = db.query("jobs", where, { order: "created_at DESC", limit: 30 });
      const seen = new Set<string>();
      const jobs = [...active, ...recent].filter((item) => !seen.has(item.id) && seen.add(item.id)).map((item) => {
        const r = item.result;
        return withCapability({ ...item, result: r && { frame_id: r.frame_id, progress_stage: r.progress_stage,
          caption_notice: r.caption_notice, prompts: r.prompts, render_progress: r.render_progress,
          planned_video_nodes: r.planned_video_nodes, render_started_at: r.render_started_at, stage_started_at: r.stage_started_at, stage_timings: r.stage_timings, pod_message: r.pod_message, long_scene: r.long_scene } });
      });
      return Response.json({ jobs }, { headers: { "Cache-Control": "no-store" } });
    }
    const job = id
      ? db.get("jobs", { ...where, id })
      : db.query("jobs", { ...where, status: "running" }, { order: "created_at DESC", limit: 1 })[0]
        ?? db.query("jobs", { ...where, status: "queued" }, { order: "created_at ASC", limit: 1 })[0]
        ?? db.query("jobs", where, { order: "created_at DESC", limit: 1 })[0];
    return Response.json({ job: job ? withCapability(job) : null }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: Request) {
  try {
    const { db, user } = await context(request),
      job = schema.parse(await request.json());
    const inputIds = new Set<string>();
    const collect = (value: unknown) => { if (typeof value === "string") inputIds.add(value); else if (Array.isArray(value)) value.forEach(collect); else if (value && typeof value === "object") Object.values(value).forEach(collect); };
    collect(job.payload);
    if (db.query("media_trash", { user_id: user.id }).some((item) => inputIds.has(item.asset_id))) throw Error("A selected image or video is in trash. Restore it before starting a job.");
    if (job.kind === "enhance" || job.kind === "image_edit") {
      if (!db.get("assets", { id: job.payload.asset_id, user_id: user.id, kind: "image" })) throw Error("Image unavailable.");
      const workers = db.query("worker_status", {}, { order: "last_seen DESC" }).filter((w) => Date.now() - Date.parse(w.last_seen) < 90000);
      const capability = job.kind === "enhance" ? "seedvr2-v1" : "qwen-image-edit-v1";
      if (workers.length && !workers.some((w) => w.engines?.includes(capability))) throw Error("Restart the coordinator after its current job to enable this feature.");
      return Response.json(db.enqueue(user.id, job.kind, job.payload, randomUUID()));
    }
    if (job.kind === "video_caption") {
      if (!db.get("assets", { id: job.payload.asset_id, user_id: user.id, kind: "video" }))
        throw Error("Video unavailable.");
      const png = Buffer.from(job.payload.overlay.split(",")[1], "base64");
      if (png.length < 33 || png.subarray(0, 16).toString("hex") !== "89504e470d0a1a0a0000000d49484452"
        || ![png.readUInt32BE(16), png.readUInt32BE(20)].every((size) => size > 0 && size <= 1024))
        throw Error("Invalid caption overlay.");
      const next = db.enqueue(user.id, job.kind, job.payload, randomUUID());
      return Response.json({ id: next.id, status: next.status, stage: next.stage });
    }
    if (job.kind === "h3") {
      const p = job.payload;
      if (p.compare_stills && (!p.still_only || p.first_frame_id || p.cinema || p.long_scene)) throw Error("LoRA comparison requires a new first-frame job.");
      if (p.compare_stills && p.still_quality !== "full") throw Error("LoRA comparisons require full-quality first frames.");
      if (p.still_only && p.still_quality === "full") {
        const workers = db.query("worker_status", {}, { order: "last_seen DESC" }).filter((w) => Date.now() - Date.parse(w.last_seen) < 90000);
        if (workers.length && !workers.some((w) => w.engines?.includes("h3-quality-stills-v1"))) throw Error("Restart the coordinator after its current job to enable full-quality first frames.");
      }
      if (p.still_method === "swap") {
        const workers = db.query("worker_status", {}, { order: "last_seen DESC" }).filter((w) => Date.now() - Date.parse(w.last_seen) < 90000);
        if (workers.length && !workers.some((w) => w.engines?.includes("h3-image-swap-v1"))) throw Error("Restart the coordinator after its current job to enable H3 Image swap.");
      }
      if (p.long_scene && p.still_only) throw Error("Long scenes must be queued as videos.");
      if (p.cinema && (p.still_only || p.long_scene || p.preview_job_id || p.first_frame_id)) throw Error("Cinema must be queued as a new video with its own shots.");
      if (p.cinema) {
        const supported = db.query("worker_status", {}, { order: "last_seen DESC" }).some((w) => Date.now() - Date.parse(w.last_seen) < 90000 && w.engines?.includes("h3-cinema-v2"));
        if (!supported) throw Error("Start or restart the coordinator after its current job to enable the new cinema mode.");
        if (!p.cinema.frames_only && p.cinema.shots.length < 2) throw Error("A film needs at least two shots.");
        if (p.still_method !== "swap") throw Error("Cinema uses the H3 Image swap for its opening frames.");
        p.cinema.shots.forEach((shot, index) => {
          if (!shot.scene_id && !shot.location && !shot.direction) throw Error(`Shot ${index + 1} needs a scene, a location or a direction.`);
          if (shot.first_frame_id && !db.get("assets", { id: shot.first_frame_id, user_id: user.id, kind: "image" })) throw Error(`The approved frame for shot ${index + 1} is unavailable.`);
        });
      }
      if (p.long_scene) {
        const oldWorker = db.query("worker_status", {}, { order: "last_seen DESC" }).some((w) => Date.now() - Date.parse(w.last_seen) < 90000 && w.engines?.includes("h3") && !w.engines?.includes("h3-long-scene-v1"));
        if (oldWorker) throw Error("Restart the coordinator after its current job to enable long scenes.");
      }
      if (p.auto_caption && p.caption_provider === "openai") {
        const supported = db.query("worker_status", {}, { order: "last_seen DESC" }).some((w) =>
          Date.now() - Date.parse(w.last_seen) < 90000 && w.engines?.includes("openai-captions-v1"));
        if (!supported) throw Error("Restart the coordinator after the current render finishes to enable OpenAI captions on generated videos.");
      }
      // Studio LoRAs (such as realism) are defaults for every frame and video unless switched off.
      const studio = p.studio_loras ? db.get("studio_loras", { id: user.id })?.settings ?? null : null;
      p.loras = mergeStudioLoras(studio, p.loras, (id: string) => Boolean(db.get("assets", { id, user_id: user.id, kind: "lora" })));
      if (p.loras.length > 8) throw Error("Too many LoRAs: studio defaults and your selections together are limited to eight.");
      const selected = new Set<string>();
      for (const lora of p.loras) {
        const key = lora.stage + ":" + lora.asset_id;
        if (selected.has(key)) throw Error("Select each LoRA only once per stage.");
        selected.add(key);
        if (!db.get("assets", { id: lora.asset_id, user_id: user.id, kind: "lora" }))
          throw Error("LoRA unavailable.");
      }
      const withTriggers = (loras: typeof p.loras) => loras.map((lora) => ({ ...lora, trigger_words: db.get("lora_metadata", { id: lora.asset_id, user_id: user.id })?.trigger_words || "" }));
      const checkTriggers = (items: ReturnType<typeof withTriggers>) => {
        if (!items.some((lora) => lora.trigger_words && lora.weight !== 0)) return;
        const workers = db.query("worker_status", {}, { order: "last_seen DESC" }).filter((w) => Date.now() - Date.parse(w.last_seen) < 90000);
        if (workers.length && !workers.some((w) => w.engines?.includes("h3-lora-triggers-v1"))) throw Error("Restart the coordinator after the current job to use saved LoRA trigger words.");
      };
      const loras = withTriggers(p.loras);
      const availableReferences = characterReferenceIds(db, user.id, p.character_id);
      const labels = db.query("reference_labels", { user_id: user.id, character_id: p.character_id });
      const choice = chooseReferenceViews(availableReferences, labels, p.reference_mode || (p.still_method !== "original" ? "identity_pair" : "all"), p.reference_ids);
      const references = choice.ids;
      const referenceViews = Object.fromEntries(references.map((id: string) => [id, labels.find((label: { asset_id: string }) => label.asset_id === id)?.view || "unlabeled"]));
      const jobSeed = p.seed ?? Math.floor(Math.random() * 2147483647);
      const identityDetails = p.use_identity_details ? String(db.get("characters", { id: p.character_id, user_id: user.id })?.preserve_details || "").trim().slice(0, 500) : "";
      if (p.cinema) {
        const shots = prepareCinemaShots(db, user.id, p.cinema.shots, references, p.reference_limit ?? 9, loras, jobSeed, studio).map((shot: { loras: typeof p.loras }) => ({ ...shot, loras: withTriggers(shot.loras.filter((lora) => p.cinema?.lora_overrides?.[lora.asset_id] !== null).map((lora) => ({ ...lora, weight: p.cinema?.lora_overrides?.[lora.asset_id] ?? lora.weight }))) }));
        checkTriggers(shots.flatMap((shot: { loras: ReturnType<typeof withTriggers> }) => shot.loras));
        return Response.json(db.enqueue(user.id, "h3", { ...p, loras, identity_details: identityDetails, reference_views: referenceViews, reference_missing: choice.missing, cinema: { ...p.cinema, shots }, references: limitCharacterReferences(references, undefined, p.reference_limit ?? 9), seed: jobSeed }, randomUUID()));
      }
      checkTriggers(loras);
      const category = p.category_id && db.get("scene_categories", { id: p.category_id, user_id: user.id });
      if (p.category_id && !category) throw Error("Scene category unavailable.");
      if (p.first_frame_id && !db.get("assets", { id: p.first_frame_id, user_id: user.id, kind: "image" }))
        throw Error("First frame unavailable.");
      const preview = p.preview_job_id && db.get("jobs", { id: p.preview_job_id, user_id: user.id, kind: "h3", status: "complete" });
      const approved = preview && p.first_frame_id && preview.result?.frame_id === p.first_frame_id &&
        preview.payload.character_id === p.character_id && preview.payload.brief === p.brief &&
        preview.payload.seconds === p.seconds ? preview : null;
      if (p.scene_asset_id && !approved && (!category || !db.get("scene_images", { user_id: user.id, category_id: category.id, asset_id: p.scene_asset_id })))
        throw Error("The selected scene image is no longer in this category. Choose the scene again.");
      const scene = category ? (p.scene_asset_id || selectSceneImage(db, user.id, category.id, p.seed)) : undefined;
      const scenePrompt = category ? db.get("scene_prompts", { id: category.id, user_id: user.id })?.prompt || "" : "";
      const finalPayload = { ...p, loras, identity_details: identityDetails, reference_views: approved?.payload.reference_views ?? referenceViews, reference_missing: choice.missing, scene_name: approved?.payload.scene_name ?? (category ? category.name : ""),
        scene_prompt: approved?.payload.scene_prompt ?? scenePrompt,
        scene_asset_id: approved?.payload.scene_asset_id ?? scene,
        references: approved?.payload.references ?? limitCharacterReferences(references, scene, p.reference_limit ?? (p.still_method !== "original" ? 2 : 9)),
        previous_still_prompt: approved?.result?.prompts?.still,
        seed: jobSeed };
      if (p.compare_stills) {
        if (!loras.some((lora) => lora.stage === "still" && lora.weight !== 0)) throw Error("Add an active opening-frame LoRA before comparing it.");
        const group = randomUUID();
        const jobs = db.enqueueComparison(user.id, finalPayload, group, randomUUID(), randomUUID());
        return Response.json({ jobs });
      }
      return Response.json(db.enqueue(user.id, "h3", finalPayload, randomUUID()));
    }
    if (job.kind === "import") {
      const workers = db.query("worker_status", {}, { order: "last_seen DESC" }).filter((w) => Date.now() - Date.parse(w.last_seen) < 90000 && ["all", "cpu"].includes(w.role));
      if (workers.length && !workers.some((w) => w.engines?.includes("import-dns-fallback-v1"))) throw Error("Restart the coordinator after the current job to enable the updated link importer.");
    }
    if (["render", "extend"].includes(job.kind))
      return Response.json({ error: "The previous video workflows have been retired. H3 generation is being integrated." }, { status: 410 });
    if (job.kind === "profile") {
      if (job.payload.render_after)
        return Response.json({ error: "The previous video workflows have been retired. H3 generation is being integrated." }, { status: 410 });
      if (job.payload.character_id) {
        const nameDirection = "Regenerate the display name (the name field). Use a new fictional name that differs from the existing display name, or use the replacement name if one was specified in the feedback.";
        const direction = job.payload.feedback
          ? `Requested profile changes: ${job.payload.feedback}`
          : "Regenerate the full fictional profile from the reference image.";
        return Response.json(db.enqueue(user.id, "profile", {
          ...job.payload,
          feedback: `${direction}\n\n${nameDirection}`,
        }, randomUUID()));
      }
    }
    if (job.kind === "retry_render") {
      return Response.json(db.retryRender(user.id, job.payload.id));
    }
    if (job.kind === "extend") {
      const original = db.get("generations", {
        id: job.payload.generation_id,
        user_id: user.id,
      });
      if (!original) throw Error("Generation unavailable.");
      if (
        job.payload.method === "template" &&
        (original.settings.extension_kind === "imagine" ||
          original.settings.source_exhausted)
      )
        throw Error(
          "No template footage remains at this point. Choose an imagined continuation.",
        );
      const settings = renderSettings.parse(original.settings);
      return Response.json(
        db.enqueue(
          user.id,
          "render",
          {
            ...settings,
            character_id: original.character_id,
            length_mode: "preview",
            extend_from: original.id,
            extension_kind: job.payload.method,
            extension_direction: job.payload.direction,
          },
          randomUUID(),
        ),
      );
    }
    let lineage = {};
    let revision;
    if (job.kind === "render") {
      validateRender(job.payload);
      if (job.payload.variation_of) {
        const original = db.get("generations", {
          id: job.payload.variation_of,
          user_id: user.id,
        });
        if (
          !original ||
          original.character_id !== job.payload.character_id ||
          original.settings.motion_id !== job.payload.motion_id ||
          original.settings.mode !== job.payload.mode
        )
          throw Error(
            "Variation must match its original character, motion and engine.",
          );
        if (original.settings.extend_from) {
          lineage = {
            extend_from: original.settings.extend_from,
            extension_kind: original.settings.extension_kind,
            extension_direction: original.settings.extension_direction,
          };
        }
        const history = db.query(
          "ai_prompts",
          {
            user_id: user.id,
            job_id: original.job_id,
            provider: "RunPod / ComfyUI",
            purpose: "Video generation",
          },
          { order: "created_at DESC", limit: 1 },
        )[0];
        if (history?.edited_user_prompt) {
          revision = z
            .object({
              positive: z.string().max(50000),
              negative: z.string().max(50000),
            })
            .parse(JSON.parse(history.edited_user_prompt));
        }
      }
    }
    return Response.json(
      db.enqueue(
        user.id,
        job.kind,
        {
          ...job.payload,
          ...lineage,
          ...(revision ? { prompt_revision: revision } : {}),
        },
        randomUUID(),
      ),
    );
  } catch (e) {
    return failure(e);
  }
}

export async function PATCH(request: Request) {
  try {
    const { db, user } = await context(request);
    const { id } = z.object({ id: z.uuid() }).parse(await request.json());
    const job = db.get("jobs", { id, user_id: user.id, kind: "h3" });
    const coordinator = job?.worker_id && db.get("worker_status", { id: job.worker_id });
    if (job?.status === "running" && !coordinator?.engines?.includes("h3-cancellation-v1"))
      return Response.json({ error: "This render started on the previous coordinator. Cancellation will be available after it finishes and the coordinator is restarted." }, { status: 409 });
    if (!requestJobCancellation(id, user.id))
      return Response.json({ error: "This generation is no longer running or queued." }, { status: 409 });
    return Response.json({ job: db.get("jobs", { id, user_id: user.id, kind: "h3" }) });
  } catch (error) { return failure(error); }
}
