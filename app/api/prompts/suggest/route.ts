import { z } from "zod";
import { context, failure } from "@/lib/server";
import { deepseek, Suggestion } from "../../../../worker/deepseek.mjs";
import { writeQwen } from "../../../../worker/qwen.mjs";

const input = z.object({
  field: z.enum(["template_prompt", "scene", "special_actions"]),
  draft: z.string().max(4000),
  mode: z.enum(["animate", "remix"]),
});
export async function POST(request: Request) {
  try {
    const { user } = await context(request);
    const editorInput = input.parse(await request.json());
    const instruction = "Write one concise video direction for the specified field. Refine the draft while retaining its intent. For an empty draft, propose a usable starting point. For animate mode preserve the template background, camera and choreography unless the draft requests a change.";
    const local = !process.env.DEEPSEEK_API_KEY && await writeQwen({
      userId: user.id,
      purpose: "Video prompt suggestion",
      keys: ["video"],
      input: { instruction, ...editorInput },
      schema: Suggestion,
      format: "Use exactly one string key called suggestion. Return only the JSON object.",
      maxTokens: 500,
    });
    if (local) return Response.json({ ...local, provider: "Qwen" });
    const result = await deepseek(instruction, null, Suggestion,
      { userId: user.id, purpose: "Video prompt suggestion", editorInput });
    return Response.json({ ...result, provider: "DeepSeek" });
  } catch (error) {
    return failure(error);
  }
}
