function choose(options, pattern, label) {
  const match = options.find((name) => pattern.test(name));
  if (!match) throw new Error(`Install ${label} from Pod models in Settings.`);
  return match;
}

export function resolveH3Models(info) {
  const unets = info.UNETLoader?.input?.required?.unet_name?.[0] || [];
  const clips = info.CLIPLoader?.input?.required?.clip_name?.[0] || [];
  const vaes = info.VAELoader?.input?.required?.vae_name?.[0] || [];
  return {
    ref: choose(unets, /minimax_h3_ref2va/i, "H3 Ref2VA"),
    video: choose(unets, /minimax_h3_fl2va/i, "H3 FL2VA"),
    clip: choose(clips, /qwen3vl_32b_minimax_h3/i, "H3 text encoder"),
    vae: choose(vaes, /minimax_h3_video_vae/i, "H3 video VAE"),
    audioVae: choose(vaes, /minimax_h3_audio_vae/i, "H3 audio VAE"),
  };
}

export function resolveQwenPromptModel(models) {
  const model = models.find((item) => /qwen2[._-]?5.*3b/i.test(item.id || item.filename || ""));
  if (!model) throw new Error("Install the Qwen prompt writer from Pod models in Settings.");
  return model.id;
}
