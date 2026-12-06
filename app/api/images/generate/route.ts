import { context, failure } from "@/lib/server";
import { generateOpenAiImage, OpenAiImageError } from "@/lib/openai-images.mjs";
import { z } from "zod";

const requestSchema = z.object({
  prompt: z.string().trim().min(1).max(4000),
});

export async function POST(request: Request) {
  try {
    await context(request);
    const { prompt } = requestSchema.parse(await request.json());
    const image = await generateOpenAiImage(prompt);
    return Response.json({ image });
  } catch (error) {
    if (error instanceof OpenAiImageError)
      return Response.json(
        { error: error.message, retryable: error.retryable },
        { status: error.status },
      );
    return failure(error);
  }
}
