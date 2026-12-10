// Character identity is supplied by reference images; only user-authored
// scene and shot directions are added to the formatter's idea.
export function assembleH3Directions(scenePrompt = "", brief = "") {
  const scene = scenePrompt.trim() ? `Scene: ${scenePrompt.trim()}` : "";
  const direction = brief.trim() ? `Shot direction: ${brief.trim()}` : "";
  return [scene, direction].filter(Boolean).join("\n\n") || "Follow the reference images.";
}

// Split structured suggestions only when every line has a recognized label.
// Free-form or edited directions go to both passes intact.
export function splitShotDirection(brief = "") {
  const lines = brief.trim().split(/\n+/).map((line) => line.trim()).filter(Boolean);
  const fields = {};
  for (const line of lines) {
    const match = /^(Opening frame|Action|Keep consistent):\s*(.+)$/i.exec(line);
    if (!match || fields[match[1].toLowerCase()]) return { still: brief, video: brief };
    fields[match[1].toLowerCase()] = match[2];
  }
  if (!fields["opening frame"] || !fields.action) return { still: brief, video: brief };
  const consistency = fields["keep consistent"] ? `Keep consistent: ${fields["keep consistent"]}` : "";
  return {
    still: [`Opening frame: ${fields["opening frame"]}`, consistency].filter(Boolean).join("\n"),
    video: [`Action: ${fields.action}`, consistency].filter(Boolean).join("\n"),
  };
}

export function addExpressionDirection(prompt = "") {
  return `${prompt.trim()}\n\nFacial expression: Use natural, expressive facial reactions that fit the action and mood, while preserving the character's identity. Respect any explicitly requested expression.`.trim();
}

export function keepShotContinuous(prompt = "") {
  const instruction = "Keep one continuous shot with a consistent camera position, angle and scene layout. Allow camera movement explicitly requested in the direction; do not introduce unrequested cuts or viewpoint changes.";
  const field = /^(integrated_multimodal_description\s*:\s*)/im;
  return field.test(prompt) ? prompt.replace(field, (_match, prefix) => `${prefix}${instruction} `) : `${prompt.trim()}\n\n${instruction}`;
}

// Only selected LoRAs for this stage contribute triggers. Keep the H3 field
// structure intact and avoid multiplying shared trigger words.
export function addLoraTriggers(prompt, loras = [], stage) {
  const seen = new Set();
  const words = [];
  for (const lora of loras) {
    if (lora.stage !== stage || lora.weight === 0 || !lora.trigger_words) continue;
    for (const entry of lora.trigger_words.split(/[,\n]/)) {
      const word = entry.trim();
      if (word && !seen.has(word.toLocaleLowerCase())) { seen.add(word.toLocaleLowerCase()); words.push(word); }
    }
  }
  if (!words.length) return prompt;
  const addition = `${words.join(", ")}.`;
  const field = /^(integrated_multimodal_description\s*:\s*)/im;
  return field.test(prompt) ? prompt.replace(field, (_match, prefix) => `${prefix}${addition} `) : `${prompt.trim()}\n\n${addition}`;
}

// Retain the upstream H3 fields and explicit soundscape; replace only its
// generic placeholder unless the user supplies a specific sound direction.
export function applySoundscape(prompt, direction = "", context = "") {
  const requested = direction.replace(/\s+/g, " ").trim();
  const field = /^overall_soundscape\s*:\s*([^\r\n]*)/im;
  const current = field.exec(prompt);
  const explicitSilence = /\b(?:complete(?:ly)? silence|completely silent|no sounds?\b|soundless|silent film)\b/i.test(context);
  const generic = "Soft, steady ambience suited to the setting, with subtle, natural sounds from the visible movements synchronized to the action. Keep the acoustic space and sound levels consistent.";
  if (requested) {
    if (current) return prompt.replace(field, () => `overall_soundscape: ${requested}`);
    return `${prompt.trim()}\n\noverall_soundscape: ${requested}`;
  }
  if (explicitSilence) return prompt;
  if (current && /^(?:room tone|ambient sound|natural ambient sound)\.?$/i.test(current[1].trim()))
    return prompt.replace(field, () => `overall_soundscape: ${generic}`);
  if (!current) return `${prompt.trim()}\n\noverall_soundscape: ${generic}`;
  return prompt;
}

