// MiniMax H3 graph inputs follow the upstream Your Imagination H3 workflow.
export const H3_PREVIEW_STEPS = 8;
export function h3StillSteps(shot) {
  // Old queued still-only jobs have no quality field and retain their fast behavior.
  return shot.still_only && shot.still_quality !== "full" ? H3_PREVIEW_STEPS : 20;
}

export function optimizeH3PreviewGraph(graph) {
  if (!graph || typeof graph !== "object" || Array.isArray(graph))
    throw new Error("Invalid H3 preview workflow");
  const samplers = Object.values(graph).filter(
    (node) => node && node.class_type === "KSampler",
  );
  if (samplers.length !== 1 || !samplers[0].inputs)
    throw new Error("Expected exactly one sampler in the H3 preview workflow");
  samplers[0].inputs.steps = H3_PREVIEW_STEPS;
  return graph;
}

export function h3Frames(seconds, fps = 24) {
  if (!Number.isFinite(seconds) || seconds <= 0 || seconds > 15)
    throw new Error("Video duration must be between zero and 15 seconds");
  const target = Math.max(5, Math.ceil(seconds * fps));
  return target + ((5 - target % 17 + 17) % 17);
}

export function buildH3Workflow({ mode, models, references = [], firstFrame, prompt, negative = "", width, height, seconds = 2, seed, steps, loras = [], output }) {
  if (!["image", "video"].includes(mode)) throw new Error("Unsupported H3 mode");
  if (mode === "image" && (!references.length || references.length > 9))
    throw new Error("H3 reference images require one to nine images");
  if (mode === "video" && !firstFrame) throw new Error("H3 video requires a first frame");
  const graph = {
    1: { class_type: "UNETLoader", inputs: { unet_name: mode === "image" ? models.ref : models.video, weight_dtype: "default" } },
    2: { class_type: "CLIPLoader", inputs: { clip_name: models.clip, type: "minimax" } },
    3: { class_type: "VAELoader", inputs: { vae_name: models.vae } },
    4: { class_type: "VAELoader", inputs: { vae_name: models.audioVae } },
  };
  let model = ["1", 0];
  loras.forEach((lora, index) => {
    const id = String(50 + index);
    graph[id] = { class_type: "LoraLoaderModelOnly", inputs: { model, lora_name: lora.name, strength_model: lora.weight } };
    model = [id, 0];
  });
  graph[20] = { class_type: "MiniMaxH3SigmaShift", inputs: { model, shift_video: 12, shift_audio: 3 } };
  const conditioning = { clip: ["2", 0], vae: ["3", 0], prompt, width, height, length: mode === "image" ? 5 : h3Frames(seconds) };
  if (mode === "image") {
    conditioning.audio_vae = ["4", 0];
    conditioning.ref_image_size = "max";
    references.forEach((image, index) => {
      const id = String(70 + index);
      graph[id] = { class_type: "LoadImage", inputs: { image } };
      conditioning[`ref_images.ref_image_${index}`] = [id, 0];
    });
  } else {
    graph[15] = { class_type: "LoadImage", inputs: { image: firstFrame } };
    conditioning.first_frame = ["15", 0];
  }
  graph[12] = { class_type: mode === "image" ? "MiniMaxH3ReferenceToVideo" : "MiniMaxH3ImageToVideo", inputs: conditioning };
  graph[7] = { class_type: "CLIPTextEncode", inputs: { text: negative, clip: ["2", 0] } };
  graph[30] = { class_type: "KSampler", inputs: { seed, steps, cfg: 1, sampler_name: "euler", scheduler: "simple", denoise: 1, model: ["20", 0], positive: ["12", 0], negative: ["7", 0], latent_image: ["12", 1] } };
  graph[8] = { class_type: "VAEDecode", inputs: { samples: ["30", 0], vae: ["3", 0] } };
  if (mode === "image") {
    graph[18] = { class_type: "ImageFromBatch", inputs: { image: ["8", 0], batch_index: 0, length: 1 } };
    graph[9] = { class_type: "SaveImage", inputs: { filename_prefix: output, images: ["18", 0] } };
  } else {
    graph[10] = { class_type: "VAEDecodeAudio", inputs: { samples: ["30", 0], vae: ["4", 0] } };
    graph[11] = { class_type: "CreateVideo", inputs: { images: ["8", 0], fps: 24, audio: ["10", 0] } };
    graph[9] = { class_type: "SaveVideo", inputs: { video: ["11", 0], filename_prefix: output, format: "mp4", codec: "auto" } };
  }
  return graph;
}
