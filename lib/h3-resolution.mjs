// The graph aligns to 32 pixels in both directions. Both sizes are exactly 9:16.
export const h3Resolutions = {
  standard: { width: 288, height: 512 },
  high: { width: 576, height: 1024 },
};

export function h3Resolution(shot, phase) {
  return h3Resolutions[phase === "still" ? shot.still_resolution ?? shot.quality : shot.quality]
    ?? h3Resolutions.high;
}
