import { open } from "node:fs/promises";

// Reads only the safetensors header. Trainers record what the LoRA was made
// for, which is more reliable than the file name or the type chosen on upload:
//   "minimaxh3image/lora" / ss_base_model_version "minimax_h3_image"  -> opening-frame (image) model
//   "minimaxh3/lora"      / ss_base_model_version "minimax_h3"        -> video model
// Files with no such metadata are reported as "unknown", never guessed.
export async function readHeaderMetadata(file) {
  const handle = await open(file, "r");
  try {
    const prefix = Buffer.alloc(8);
    await handle.read(prefix, 0, 8, 0);
    const length = Number(prefix.readBigUInt64LE());
    if (length < 2 || length > 16 * 1024 ** 2) throw Error("Invalid safetensors header");
    const header = Buffer.alloc(length);
    await handle.read(header, 0, length, 8);
    const parsed = JSON.parse(header.toString("utf8"));
    const metadata = parsed.__metadata__ || {};
    delete parsed.__metadata__;
    return { metadata, tensors: Object.keys(parsed) };
  } finally {
    await handle.close();
  }
}

export function detectLoraStage({ metadata = {}, tensors = [] } = {}) {
  const text = [
    metadata["modelspec.architecture"],
    metadata.ss_base_model_version,
    metadata.base_model,
    metadata.ss_sd_model_name,
  ].filter(Boolean).join(" ").toLowerCase();
  if (/h3[\s_-]?image/.test(text)) return { stage: "image", evidence: "trained for the H3 Image model" };
  if (/minimax[\s_-]?h3|\bh3\b/.test(text)) return { stage: "video", evidence: "trained for the H3 video model" };
  if (tensors.some((key) => /audio_patch_proj|final_layer/.test(key))) return { stage: "video", evidence: "contains video-model (audio/final layer) weights" };
  return { stage: "unknown", evidence: "no training metadata in the file" };
}

export async function inspectLora(file) {
  const header = await readHeaderMetadata(file);
  return { ...detectLoraStage(header), tensors: header.tensors.length, captions: trainingCaptions(header.metadata) };
}

// Training captions are stored by kohya-style trainers in ss_tag_frequency as
// {dataset: {caption: count}}. A handful, spread across the set, shows the
// phrasing the LoRA was trained on, which is the best guide for prompt wording.
export function trainingCaptions(metadata = {}, limit = 6) {
  let parsed;
  try { parsed = JSON.parse(metadata.ss_tag_frequency || "{}"); } catch { return { count: 0, samples: [] }; }
  const all = [...new Set(Object.values(parsed).flatMap((set) => (set && typeof set === "object" ? Object.keys(set) : [])))]
    .map((caption) => caption.replace(/\s+/g, " ").trim())
    .filter((caption) => caption.length > 3);
  const step = Math.max(1, Math.floor(all.length / limit));
  const samples = all.filter((_caption, index) => index % step === 0).slice(0, limit).map((caption) => caption.slice(0, 200));
  return { count: all.length, samples };
}
