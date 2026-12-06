import { limitCharacterReferences, selectSceneImage } from "./scene-selection.mjs";

// Resolve scene images and saved LoRAs at enqueue time so edits cannot change an existing job.
export function prepareCinemaShots(db, owner, shots, characterRefs, referenceLimit, customLoras, seed) {
  return shots.map((shot, index) => {
    if (!shot.scene_id) return { ...shot, scene_name: "Custom shot", scene_prompt: "", references: limitCharacterReferences(characterRefs, undefined, referenceLimit), loras: customLoras };
    const category = db.get("scene_categories", { id: shot.scene_id, user_id: owner });
    if (!category) throw Error(`Scene for shot ${index + 1} is unavailable.`);
    const image = selectSceneImage(db, owner, category.id, (seed + index) % 2147483647);
    if (!db.get("assets", { id: image, user_id: owner, kind: "image" })) throw Error(`The scene image for shot ${index + 1} is unavailable.`);
    const settings = db.get("scene_loras", { id: category.id, user_id: owner })?.settings;
    const saved = (settings?.loras || []).filter((lora) => !lora.bypassed && !(lora.stage === "still" ? settings.still_bypassed : settings.video_bypassed));
    const seen = new Set();
    const loras = saved.map((lora) => {
      const key = `${lora.stage}:${lora.asset_id}`;
      if (!["still", "video"].includes(lora.stage) || !Number.isFinite(lora.weight) || Math.abs(lora.weight) > 2 || seen.has(key) || !db.get("assets", { id: lora.asset_id, user_id: owner, kind: "lora" })) throw Error(`A saved LoRA for ${category.name} is unavailable or invalid. Update its scene settings.`);
      seen.add(key);
      return { asset_id: lora.asset_id, stage: lora.stage, weight: lora.weight };
    });
    if (loras.length > 8) throw Error(`Too many LoRAs saved for ${category.name}.`);
    return { ...shot, scene_name: category.name, scene_prompt: db.get("scene_prompts", { id: category.id, user_id: owner })?.prompt || "", scene_asset_id: image, references: limitCharacterReferences(characterRefs, image, referenceLimit), loras };
  });
}

// Reserve a separate slot for the previous shot without dropping the scene image.
export function cinemaReferences(references, sceneId, continuityId) {
  if (!continuityId) return references;
  const identities = references.filter((id) => id !== sceneId && id !== continuityId);
  return [...identities.slice(0, sceneId ? 7 : 8), continuityId, ...(sceneId && sceneId !== continuityId ? [sceneId] : [])];
}
