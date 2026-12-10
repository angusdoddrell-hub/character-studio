import { randomInt } from "node:crypto";

// Select once when the job is created; persist the returned asset ID with the job.
export function selectSceneImage(db, owner, categoryId, seed) {
  const images = db.query("scene_images", { user_id: owner, category_id: categoryId }, { order: "created_at ASC, id ASC" }).filter((item) => !db.get("media_trash", { user_id: owner, asset_id: item.asset_id }));
  if (!images.length) throw new Error("Add at least one image to this scene category.");
  return images[seed === undefined ? randomInt(images.length) : seed % images.length].asset_id;
}

// A location can hold several photos of one place (different angles); rotate through them by shot.
export function selectLocationImage(db, owner, locationId, seed) {
  const images = db.query("location_images", { user_id: owner, category_id: locationId }, { order: "created_at ASC, id ASC" }).filter((item) => !db.get("media_trash", { user_id: owner, asset_id: item.asset_id }));
  if (!images.length) throw new Error("Add at least one image to this location.");
  return images[seed === undefined ? randomInt(images.length) : seed % images.length].asset_id;
}

export function characterReferenceIds(db, owner, characterId) {
  const character = db.get("characters", { id: characterId, user_id: owner });
  if (!character) throw new Error("Character unavailable.");
  const additional = db.query("character_references", { user_id: owner, character_id: characterId });
  return [...new Set([character.asset_id, ...additional.map((item) => item.asset_id)])].filter((id) => !db.get("media_trash", { user_id: owner, asset_id: id }));
}


// Keep the original reference first and preserve the scene's separate slot.
export function limitCharacterReferences(references, scene, limit = 9) {
  return [...references.filter((id) => id !== scene).slice(0, Math.min(limit, scene ? 8 : 9)), ...(scene ? [scene] : [])];
}
