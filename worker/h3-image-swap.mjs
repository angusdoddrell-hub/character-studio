// Opening-frame character swap on the dedicated MiniMax H3 Image model.
// The scene is the edit target (<Picture 1>); one character reference is
// <Picture 2>. Graph and settings follow the Akatz "H3 Image Character Swap V1"
// card (INT8 ConvRot base, LoRA at 1.0, 6 steps, CFG 1, euler/simple).
export const H3_IMAGE_SWAP_LORA = "h3_image_character_swap_v1.safetensors";

function choose(options, pattern, label) {
  const match = options.find((name) => pattern.test(name));
  if (!match) throw new Error(`Install ${label} from Pod models in Settings.`);
  return match;
}

export function resolveH3ImageModels(info, { swap = true } = {}) {
  const unets = info.UNETLoader?.input?.required?.unet_name?.[0] || [];
  const clips = info.CLIPLoader?.input?.required?.clip_name?.[0] || [];
  const vaes = info.VAELoader?.input?.required?.vae_name?.[0] || [];
  const loras = info.LoraLoaderModelOnly?.input?.required?.lora_name?.[0] || [];
  return {
    unet: choose(unets, /minimax_h3_image_pruned_int8_convrot/i, "the H3 Image model"),
    clip: choose(clips, /qwen3vl_32b_minimax_h3/i, "the H3 text encoder"),
    vae: choose(vaes, /minimax_h3_image_vae/i, "the H3 Image VAE"),
    lora: !swap ? undefined : choose(loras, /(^|\/)h3_image_character_swap_v1\.safetensors$/i, "the H3 Image character swap LoRA"),
  };
}

const CLOTHING = /\b(wear|wearing|outfit|dress|clothes|clothing|shirt|top|jacket|jeans|skirt|bikini|swimsuit|hoodie|coat|sweater)\b/i;
const EXPRESSION = /\b(smil\w*|laugh\w*|grin\w*|frown\w*|pout\w*|wink\w*|expression|eyes?|gaze|glanc\w*|looking|look|stare|staring|tongue|mouth|eyebrows?|serious|surpris\w*|scream\w*|cry\w*|kiss\w*)\b/i;
// Only an explicit hairstyle or colour change relaxes "keep the reference hair"; "hair moving in the breeze" does not.
const HAIR = /\b(ponytail|pigtails?|bun|braids?|plaits?|fringe|bangs|curly|curls|wavy|(blonde|brunette|redhead|black|brown|pink|grey|gray|silver|red|short|long|straight)\s+hair|hair\s+(down|up|loose|tied|pulled|dyed|cut|in\s+a))\b/i;
const REFLECTION = /\b(mirror|reflection|reflect)\b/i;

// The scene's own outfit is kept unless the user's direction mentions clothing.
// outfit and makeup get their own sections so the model treats them as instructions, not as part of the action.
export function swapPrompt({ direction = "", scene = "", outfit = "", makeup = "", background = false } = {}) {
  const text = `${scene}\n${direction}`;
  return [
    "Replace the main person in <Picture 1> with the character from <Picture 2>.",
    EXPRESSION.test(direction)
      ? "Keep their position, pose and body placement. Change the face to match the requested expression and gaze."
      : "Keep their position, pose, body placement, expression and gaze direction.",
    outfit.trim()
      ? `Outfit: dress the person in exactly this: ${outfit.trim()}. Fully replace the clothing in <Picture 1>; none of the original outfit remains, and do not copy the clothing from <Picture 2>.`
      : CLOTHING.test(direction)
        ? "Follow the requested clothing change."
        : "Keep the clothing from <Picture 1>; do not copy the clothing from <Picture 2>.",
    makeup.trim() ? `Makeup: ${makeup.trim()}.` : "",
    background
      ? "Background: replace the setting of <Picture 1> with the place shown in <Picture 3>. Keep the person exactly as placed, and light them to match that place."
      : "Preserve the background and everyone else in the scene, and match the light in the source shot.",
    HAIR.test(direction)
      ? "Carry over the reference character's face and skin; follow the requested hair change."
      : "Carry over the reference character's face, freckles, eye colour, hair colour, hairstyle, hair length and skin. Replace all of the original person's hair; none of it remains.",
    REFLECTION.test(text) ? "Also update any mirror reflection of the person and keep held objects." : "",
    direction.trim() ? `Requested change: ${direction.trim()}` : "",
  ].filter(Boolean).join(" ");
}

