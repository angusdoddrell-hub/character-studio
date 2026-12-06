// Based on Comfy-Org's Qwen Image Edit 2509 template, using its non-Lightning
// path (20 steps) so no extra acceleration LoRA is required.
export function qwenImageEditWorkflow(image, prompt, seed) {
  return {
    "1": { class_type: "LoadImage", inputs: { image } },
    "2": { class_type: "FluxKontextImageScale", inputs: { image: ["1", 0] } },
    "3": { class_type: "UNETLoader", inputs: { unet_name: "qwen_image_edit_2509_fp8_e4m3fn.safetensors", weight_dtype: "default" } },
    "4": { class_type: "CLIPLoader", inputs: { clip_name: "qwen_2.5_vl_7b_fp8_scaled.safetensors", type: "qwen_image", device: "default" } },
    "5": { class_type: "VAELoader", inputs: { vae_name: "qwen_image_vae.safetensors" } },
    "6": { class_type: "ModelSamplingAuraFlow", inputs: { model: ["3", 0], shift: 3 } },
    "7": { class_type: "CFGNorm", inputs: { model: ["6", 0], strength: 1 } },
    "8": { class_type: "TextEncodeQwenImageEditPlus", inputs: { clip: ["4", 0], vae: ["5", 0], image1: ["2", 0], prompt } },
    "9": { class_type: "TextEncodeQwenImageEditPlus", inputs: { clip: ["4", 0], vae: ["5", 0], image1: ["2", 0], prompt: "" } },
    "10": { class_type: "VAEEncode", inputs: { pixels: ["2", 0], vae: ["5", 0] } },
    "11": { class_type: "KSampler", inputs: { model: ["7", 0], positive: ["8", 0], negative: ["9", 0], latent_image: ["10", 0], seed, steps: 20, cfg: 4, sampler_name: "euler", scheduler: "simple", denoise: 1 } },
    "12": { class_type: "VAEDecode", inputs: { samples: ["11", 0], vae: ["5", 0] } },
    "13": { class_type: "SaveImage", inputs: { images: ["12", 0], filename_prefix: "studio-qwen-edit" } },
  };
}
