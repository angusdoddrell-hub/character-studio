// Pure helpers for the AI film planner: build what DeepSeek is shown and turn its answer into storyboard shots.
export const MAX_SHOTS = 12;
export const CAMERAS = ["front-camera selfie", "phone propped on a surface", "held by a friend nearby", "mirror selfie", "handheld following from behind", "first-person POV"];

export function planInput({ idea, character, scenes, cards = {}, locations = [], filmLocation, targetSeconds, current, note, index }) {
  return {
    idea,
    // Appearance and outfit text are left out on purpose: reference photos carry identity, and the profile's outfit used to leak into every shot.
    character: { name: character.name, bio: String(character.bio || "").slice(0, 300) },
    saved_scenes: scenes.map((scene) => ({ id: scene.id, name: scene.name, note: String(scene.prompt || "").replace(/\s+/g, " ").slice(0, 200), ...(cards[scene.id] ? { look: cards[scene.id] } : {}) })),
    ...(locations.length ? { saved_locations: locations.map((place) => ({ id: place.id, name: place.name, description: text(place.prompt, 400) })) } : {}),
    ...(filmLocation ? { film_location: { id: filmLocation.id, name: filmLocation.name, description: text(filmLocation.prompt, 400) } } : {}),
    limits: { min_shots: 2, max_shots: MAX_SHOTS, typical_seconds_per_shot: 10, allowed_seconds: "2 to 15", target_total_seconds: targetSeconds || "your choice, usually 40 to 90", ...(targetSeconds ? { suggested_shots: Math.min(MAX_SHOTS, Math.max(2, Math.round(targetSeconds / 10))), suggested_seconds_per_shot: Math.min(15, Math.max(5, Math.round(targetSeconds / Math.min(MAX_SHOTS, Math.max(2, Math.round(targetSeconds / 10)))))) } : {}) },
    ...(current ? { current_plan: current } : {}),
    ...(note ? { change_requested: note } : {}),
    ...(index !== undefined ? { rewrite_only_shot_number: index + 1 } : {}),
  };
}

// The model sometimes writes a long camera description; map it to one of the known set-ups.
export function matchCamera(value) {
  const t = String(value || "").toLowerCase();
  if (!t) return "";
  if (t.includes("mirror")) return "mirror selfie";
  if (t.includes("pov") || t.includes("first-person") || t.includes("first person")) return "first-person POV";
  if (t.includes("propped") || t.includes("tripod") || t.includes("surface") || t.includes("stand")) return "phone propped on a surface";
  if (t.includes("friend") || t.includes("held by") || t.includes("someone")) return "held by a friend nearby";
  if (t.includes("behind") || t.includes("follow")) return "handheld following from behind";
  if (t.includes("selfie") || t.includes("front")) return "front-camera selfie";
  return "";
}
const text = (value, max) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "");

// Validate one raw shot from the model. Unknown scene ids become custom shots rather than failing the plan.
export function normalizeShot(raw, sceneIds, locationIds = new Set()) {
  if (!raw || typeof raw !== "object") throw Error("A shot was not an object.");
  const sceneId = sceneIds.has(raw.scene_id) && raw.source !== "custom" ? raw.scene_id : "";
  const locationId = locationIds.has(raw.location_id) ? raw.location_id : "";
  const when = [text(raw.time_of_day, 40), text(raw.weather, 60)].filter(Boolean).join(", ");
  const place = text(raw.location, 400).replace(/[.\s]+$/, "");
  const location = sceneId && !locationId ? "" : [place, when].filter(Boolean).join(". ");
  const action = text(raw.action, 600);
  if (!sceneId && !location && !locationId) throw Error("A custom shot had no location.");
  if (!action) throw Error("A shot had no action.");
  // A saved scene image already fixes the camera; only a new-photo shot needs one.
  const camera = sceneId ? "" : matchCamera(raw.camera);
  const seconds = Math.min(15, Math.max(2, Math.round(Number(raw.seconds)) || 10));
  return {
    sceneId, locationId, location, clothing: text(raw.outfit, 300), makeup: text(raw.makeup, 200),
    direction: [camera && `Camera: ${camera}.`, action].filter(Boolean).join(" ").slice(0, 800),
    sound: text(raw.sound, 300), seconds, reason: text(raw.why, 240),
  };
}

export function normalizePlan(raw, sceneIds, locationIds = new Set()) {
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.shots)) throw Error("The plan had no shots list.");
  const shots = raw.shots.slice(0, MAX_SHOTS).map((shot) => normalizeShot(shot, sceneIds, locationIds));
  if (shots.length < 2) throw Error("The plan needs at least two shots.");
  return { title: text(raw.title, 120) || "Untitled film", synopsis: text(raw.synopsis, 2500), shots };
}

export function normalizeSingle(raw, sceneIds, locationIds = new Set()) {
  return normalizeShot(raw?.shot ?? raw, sceneIds, locationIds);
}