import { isH3ImageLora, loraType } from "../lib/h3-image-lora.mjs";
export { isH3ImageLora, loraType };

export function swapMegapixels(shot) {
  return (shot.still_resolution ?? shot.quality) === "standard" ? 1 : 2;
}

export function buildH3ImageSwapWorkflow({ models, scene, reference, background, prompt, megapixels = 2, seed, steps = 6, loras = [], output }) {
  if (!scene || !reference) throw new Error("H3 Image swap needs a scene image and a character reference.");
  const graph = {
    1: { class_type: "UNETLoader", inputs: { unet_name: models.unet, weight_dtype: "default" } },
    2: { class_type: "CLIPLoader", inputs: { clip_name: models.clip, type: "minimax", device: "default" } },
    3: { class_type: "VAELoader", inputs: { vae_name: models.vae } },
    4: { class_type: "LoraLoaderModelOnly", inputs: { model: ["1", 0], lora_name: models.lora, strength_model: 1 } },
    5: { class_type: "LoadImage", inputs: { image: scene } },
    6: { class_type: "ImageScaleToTotalPixels", inputs: { image: ["5", 0], upscale_method: "area", megapixels, resolution_steps: 32 } },
    7: { class_type: "GetImageSize", inputs: { image: ["6", 0] } },
    8: { class_type: "LoadImage", inputs: { image: reference } },
    9: { class_type: "MiniMaxH3ImageConditioning", inputs: { clip: ["2", 0], vae: ["3", 0], prompt, width: ["7", 0], height: ["7", 1], "images.image_0": ["6", 0], "images.image_1": ["8", 0] } },
    10: { class_type: "ConditioningZeroOut", inputs: { conditioning: ["9", 0] } },
    11: { class_type: "KSampler", inputs: { seed, steps, cfg: 1, sampler_name: "euler", scheduler: "simple", denoise: 1, model: ["4", 0], positive: ["9", 0], negative: ["10", 0], latent_image: ["9", 1] } },
    12: { class_type: "VAEDecode", inputs: { samples: ["11", 0], vae: ["3", 0] } },
    13: { class_type: "SaveImage", inputs: { filename_prefix: output, images: ["12", 0] } },
  };
  // An optional background photo is a third picture: the place to put the swapped person in.
  if (background) {
    graph[14] = { class_type: "LoadImage", inputs: { image: background } };
    graph[9].inputs["images.image_2"] = ["14", 0];
  }
  // Optional extra H3 Image LoRAs chain after the swap adapter.
  let model = ["4", 0];
  loras.forEach((lora, index) => {
    const id = String(20 + index);
    graph[id] = { class_type: "LoraLoaderModelOnly", inputs: { model, lora_name: lora.name, strength_model: lora.strength } };
    model = [id, 0];
  });
  graph[11].inputs.model = model;
  return graph;
}

// No scene image: generate a new photo from a written description with the character
// reference as <Picture 1>. The swap LoRA is not used because there is nothing to swap into.
export function generatePrompt({ direction = "", outfit = "", makeup = "", setting = "", background = false } = {}) {
  return [
    "A candid iPhone photo of the character in <Picture 1>.",
    background ? `Setting: the place shown in <Picture 2>${setting.trim() ? ", " + setting.trim().replace(/[.\s]+$/, "") : ""}.` : setting.trim() ? `Setting: ${setting.trim()}.` : "",
    outfit.trim() ? `Outfit: wearing exactly this: ${outfit.trim()}; do not copy the clothing from <Picture 1>.` : "",
    makeup.trim() ? `Makeup: ${makeup.trim()}.` : "",
    direction.trim() ? `Action: ${direction.trim().replace(/[.\s]+$/, "")}.` : "",
    "Keep their face, freckles, hair colour, hairstyle and skin exactly the same as in <Picture 1>.",
    "Natural phone-photo look with slight grain and ordinary lighting, not cinematic.",
  ].filter(Boolean).join(" ");
}

