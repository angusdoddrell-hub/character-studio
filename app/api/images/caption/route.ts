import { z } from "zod";
import { context, failure } from "@/lib/server";
import { qwenAvailability } from "@/worker/qwen.mjs";
import { writeCaption } from "@/worker/captions.mjs";

const input = z.object({
  provider: z.enum(["auto", "deepseek", "qwen", "openai"]).default("auto"),
  draft: z.string().max(160),
  description: z.string().max(4000),
  image: z.string().max(500000).regex(/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/),
});

export async function GET(request: Request) {
  try {
    await context(request);
    const available = await qwenAvailability();
    return Response.json({ deepseek: Boolean(process.env.DEEPSEEK_API_KEY), qwen: available.vision, openai: Boolean(process.env.OPENAI_API_KEY) });
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: Request) {
  try {
    const { user } = await context(request);
    return Response.json(await writeCaption({ userId: user.id, ...input.parse(await request.json()) }));
  } catch (error) {
    return failure(error);
  }
}
