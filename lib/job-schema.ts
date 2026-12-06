import { z } from "zod";
export const renderSettings = z.object({
  motion_id: z.uuid(),
  lora_id: z.uuid().optional(),
  lora_strength: z.number().min(-2).max(2),
  mode: z.enum(["animate", "remix"]),
  control: z.enum(["video", "pose"]).default("video"),
  aspect: z
    .enum(["source", "square", "portrait", "landscape"])
    .default("source"),
  motion_guidance: z.enum(["faithful", "relaxed"]).default("faithful"),
  special_actions: z.string().max(1500).default(""),
  template_prompt: z.string().max(4000).default(""),
  scene: z.string().max(2000),
  camera: z.enum(["Follow template", "Static", "Slow dolly", "Tracking"]),
  seed: z.number().int().min(0).max(2147483647),
  quality: z.enum(["draft", "standard", "high"]),
  enhancement: z.enum(["off", "lanczos2"]).default("off"),
  template: z.enum(["Dance", "Walk", "Run", "Gesture", "Custom"]),
  length_mode: z
    .enum(["preview", "full", "windowed", "check"])
    .default("windowed"),
  start: z.number().min(0),
});
export function validateRender(settings: z.infer<typeof renderSettings>) {
  if (settings.mode === "animate" && settings.control === "pose")
    throw new Error(
      "Preprocessed pose clips require Guided remix / Fun Control.",
    );
  if (settings.mode !== "remix" && settings.motion_guidance === "relaxed")
    throw new Error(
      "Relaxed upper-body guidance requires Guided remix / Fun Control.",
    );
}
