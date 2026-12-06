export function seedVrWorkflow(image, resolution, strength, seed) {
  return {
    "1": { class_type: "LoadImage", inputs: { image } },
    "2": { class_type: "SeedVR2LoadDiTModel", inputs: { model: "seedvr2_ema_3b_fp8_e4m3fn.safetensors", device: "cuda:0", blocks_to_swap: 0, swap_io_components: false, offload_device: "none", cache_model: false, attention_mode: "sdpa" } },
    "3": { class_type: "SeedVR2LoadVAEModel", inputs: { model: "ema_vae_fp16.safetensors", device: "cuda:0", encode_tiled: true, encode_tile_size: 1024, encode_tile_overlap: 128, decode_tiled: true, decode_tile_size: 1024, decode_tile_overlap: 128, tile_debug: "false", offload_device: "none", cache_model: false } },
    "4": { class_type: "SeedVR2VideoUpscaler", inputs: { image: ["1", 0], dit: ["2", 0], vae: ["3", 0], seed, resolution, max_resolution: 3072, batch_size: 1, uniform_batch_size: false, color_correction: "lab", temporal_overlap: 0, prepend_frames: 0, input_noise_scale: strength, latent_noise_scale: 0, offload_device: "cpu", enable_debug: false } },
    "5": { class_type: "SaveImage", inputs: { images: ["4", 0], filename_prefix: "studio-enhanced" } },
  };
}
