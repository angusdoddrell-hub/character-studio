import { deepseek, ImageCaption } from "./deepseek.mjs";
import { writeQwen } from "./qwen.mjs";
import { getDeepSeekPrompts } from "./qwen.mjs";
import { openAiCaption, openAiCaptionInstructions, OPENAI_CAPTION_MODEL } from "../lib/openai-caption.mjs";
import { insert } from "../lib/local-db.mjs";
import { randomUUID } from "node:crypto";

export async function writeCaption({ userId, jobId = "", provider = "auto", draft = "", description = "", image = "" }) {
  if (!image) throw Error("Load an image or video frame before requesting a caption.");
  if (provider === "openai") {
    const instruction = getDeepSeekPrompts(userId).find((item) => item.id === "caption").text;
    insert("ai_prompts", { id: randomUUID(), user_id: userId, job_id: jobId || null, provider: "OpenAI", model: OPENAI_CAPTION_MODEL,
      purpose: "Image caption suggestion", system_prompt: openAiCaptionInstructions(instruction), user_prompt: JSON.stringify({ draft, description }), attachments: ["Reference image"] });
    return openAiCaption({ image, instruction, draft, description });
  }
  if (provider === "qwen" || (provider === "auto" && !process.env.DEEPSEEK_API_KEY)) {
    const local = await writeQwen({
      userId, jobId, purpose: "Caption suggestion", keys: ["caption"],
      input: { draft, description }, image, schema: ImageCaption, requireVision: true,
      format: "Use the attached visual as the primary reference. Ground the caption in visible details and use the draft or description only as context. Return one string key called caption.",
      maxTokens: 240,
    });
    if (local) return { ...local, provider: "Qwen" };
    throw Error("Qwen could not write a caption. Check that the pod is connected and Qwen has finished loading, then try again. You can choose DeepSeek separately if you wish.");
  }
  const fallback = await deepseek(
    "Write one natural social photo or video caption of at most 160 characters. Ground the caption in the attached image or video frame and its visible details. Use the draft or description only as context. Omit hashtags, quotation marks, and commentary.",
    image, ImageCaption,
    { userId, jobId: jobId || null, purpose: "Image caption suggestion", editorInput: { draft, description } },
  );
  return { ...fallback, provider: "DeepSeek" };
}
