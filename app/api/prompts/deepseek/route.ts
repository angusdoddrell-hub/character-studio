import { z } from "zod";
import { context, failure } from "@/lib/server";
import { deepseekPrompts, getDeepSeekPrompts, saveDeepSeekPrompt } from "@/worker/qwen.mjs";

export async function GET(request: Request) {
  try { const { user } = await context(request); return Response.json({ prompts: getDeepSeekPrompts(user.id) }); }
  catch (error) { return failure(error); }
}
export async function PUT(request: Request) {
  try {
    const { user } = await context(request);
    const { purpose, text } = z.object({ purpose: z.string().refine((id) => Object.hasOwn(deepseekPrompts, id), "Unknown prompt."), text: z.string().trim().min(1).max(6000).nullable() }).parse(await request.json());
    saveDeepSeekPrompt(user.id, purpose, text);
    return Response.json({ prompts: getDeepSeekPrompts(user.id) });
  } catch (error) { return failure(error); }
}
