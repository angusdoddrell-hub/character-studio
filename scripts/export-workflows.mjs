import { mkdir, writeFile } from "node:fs/promises";
import { buildWorkflow, buildExtensionWorkflow } from "../worker/workflows.mjs";
import { dimensions } from "../worker/presets.mjs";
await mkdir("public/workflows", { recursive: true });
for (const mode of ["animate", "remix"])
  for (const quality of ["draft", "standard", "high"]) {
    const graph = buildWorkflow({
      mode,
      quality,
      ...dimensions(quality, "source", 832, 480),
      image: "reference.png",
      video: "motion.mp4",
      prompt:
        mode === "animate"
          ? "Replace the template performer with the reference character. Follow the template movement and match its lighting."
          : "The reference character follows the supplied pose sequence with consistent appearance and natural movement.",
      negative:
        "distorted anatomy, extra limbs, flicker, warped hands, blurry face, text, watermark",
      seed: 42,
      output: `studio/${mode}-${quality}`,
    });
    await writeFile(
      `public/workflows/${mode}-${quality}.api.json`,
      JSON.stringify(graph, null, 2) + "\n",
    );
  }
await writeFile(
  "public/workflows/remix-relaxed.api.json",
  JSON.stringify(
    buildWorkflow({
      mode: "remix",
      quality: "draft",
      ...dimensions("draft", "source", 832, 480),
      image: "reference.png",
      video: "motion.mp4",
      prompt:
        "The referenced character runs forward, briefly turns their head to look behind, then raises one hand in a small wave. Natural balance and coherent anatomy.",
      negative:
        "distorted anatomy, extra limbs, flicker, warped hands, blurry face",
      seed: 42,
      output: "studio/remix-relaxed",
      motion_guidance: "relaxed",
    }),
    null,
    2,
  ) + "\n",
);
await writeFile(
  "public/workflows/extend-5s.api.json",
  JSON.stringify(
    buildExtensionWorkflow({
      image: "last-frame.png",
      width: 640,
      height: 352,
      prompt:
        "Continue the shot with natural movement and consistent lighting.",
      negative: "identity drift, flicker",
      seed: 42,
      output: "studio/continuation",
    }),
    null,
    2,
  ) + "\n",
);
