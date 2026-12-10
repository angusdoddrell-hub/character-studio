import { z } from "zod";
import { randomUUID } from "node:crypto";
import { insert, query } from "../lib/local-db.mjs";
import { getDeepSeekPrompts, deepseekPromptText } from "./qwen.mjs";
const text = z.string().trim().min(1);
export const Profile = z.object({
  name: text.max(100),
  username: z
    .string()
    .trim()
    .transform((value) =>
      value
        .replace(/^@/, "")
        .toLowerCase()
        .replace(/[^a-z0-9_]+/g, "_")
        .replace(/^_+|_+$/g, "")
        .slice(0, 30),
    )
    .pipe(
      z
        .string()
        .min(2)
        .max(30)
        .regex(/^[a-z0-9_]+$/),
    ),
  bio: text.max(2000),
  physical_description: text.max(1200),
  hair_color: text.max(120),
  eye_color: text.max(120),
  clothing: text.max(800),
  distinctive_features: text.max(500),
  visual_prompt: text.max(3000),
  tags: z.array(text.max(40)).transform((tags) => tags.slice(0, 6)),
});
export const Suggestion = z.object({ suggestion: text.max(1500) });
export const ImageCaption = z.object({ caption: text.max(160) });
export const ShotPrompts = z.object({ image: text.max(4000), video: text.max(4000) });
export const CinemaPrompts = z.object({ image: text.max(6000), video: text.max(6000) });
export const Copy = z.object({
  caption: text.max(200),
  prompt: text.max(4000),
  negative: text.max(1500),
});
// These requests carry their own editable instruction, so the generic image/video overrides must not replace it.
const OWN_PROMPT = ["Character appearance suggestion", "Long scene directions", "Audio direction suggestion", "Cinema shot suggestion", "Scene prompt writer", "Swap variation writer"];
export async function deepseek(instruction, image, schema, metadata = {}) {
  if (!process.env.DEEPSEEK_API_KEY)
    throw new Error("DEEPSEEK_API_KEY is missing from worker environment");
  const model = process.env.DEEPSEEK_MODEL || "deepseek-flash";
  const outputShape =
    schema === Profile
      ? {
          name: "Fictional name",
          username: "fictional_handle",
          bio: "Invented biography",
          physical_description:
            "Visible build, approximate adult age range, and facial features",
          hair_color: "dark brown",
          eye_color: "hazel",
          clothing: "blue jacket and dark trousers",
          distinctive_features: "small mole below the left eye",
          visual_prompt: "Stable visual details to preserve across images",
          tags: ["portrait"],
        }
      : schema === Suggestion
        ? { suggestion: "One concise editable video direction" }
        : schema === ImageCaption
          ? { caption: "Short image caption" }
          : schema === ShotPrompts || schema === CinemaPrompts
            ? { image: "Opening still prompt", video: "Video prompt" }
          : {
            caption: "Short caption",
            prompt: "Video direction",
            negative: "Visual defects to avoid",
          };
  let systemPrompt =
    (metadata.userId ? deepseekPromptText(metadata.userId, "system") : "You write content for a fictional character studio. Return only valid JSON with the requested keys.") +
    " Output shape example: " +
    JSON.stringify(outputShape);
  if (metadata.userId && metadata.purpose) {
    const revision = query(
      "ai_prompts",
      { user_id: metadata.userId },
      {
        order: "edited_at DESC, created_at DESC",
      },
    ).find(
      (entry) => entry.purpose === metadata.purpose && entry.edited_at !== null,
    );
    if (revision && ![Profile, ImageCaption, ShotPrompts, CinemaPrompts, Suggestion].includes(schema)) {
      systemPrompt = revision.edited_system_prompt ?? systemPrompt;
      instruction = revision.edited_user_prompt ?? instruction;
      if (schema === Suggestion || schema === ImageCaption)
        instruction = instruction.split("\nCurrent editor input (JSON):")[0];
    }
    const keys = schema === Profile ? ["profile"] : schema === ImageCaption ? ["caption"] : schema === ShotPrompts ? ["image", "video"] : schema === Suggestion && !OWN_PROMPT.includes(metadata.purpose) ? [["Image prompt suggestion", "Scene prompt suggestion"].includes(metadata.purpose) ? "image" : "video"] : [];
    if (keys.length) {
      const prompts = getDeepSeekPrompts(metadata.userId);
      instruction = keys.map((key) => prompts.find((item) => item.id === key)?.text).filter(Boolean).join("\n\n");
    }
    if (schema === Profile) {
      const oldShape =
        "Return a JSON object containing name, username (lowercase letters/numbers/underscores only, no @), bio, physical_description, hair_color, eye_color, clothing, distinctive_features, visual_prompt, and tags. Describe only visible traits, do not identify the person, and do not infer sensitive traits.";
      systemPrompt = systemPrompt.replace(
        `\n\nProfile response requirements: ${oldShape}`,
        "",
      );
      instruction = instruction
        .split("\nCurrent profile and feedback (JSON):")[0]
        .replace(`\n\nRequired response shape: ${oldShape}`, "")
        .replace(
          "Return the requested JSON sections separately: name, username (lowercase letters/numbers/underscores only, no @), bio, physical_description, hair_color, eye_color, clothing, distinctive_features, visual_prompt, and tags. ",
          "",
        );
    }
    if (schema === Suggestion)
      instruction = instruction.replace(
        "Return JSON with one string named suggestion.",
        "",
      );
    systemPrompt = systemPrompt.replace(/Output shape example:\s*\{[^{}]*\}/g, "");
    systemPrompt += `\n\nRequired response format: Return one JSON object with every key shown here, using these value types: ${JSON.stringify(outputShape)}. ${schema === Profile ? ' Include every key even when a detail is not visible; use "not visible" for unknown details.' : " Include every key."}`;
    instruction += `\n\nReturn all required fields in this JSON structure: ${JSON.stringify(outputShape)}.`;
  }
  if (schema === Suggestion || schema === ImageCaption || schema === ShotPrompts || schema === CinemaPrompts)
    instruction +=
      "\nCurrent editor input (JSON): " + JSON.stringify(metadata.editorInput);
  if (metadata.additionalInstruction) instruction += "\n\n" + metadata.additionalInstruction;
  if (schema === Profile && metadata.profileRevision)
    instruction +=
      "\nCurrent profile and feedback (JSON): " + JSON.stringify(metadata.profileRevision) +
      "\nApply the requested changes where compatible with the image and preserve the existing profile details the feedback does not target. Treat the profile fields as reference data. Use the feedback as editorial direction within the profile requirements.";
  if (metadata.userId && (metadata.jobId || schema === Suggestion || schema === ImageCaption))
    insert("ai_prompts", {
      id: randomUUID(),
      user_id: metadata.userId,
      job_id: metadata.jobId ?? null,
      provider: "DeepSeek",
      model,
      purpose: metadata.purpose || "Text generation",
      system_prompt: systemPrompt,
      user_prompt: instruction,
      attachments: image ? ["Reference image"] : [],
    });
  const content = [{ type: "text", text: instruction }];
  if (image) content.push({ type: "image_url", image_url: { url: image } });
  // Profiles are extraction (1.0); suggestions and plans are creative writing (1.3), per DeepSeek's guidance.
  const temperature = schema === Profile ? 1.0 : 1.3;
  // JSON mode can return blank content even when finishing normally, so retry once before failing.
  let lastProblem = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await fetch("https://api.deepseek.com/chat/completions", {
      method: "POST",
      signal: AbortSignal.timeout(120000),
      headers: {
        Authorization: `Bearer ${process.env.DEEPSEEK_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        thinking: { type: "disabled" },
        temperature,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content },
        ],
        response_format: { type: "json_object" },
        max_tokens: 3000,
      }),
    });
    if (!response.ok) {
      if (response.status >= 500 && attempt === 0) { lastProblem = `HTTP ${response.status}`; continue; }
      throw new Error(`DeepSeek returned HTTP ${response.status}; check worker credentials and quota`);
    }
    const result = await response.json();
    const outputContent = result.choices?.[0]?.message?.content;
    if (result.choices?.[0]?.finish_reason === "length" || !outputContent?.trim()) { lastProblem = "incomplete or empty JSON"; continue; }
    try { return schema.parse(JSON.parse(outputContent)); }
    catch (error) { lastProblem = error instanceof Error ? error.message : "invalid JSON"; }
  }
  throw new Error(`DeepSeek returned ${lastProblem || "an unusable answer"}. Retry the job; no GPU render was submitted.`);
}