// The upstream formatter may shorten or omit parts of its input. Keep the
// author's scene direction intact in both actual prompts submitted to H3.
export function retainScenePrompt(prompt, scenePrompt = "") {
  const scene = scenePrompt.trim();
  if (!scene) return prompt;
  const normalize = (text) => text.replace(/\s+/g, " ").trim();
  if (normalize(prompt).includes(normalize(scene))) return prompt;
  return `${prompt.trim()}\n\nScene direction: ${scene}`;
}
// Saved scene prompts are written for short clips ("5-second video", "0-2 seconds: ..."). Stretch their timing to the shot's real length.
export function fitSceneTiming(prompt = "", seconds = 10) {
  const range = /(\d+)\s*[–-]\s*(\d+)(\s*seconds?)/gi;
  const ends = [...prompt.matchAll(range)].map((match) => Number(match[2]));
  const last = Math.max(0, ...ends);
  let text = prompt.replace(/\b\d+(\s*|-)second\b/gi, (_all, join) => `${seconds}${join}second`);
  if (last > 0 && last < seconds) {
    const scale = seconds / last;
    text = text.replace(range, (_all, from, to, unit) => `${Math.round(Number(from) * scale)}–${Math.round(Number(to) * scale)}${unit}`);
  }
  return text;
}
// Picture numbering follows the actual upload order; roles and views are separate.
const referenceViewHints = {
  portrait: "portrait view; use the visible facial and hair details",
  front: "front view; use the visible front-facing appearance and proportions",
  side: "side view; use the visible profile and proportions",
  back: "back view; use the visible rear appearance, hair and proportions",
  three_quarter: "three-quarter view; use the visible facial profile and proportions",
  unlabeled: "character reference; use the visible appearance details",
};
export function addReferenceIdentity(prompt, roles = [], views = [], tags = []) {
  const refs = roles.flatMap((role, index) => role === "identity" ? [`<Picture ${index + 1}>`] : []);
  if (!refs.length) return prompt;
  // Your Imagination's r2va still formatter emits this exact stock sentence
  // for every picture, including back views. Replace only its known output;
  // never rewrite user-authored shot instructions.
  let formatted = prompt;
  for (const [index, role] of roles.entries()) {
    if (role !== "identity" && role !== "continuity") continue;
    const tag = String(tags[index] || `Character ${index + 1}`).replace(/\s+/g, " ").trim().replace(/[<>]/g, "").slice(0, 40).trimEnd() || `Character ${index + 1}`;
    const stock = `<Picture ${index + 1}> is ${tag} — that exact face and hair.`;
    formatted = formatted.replace(stock, role === "continuity" ? `<Picture ${index + 1}> is the previous shot's final frame.` : `<Picture ${index + 1}> is a character reference.`);
  }
  const details = roles.flatMap((role, index) => role === "identity" ? [`<Picture ${index + 1}>: ${referenceViewHints[views[index]] || referenceViewHints.unlabeled}.`] : []);
  return `${formatted.trim()}\n\nCharacter reference: ${refs.join(", ")} ${refs.length === 1 ? "shows the character" : "show the same character from different views"}. ${details.join(" ")} These views provide appearance, not the target pose or framing. ${roles.includes("scene") ? "Use the scene reference for composition, not character identity. " : ""}Follow the requested scene and shot, including explicit appearance or outfit changes.`;
}

// Only explicitly selected, user-curated details; the reference remains authoritative.
export function addIdentityDetails(prompt, details, stage = "still") {
  const value = typeof details === "string" ? details.trim().slice(0, 500) : "";
  if (!value) return prompt;
  const instruction = stage === "video"
    ? `Preserve these character details where visible in the opening frame: ${value}. Follow explicit changes requested for this shot.`
    : `Preserve these character details: ${value}. Follow the character reference images and any explicitly requested changes.`;
  const field = /^(integrated_multimodal_description\s*:\s*)/im;
  return stage === "video" && field.test(prompt) ? prompt.replace(field, (_match, prefix) => `${prefix}${instruction} `) : `${prompt.trim()}\n\n${instruction}`;
}
