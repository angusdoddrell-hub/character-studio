import { limitCharacterReferences, selectSceneImage, selectLocationImage } from "./scene-selection.mjs";
import { mergeStudioLoras } from "./studio-loras.mjs";

// Resolve scene images and saved LoRAs at enqueue time so edits cannot change an existing job.
export function prepareCinemaShots(db, owner, shots, characterRefs, referenceLimit, customLoras, seed, studio = null) {
  const withStudio = (loras) => mergeStudioLoras(studio, loras, (id) => Boolean(db.get("assets", { id, user_id: owner, kind: "lora" })));
  const build = (shot, index) => {
    if (!shot.scene_id) return { ...shot, scene_id: "", scene_name: "Custom shot", scene_prompt: "", references: limitCharacterReferences(characterRefs, undefined, referenceLimit), loras: withStudio(customLoras) };
    const category = db.get("scene_categories", { id: shot.scene_id, user_id: owner });
    if (!category) throw Error(`Scene for shot ${index + 1} is unavailable.`);
    const image = selectSceneImage(db, owner, category.id, (seed + index) % 2147483647);
    if (!db.get("assets", { id: image, user_id: owner, kind: "image" })) throw Error(`The scene image for shot ${index + 1} is unavailable.`);
    const settings = db.get("scene_loras", { id: category.id, user_id: owner })?.settings;
    const saved = (settings?.loras || []).filter((lora) => !lora.bypassed && !(lora.stage === "still" ? settings.still_bypassed : settings.video_bypassed));
    const seen = new Set();
    // A LoRA deleted after it was saved to the scene is skipped with a notice instead of blocking the whole film.
    const notices = [];
    const loras = [];
    for (const lora of saved) {
      const key = `${lora.stage}:${lora.asset_id}`;
      const valid = ["still", "video"].includes(lora.stage) && Number.isFinite(lora.weight) && Math.abs(lora.weight) <= 2;
      const asset = valid && !seen.has(key) ? db.get("assets", { id: lora.asset_id, user_id: owner, kind: "lora" }) : null;
      if (!asset) { notices.push(`A saved ${lora.stage === "still" ? "opening-frame" : "video"} LoRA for ${category.name} is unavailable and was skipped.`); continue; }
      seen.add(key);
      loras.push({ asset_id: lora.asset_id, stage: lora.stage, weight: lora.weight });
    }
    if (loras.length > 8) throw Error(`Too many LoRAs saved for ${category.name}.`);
    return { ...shot, scene_name: category.name, scene_prompt: db.get("scene_prompts", { id: category.id, user_id: owner })?.prompt || "", scene_asset_id: image, references: limitCharacterReferences(characterRefs, image, referenceLimit), loras: withStudio(loras), ...(notices.length ? { lora_notices: notices } : {}) };
  };
  // Optional background: a shot's own choice wins, then its scene's default location. "none" switches the background off.
  const place = (built, shot, index) => {
    const wanted = shot.location_id === "none" ? "" : (shot.location_id || (shot.scene_id ? db.get("scene_locations", { id: shot.scene_id, user_id: owner })?.location_id : "") || "");
    if (!wanted) return built;
    const location = db.get("location_categories", { id: wanted, user_id: owner });
    if (!location) return { ...built, lora_notices: [...(built.lora_notices || []), `A location chosen for shot ${index + 1} no longer exists, so that shot has no background photo.`] };
    const image = selectLocationImage(db, owner, location.id, (seed + index) % 2147483647);
    if (!db.get("assets", { id: image, user_id: owner, kind: "image" })) throw Error(`The location photo for shot ${index + 1} is unavailable.`);
    return { ...built, background_asset_id: image, location_id: location.id, location_name: location.name, location_description: db.get("location_prompts", { id: location.id, user_id: owner })?.prompt || location.name };
  };
  return shots.map((shot, index) => place(build(shot, index), shot, index));
}

// Reserve a separate slot for the previous shot without dropping the scene image.
export function cinemaReferences(references, sceneId, continuityId) {
  if (!continuityId) return references;
  const identities = references.filter((id) => id !== sceneId && id !== continuityId);
  return [...identities.slice(0, sceneId ? 7 : 8), continuityId, ...(sceneId && sceneId !== continuityId ? [sceneId] : [])];
}
