import { z } from "zod";
import { context, failure } from "@/lib/server";
import { deepseek, Suggestion } from "@/worker/deepseek.mjs";
import { writeQwen, qwenPrompts } from "@/worker/qwen.mjs";

export async function POST(request: Request) {
  try {
    const { user } = await context(request);
    const input = z.object({ draft: z.string().trim().min(1).max(4000) }).parse(await request.json());
    const local = !process.env.DEEPSEEK_API_KEY && await writeQwen({ userId: user.id, purpose: "Image prompt suggestion", keys: ["image"],
      input, schema: Suggestion, format: "Use one string key called suggestion." });
    if (local) return Response.json({ ...local, provider: "Qwen" });
    const result = await deepseek(qwenPrompts.image.text, null, Suggestion,
      { userId: user.id, purpose: "Image prompt suggestion", editorInput: input });
    return Response.json({ ...result, provider: "DeepSeek" });
  } catch (error) {
    return failure(error);
  }
}
