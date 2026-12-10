// Library LoRAs made for H3 Image are named "[H3 Image] ...". The swap adapter itself is always applied automatically.
export function isH3ImageLora(name = "") {
  return /^\[H3 Image\]/i.test(name) && !/character swap/i.test(name);
}

// Every LoRA is for the opening image or for the video. A choice made when it was added wins; older ones are told apart by name.
export function loraType(asset = {}) {
  if (asset.lora_type === "image" || asset.lora_type === "video") return asset.lora_type;
  return isH3ImageLora(asset.name) ? "image" : "video";
}
export const loraFitsStage = (asset, stage) => loraType(asset) === (stage === "still" ? "image" : "video");
