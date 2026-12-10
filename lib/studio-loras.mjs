// Studio LoRAs are defaults applied to every opening frame and video (for example a realism LoRA).
export const emptyStudioLoras = { loras: [], still_bypassed: false, video_bypassed: false };

export function activeStudioLoras(settings) {
  if (!settings || !Array.isArray(settings.loras)) return [];
  return settings.loras
    .filter((lora) => !lora.bypassed && lora.weight !== 0 && !(lora.stage === "still" ? settings.still_bypassed : settings.video_bypassed))
    .map(({ asset_id, stage, weight }) => ({ asset_id, stage, weight }));
}

// Studio defaults go first; a LoRA chosen for the shot or scene (same stage and file) overrides the default weight.
export function mergeStudioLoras(studio, own = [], isAvailable = (_id) => true) {
  const taken = new Set(own.map((lora) => `${lora.stage}:${lora.asset_id}`));
  return [...activeStudioLoras(studio).filter((lora) => !taken.has(`${lora.stage}:${lora.asset_id}`) && isAvailable(lora.asset_id)), ...own];
}