// Sizes are 9:16 and multiples of 32, matching the video stage.
export function generateSize(shot) {
  return (shot.still_resolution ?? shot.quality) === "standard" ? { width: 736, height: 1312 } : { width: 1088, height: 1920 };
}

export function buildH3ImageGenerateWorkflow({ models, reference, background, prompt, width, height, seed, steps = 6, loras = [], output }) {
  if (!reference) throw new Error("H3 Image needs a character reference.");
  const graph = {
    1: { class_type: "UNETLoader", inputs: { unet_name: models.unet, weight_dtype: "default" } },
    2: { class_type: "CLIPLoader", inputs: { clip_name: models.clip, type: "minimax", device: "default" } },
    3: { class_type: "VAELoader", inputs: { vae_name: models.vae } },
    8: { class_type: "LoadImage", inputs: { image: reference } },
    9: { class_type: "MiniMaxH3ImageConditioning", inputs: { clip: ["2", 0], vae: ["3", 0], prompt, width, height, "images.image_0": ["8", 0] } },
    10: { class_type: "ConditioningZeroOut", inputs: { conditioning: ["9", 0] } },
    12: { class_type: "VAEDecode", inputs: { samples: ["11", 0], vae: ["3", 0] } },
    13: { class_type: "SaveImage", inputs: { filename_prefix: output, images: ["12", 0] } },
  };
  if (background) {
    graph[14] = { class_type: "LoadImage", inputs: { image: background } };
    graph[9].inputs["images.image_1"] = ["14", 0];
  }
  let model = ["1", 0];
  loras.forEach((lora, index) => {
    const id = String(20 + index);
    graph[id] = { class_type: "LoraLoaderModelOnly", inputs: { model, lora_name: lora.name, strength_model: lora.strength } };
    model = [id, 0];
  });
  graph[11] = { class_type: "KSampler", inputs: { seed, steps, cfg: 1, sampler_name: "euler", scheduler: "simple", denoise: 1, model, positive: ["9", 0], negative: ["10", 0], latent_image: ["9", 1] } };
  return graph;
}

// What each planner camera set-up means for a still photo, so the picture is framed like a real phone photo.
const CAMERA_PHRASES = {
  "front-camera selfie": "A front-camera selfie taken at arm's length: her face and shoulders fill the frame, close to the lens, looking into it, the phone itself is not visible, slight wide-angle phone-lens look.",
  "mirror selfie": "A mirror selfie: she stands facing a mirror and holds her phone in front of her, so the phone and her reflection are visible.",
  "phone propped on a surface": "A photo from a phone propped on a surface a few steps away: a fixed, slightly low medium-wide view of her, nobody holding the camera.",
  "held by a friend nearby": "A photo taken by a friend standing nearby: a natural medium shot of her at conversation distance.",
  "handheld following from behind": "A handheld photo from behind her, following her as she moves, her back and the way ahead in view.",
  "first-person POV": "A first-person view from the eyes of whoever holds the camera, her facing the lens.",
};
export const cameraPhrase = (camera) => CAMERA_PHRASES[camera] || "Shot as a " + camera + ".";

// The opening frame of a cinema shot only needs the first moment of the action, phrased as a photo rather than a ten-second video.
export function openingMoment(direction = "") {
  const match = /^Camera:\s*([^.]+)\.\s*([\s\S]*)$/.exec(String(direction).trim());
  const camera = match ? match[1].trim() : "";
  const rest = (match ? match[2] : String(direction)).trim();
  const first = rest.split(/(?:, then |; then | then |\. )/)[0].trim().replace(/[.\s]+$/, "");
  return [camera ? cameraPhrase(camera) : "", first ? first.charAt(0).toUpperCase() + first.slice(1) + "." : ""].filter(Boolean).join(" ");
}
