import { existsSync } from "node:fs";
import { context, failure } from "@/lib/server";
import { mediaPath } from "@/lib/local-media.mjs";
import { inspectLora } from "@/lib/lora-inspect.mjs";
import { loraType } from "@/lib/h3-image-lora.mjs";

// Compares what each LoRA file says it was trained for with the type set in
// the library. A mismatch means the LoRA is applied to the wrong stage (an
// image LoRA marked "video" never touches the opening frame).
export async function GET(request: Request) {
  try {
    const { db, user } = await context(request);
    const assets = db.query("assets", { user_id: user.id, kind: "lora" });
    const items = [];
    for (const asset of assets) {
      // The swap adapter is applied automatically by the app and is never picked by hand.
      if (/character swap/i.test(asset.name)) continue;
      const meta = db.get("lora_metadata", { id: asset.id, user_id: user.id });
      const stored = loraType({ name: asset.name, lora_type: meta?.lora_type });
      let detected: { stage: string; evidence: string; captions?: { count: number; samples: string[] } } = { stage: "unknown", evidence: "file not available on this server" };
      try {
        const file = mediaPath(asset.path);
        if (existsSync(/*turbopackIgnore: true*/ file)) detected = await inspectLora(file);
      } catch { detected = { stage: "unknown", evidence: "header could not be read" }; }
      items.push({
        id: asset.id,
        stored,
        detected: detected.stage,
        evidence: detected.evidence,
        mismatch: detected.stage !== "unknown" && detected.stage !== stored,
        missing_trigger: !String(meta?.trigger_words || "").trim(),
        captions: detected.captions ?? { count: 0, samples: [] },
      });
    }
    return Response.json({ items });
  } catch (error) { return failure(error); }
}
