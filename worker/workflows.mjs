export const WORKFLOW_VERSION = "studio-wan-replacement-v11-neutral-high";
export const MODELS = {
  animate: "Wan2_2-Animate-14B_fp8_e4m3fn_scaled_KJ.safetensors",
  high: "wan2.2_fun_control_high_noise_14B_fp8_scaled.safetensors",
  low: "wan2.2_fun_control_low_noise_14B_fp8_scaled.safetensors",
  clip: "umt5_xxl_fp8_e4m3fn_scaled.safetensors",
  vae: "wan_2.1_vae.safetensors",
  vision: "clip_vision_h.safetensors",
  relight: "wan2.2_animate_14B_relight_lora_bf16.safetensors",
  animateLora: "lightx2v_I2V_14B_480p_cfg_step_distill_rank64_bf16.safetensors",
};
function attachLoras(model, loras, add) {
  for (const { name, strength } of loras) {
    model = add("LoraLoaderModelOnly", {
      model,
      lora_name: name,
      strength_model: strength,
    });
  }
  return model;
}
export function buildWorkflow({
  mode,
  image,
  video,
  prompt,
  negative,
  seed,
  quality,
  lora,
  loras,
  lora_strength = 0.8,
  output,
  control = "video",
  width,
  height,
  continuationImage,
  motion_guidance = "faithful",
  frames,
  fps = 24,
}) {
  if (!["animate", "remix"].includes(mode))
    throw new Error("Unsupported workflow");
  const size = quality === "draft" ? 512 : 640,
    length = frames
      ? Math.min(241, Math.max(5, 1 + 4 * Math.ceil((frames - 1) / 4)))
      : quality === "draft"
        ? 49
        : 81;
  const graph = {};
  let id = 0;
  const add = (class_type, inputs) => {
    const key = String(++id);
    graph[key] = { class_type, inputs };
    return [key, 0];
  };
  const slot = (node, index) => [node[0], index];
  const clip = add("CLIPLoader", {
    clip_name: MODELS.clip,
    type: "wan",
    device: "default",
  });
  const vae = add("VAELoader", { vae_name: MODELS.vae });
  const positive = add("CLIPTextEncode", { clip, text: prompt }),
    neg = add("CLIPTextEncode", { clip, text: negative });
  const reference = add("LoadImage", { image }),
    loaded = add("LoadVideo", { file: video }),
    videoFrames = add("GetVideoComponents", { video: loaded });
  const components =
    mode === "animate"
      ? add("ImageFromBatch", { image: videoFrames, batch_index: 0, length })
      : videoFrames;
  if (mode === "animate" && control === "pose")
    throw new Error("Animate requires an original video");
  let pose =
    mode === "animate" || (mode === "remix" && control === "pose")
      ? components
      : add("DWPreprocessor", {
          image: components,
          detect_hand: "enable",
          detect_body: "enable",
          detect_face: "disable",
          resolution: size,
          bbox_detector: "yolox_l.onnx",
          pose_estimator: "dw-ll_ucoco_384_bs5.torchscript.pt",
          scale_stick_for_xinsr_cn: "disable",
        });
  if (motion_guidance === "relaxed") {
    if (mode !== "remix")
      throw new Error("Relaxed upper-body guidance requires Fun Control");
    pose = add("StudioRelaxPose", { image: pose, upper_fraction: 0.55 });
  }
  const activeLoras = loras ?? [
    ...(mode === "animate" && ["draft", "high"].includes(quality)
      ? [{ name: MODELS.animateLora, strength: 1 }]
      : []),
    ...(lora ? [{ name: lora, strength: lora_strength }] : []),
  ];
  const accelerated = activeLoras.some(
    (item) =>
      (item.accelerates || item.name === MODELS.animateLora) &&
      item.strength > 0,
  );
  function model(name) {
    const base = add("UNETLoader", {
      unet_name: name,
      weight_dtype: "default",
    });
    return add("ModelSamplingSD3", {
      model: attachLoras(base, activeLoras, add),
      shift: mode === "animate" && !accelerated ? 5 : 8,
    });
  }
  let images;
  if (mode === "animate") {
    const preprocessModel = add("OnnxDetectionModelLoader", {
      vitpose_model: "vitpose-l-wholebody.onnx",
      yolo_model: "yolov10m.onnx",
      onnx_device: "CUDAExecutionProvider",
    });
    const detected = add("PoseAndFaceDetection", {
      model: preprocessModel,
      images: components,
      width: width || size,
      height: height || size,
    });
    const poseVideo = add("DrawViTPose", {
      pose_data: detected,
      width: width || size,
      height: height || size,
      retarget_padding: 16,
      body_stick_width: -1,
      hand_stick_width: -1,
      draw_head: true,
    });
    const sam = add("DownloadAndLoadSAM2Model", {
      model: "sam2.1_hiera_base_plus.safetensors",
      segmentor: "video",
      device: "cuda",
      precision: "fp16",
    });
    const segmented = add("Sam2Segmentation", {
      sam2_model: sam,
      image: components,
      keep_model_loaded: false,
      bboxes: slot(detected, 3),
      individual_objects: false,
    });
    function softenMask(mask, expand, blurRadius) {
      return add("GrowMaskWithBlur", {
        mask,
        expand,
        incremental_expandrate: 0,
        tapered_corners: true,
        flip_input: false,
        blur_radius: blurRadius,
        lerp_alpha: 1,
        decay_factor: 1,
        fill_holes: false,
      });
    }
    const grownMask = softenMask(segmented, 10, 2);
    const characterMask = add("BlockifyMask", {
      masks: grownMask,
      block_size: 32,
      device: "cpu",
    });
    const background = add("DrawMaskOnImage", {
      image: components,
      mask: characterMask,
      color: "0, 0, 0",
      device: "cpu",
    });
    const vision = add("CLIPVisionLoader", { clip_name: MODELS.vision });
    const encoded = add("CLIPVisionEncode", {
      clip_vision: vision,
      image: reference,
      crop: "none",
    });
    const condition = add("WanAnimateToVideo", {
      positive,
      negative: neg,
      vae,
      width: width || size,
      height: height || size,
      length,
      batch_size: 1,
      clip_vision_output: encoded,
      reference_image: reference,
      face_video: slot(detected, 1),
      pose_video: poseVideo,
      background_video: background,
      character_mask: characterMask,
      ...(continuationImage
        ? { continue_motion: add("LoadImage", { image: continuationImage }) }
        : {}),
      continue_motion_max_frames: 1,
      video_frame_offset: 0,
    });
    const sampled = add("KSampler", {
      model: model(MODELS.animate),
      positive: condition,
      negative: slot(condition, 1),
      latent_image: slot(condition, 2),
      seed,
      steps: accelerated ? 6 : 20,
      cfg: 1,
      sampler_name: accelerated ? "euler" : "dpmpp_2m",
      scheduler: "simple",
      denoise: 1,
    });
    const trimmed = add("TrimVideoLatent", {
      samples: sampled,
      trim_amount: slot(condition, 3),
    });
    const decoded = add("VAEDecode", { samples: trimmed, vae });
    images = add("ImageFromBatch", {
      image: decoded,
      batch_index: continuationImage ? 0 : slot(condition, 4),
      length,
    });
  } else {
    const condition = add("Wan22FunControlToVideo", {
      positive,
      negative: neg,
      vae,
      width: width || size,
      height: height || size,
      length,
      batch_size: 1,
      ref_image: reference,
      control_video: pose,
    });
    const common = {
      positive: condition,
      negative: slot(condition, 1),
      noise_seed: seed,
      steps: 20,
      cfg: 3.5,
      sampler_name: "euler",
      scheduler: "simple",
    };
    const high = add("KSamplerAdvanced", {
      ...common,
      model: model(MODELS.high),
      latent_image: slot(condition, 2),
      add_noise: "enable",
      start_at_step: 0,
      end_at_step: 10,
      return_with_leftover_noise: "enable",
    });
    const low = add("KSamplerAdvanced", {
      ...common,
      model: model(MODELS.low),
      latent_image: high,
      add_noise: "disable",
      start_at_step: 10,
      end_at_step: 20,
      return_with_leftover_noise: "disable",
    });
    images = add("VAEDecode", { samples: low, vae });
  }
  const created = add("CreateVideo", { images, fps });
  add("StudioFastSaveVideo", {
    video: created,
    filename_prefix: output,
  });
  return graph;
}
// 121 frames at 24 fps: one shared anchor followed by five new seconds.
export function buildExtensionWorkflow({
  image,
  width,
  height,
  prompt,
  negative,
  seed,
  output,
  loras = [],
}) {
  const node = (class_type, inputs) => ({ class_type, inputs });
  const graph = {
    1: node("UNETLoader", {
      unet_name: "wan2.2_ti2v_5B_fp16.safetensors",
      weight_dtype: "default",
    }),
    2: node("CLIPLoader", {
      clip_name: MODELS.clip,
      type: "wan",
      device: "default",
    }),
    3: node("VAELoader", { vae_name: "wan2.2_vae.safetensors" }),
    4: node("LoadImage", { image }),
    5: node("Wan22ImageToVideoLatent", {
      vae: ["3", 0],
      start_image: ["4", 0],
      width,
      height,
      length: 121,
      batch_size: 1,
    }),
    6: node("CLIPTextEncode", { clip: ["2", 0], text: prompt }),
    7: node("CLIPTextEncode", { clip: ["2", 0], text: negative }),
    8: node("ModelSamplingSD3", { model: ["1", 0], shift: 5 }),
    9: node("KSampler", {
      model: ["8", 0],
      positive: ["6", 0],
      negative: ["7", 0],
      latent_image: ["5", 0],
      seed,
      steps: 50,
      cfg: 5,
      sampler_name: "uni_pc",
      scheduler: "simple",
      denoise: 1,
    }),
    10: node("VAEDecode", { vae: ["3", 0], samples: ["9", 0] }),
    11: node("CreateVideo", { images: ["10", 0], fps: 24 }),
    12: node("StudioFastSaveVideo", {
      video: ["11", 0],
      filename_prefix: output,
    }),
  };
  let nextId = 12;
  graph[8].inputs.model = attachLoras(["1", 0], loras, (type, inputs) => {
    const id = String(++nextId);
    graph[id] = node(type, inputs);
    return [id, 0];
  });
  return graph;
}
export function validateGraph(graph, objectInfo) {
  for (const node of Object.values(graph)) {
    const info = objectInfo[node.class_type];
    if (!info) throw new Error(`ComfyUI node missing: ${node.class_type}`);
    for (const [key, spec] of Object.entries(info.input?.required || {})) {
      if (!(key in node.inputs))
        throw new Error(`Required input missing: ${node.class_type}.${key}`);
      const value = node.inputs[key];
      if (
        !["LoadImage", "LoadVideo"].includes(node.class_type) &&
        Array.isArray(spec[0]) &&
        !Array.isArray(value) &&
        !spec[0].includes(value)
      )
        throw new Error(
          `Unavailable model or value: ${node.class_type}.${key} = ${value}`,
        );
    }
  }
}
