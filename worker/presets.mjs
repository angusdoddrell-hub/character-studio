export function clipPlan(available, lengthMode) {
  const total = lengthMode === "full" ? available : Math.min(available, lengthMode === "check" ? 48 : 240);
  const capacity = lengthMode === "windowed" || lengthMode === "full" ? 80 : Math.max(1, total);
  return { total, capacity, count: Math.ceil(total / capacity) };
}
export function dimensions(
  quality = "draft",
  aspect = "source",
  width = 1,
  height = 1,
  frames = 81,
) {
  const max =
    quality === "draft" ? 512 : quality === "high" && frames <= 81 ? 832 : 640;
  const ratio =
    aspect === "portrait"
      ? 2 / 3
      : aspect === "landscape"
        ? 3 / 2
        : aspect === "square"
          ? 1
          : width / height;
  if (!Number.isFinite(ratio) || ratio <= 0)
    throw new Error("Invalid source dimensions");
  return {
    width: Math.max(16, Math.round((ratio >= 1 ? max : max * ratio) / 16) * 16),
    height: Math.max(
      16,
      Math.round((ratio >= 1 ? max / ratio : max) / 16) * 16,
    ),
  };
}
export const PRESETS = {
  animate: {
    draft: { steps: 6, cfg: 1, frames: 49 },
    standard: { steps: 20, cfg: 1, frames: 81 },
    high: { steps: 20, cfg: 1, frames: 81 },
  },
  remix: {
    draft: { steps: 20, cfg: 3.5, frames: 49 },
    standard: { steps: 20, cfg: 3.5, frames: 81 },
    high: { steps: 20, cfg: 3.5, frames: 81 },
  },
};
