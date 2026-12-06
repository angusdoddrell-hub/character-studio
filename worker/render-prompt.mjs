export function buildRenderCopy(character, settings) {
  const appearance = [
    character.physical_description || character.appearance,
    character.hair_color && "Hair: " + character.hair_color,
    character.eye_color && "Eyes: " + character.eye_color,
    character.clothing,
    character.distinctive_features,
    character.visual_prompt,
  ]
    .filter(Boolean)
    .join(". ");
  const direction =
    settings.mode === "animate"
      ? "Replace the template performer with the reference character. Follow the template movement and match its lighting."
      : "Render the reference character following the template motion.";
  const prompt = [
    direction,
    settings.mode === "animate"
      ? character.preserve_details
      : [appearance, character.preserve_details].filter(Boolean).join(". "),
    settings.template_prompt,
    settings.scene,
    settings.camera &&
      settings.camera !== "Follow template" &&
      "Camera: " + settings.camera,
    settings.special_actions,
  ]
    .map((part) => part && part.trim())
    .filter(Boolean)
    .join("\n");
  return {
    caption:
      character.name + " · " + (settings.template || "Custom").toLowerCase(),
    prompt: settings.prompt_revision?.positive ?? prompt,
    negative:
      settings.prompt_revision?.negative ??
      "identity drift, flicker, ghosting, distorted anatomy",
  };
}
