import { buildWorkflow, validateGraph } from "./workflows.mjs";

export function readinessGraph(mode) {
  // User-selected LoRA files are staged per job. Check the base graph here.
  return buildWorkflow({
    mode,
    quality: "high",
    loras: [],
    image: "reference.png",
    video: "motion.mp4",
    prompt: "",
    negative: "",
    seed: 0,
    output: "studio/check",
  });
}

export function engineIssue(info, mode) {
  try {
    validateGraph(readinessGraph(mode), info);
    return null;
  } catch (error) {
    return (
      "Pod connected; " +
      mode +
      " unavailable. " +
      error.message +
      ". Check the pod image (angusdoddrell1/character-studio-runpod:1.2.2) and its startup model downloads."
    );
  }
}

export function installedEngines(info, requested) {
  return requested.filter((mode) => !engineIssue(info, mode));
}
export function workerConfig(env = process.env) {
  const role = env.WORKER_ROLE || "all",
    preset = env.MODEL_PRESET || "all";
  if (!["all", "cpu", "gpu"].includes(role))
    throw new Error("WORKER_ROLE must be cpu, gpu, or all");
  if (!["all", "animate", "remix"].includes(preset))
    throw new Error("MODEL_PRESET must be animate, remix, or all");
  return {
    role,
    preset,
    kinds:
      role === "cpu"
        ? ["import", "profile", "video_caption"]
        : role === "gpu"
          ? ["h3", "enhance", "image_edit"]
          : ["import", "profile", "video_caption", "h3", "enhance", "image_edit"],
    engines: [],
  };
}
