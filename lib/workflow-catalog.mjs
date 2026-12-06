import {
  buildWorkflow,
  buildExtensionWorkflow,
  MODELS,
} from "../worker/workflows.mjs";
import { dimensions } from "../worker/presets.mjs";
export const accelerator = "lightx2v";
export const relight = "wan-animate-relight";
export const builtinAdapters = [
  {
    id: relight,
    name: "Wan Animate · scene relighting",
    file: MODELS.relight,
    description: "Matches the replacement performer to the template lighting.",
    workflow: "animate-high",
  },
  {
    id: accelerator,
    name: "LightX2V · speed adapter",
    file: MODELS.animateLora,
    description: "Six-step motion previews for Wan Animate.",
    workflow: "animate-draft",
  },
];
export function compatibleBuiltin(key, id) {
  return id === relight
    ? key.startsWith("animate-")
    : id === accelerator && ["animate-draft", "animate-standard", "animate-high"].includes(key);
}
export const workflows = [
  ...["animate", "remix"].flatMap((mode) =>
    ["draft", "standard", "high"].map((quality) => ({
      id: mode + "-" + quality,
      name:
        (mode === "animate" ? "Character replacement" : "Guided remix") +
        " · " +
        quality,
      mode,
      quality,
      description:
        mode === "animate"
          ? "Replace the performer while retaining the source scene, pose and expression."
          : "Rebuild the scene around the character using motion or pose guidance.",
    })),
  ),
  {
    id: "remix-relaxed",
    name: "Upper-body variation",
    mode: "remix",
    quality: "draft",
    description:
      "Loosen upper-body pose guidance for a different gesture. The LoRA settings apply across quality levels.",
  },
  {
    id: "extend-5s",
    name: "Extend beyond template",
    mode: "imagine",
    quality: "standard",
    description:
      "Generate five more seconds from the last rendered frame using Wan 5B. No additional template footage is required.",
  },
];
export function workflowKey(p) {
  if (p.extension_kind === "imagine") return "extend-5s";
  if (p.mode === "remix" && p.motion_guidance === "relaxed")
    return "remix-relaxed";
  return p.mode + "-" + p.quality;
}
export function defaultStack(id) {
  return ["animate-draft", "animate-high"].includes(id) ? [{ id: accelerator, weight: 1 }] : [];
}
export function stackForJob(stack, settings) {
  if (!settings.lora_id || settings.extension_kind === "imagine") return stack;
  const extra = { id: settings.lora_id, weight: settings.lora_strength ?? 0.8 };
  return stack.some((item) => item.id === extra.id)
    ? stack.map((item) => (item.id === extra.id ? extra : item))
    : [...stack, extra];
}
export function previewWorkflow(recipe, stack, options = {}) {
  const args = {
    image: "character reference",
    video: "motion template",
    ...(recipe.mode === "imagine"
      ? { width: 640, height: 352 }
      : dimensions(recipe.quality, "source", 832, 480)),
    prompt: "Positive prompt for this render",
    negative: "Negative prompt for this render",
    seed: 42,
    output: "studio/result",
    ...recipe,
    ...options,
    loras: stack
      .filter((item) => item.weight !== 0)
      .map((item) => ({
        name: builtinAdapters.find((a) => a.id === item.id)?.file ?? item.name,
        strength: item.weight,
      })),
    motion_guidance: recipe.id === "remix-relaxed" ? "relaxed" : "faithful",
  };
  return recipe.mode === "imagine"
    ? buildExtensionWorkflow({ ...args, image: "last rendered frame" })
    : buildWorkflow(args);
}
