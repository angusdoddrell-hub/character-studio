// The graph aligns to 32 pixels in both directions. Both sizes are exactly 9:16.
// Quality steps for the slider, lowest first. All are 9:16 within 1% and multiples of 32.
// "standard" is the draft step; every step above it also gets a 2 MP first frame.
export const h3Resolutions = {
  standard: { width: 288, height: 512 },
  low: { width: 384, height: 672 },
  medium: { width: 448, height: 800 },
  good: { width: 512, height: 896 },
  high: { width: 576, height: 1024 },
  max: { width: 704, height: 1248 },
};
export const h3ResolutionKeys = Object.keys(h3Resolutions);

export function h3Resolution(shot, phase) {
  return h3Resolutions[phase === "still" ? shot.still_resolution ?? shot.quality : shot.quality]
    ?? h3Resolutions.high;
}
