// Plans a look test: for every scene, one comparison (clean baseline plus the LoRA at the first
// weight) followed by one plain first frame per remaining weight. The seed, scene image choice and
// every other LoRA are identical across the batch, so the varied LoRA's weight is the only difference.
export function parseWeights(text) {
  const weights = [...new Set(String(text).split(/[\s,;]+/).filter(Boolean).map(Number))];
  if (!weights.length || weights.length > 8 || weights.some((w) => !Number.isFinite(w) || w === 0 || w < -2 || w > 2))
    throw Error("Enter 1 to 8 weights between -2 and 2 (not 0), for example 0.4, 0.6, 0.8, 1.0.");
  return weights;
}

export function planLookTest({ sceneIds, weights, assetId, others = [], seed }) {
  if (!Array.isArray(sceneIds) || !sceneIds.length || sceneIds.length > 6) throw Error("Choose 1 to 6 scenes.");
  if (!Number.isInteger(seed)) throw Error("A fixed seed is required.");
  const steps = [];
  for (const scene of sceneIds)
    weights.forEach((weight, index) => steps.push({
      scene,
      compare: index === 0,
      weight,
      seed,
      loras: [...others.filter((lora) => lora.asset_id !== assetId), { stage: "still", asset_id: assetId, weight }],
    }));
  return steps;
}

// Each comparison renders two frames (clean and with the LoRA); every other step renders one.
export const lookTestRenders = (steps) => steps.reduce((total, step) => total + (step.compare ? 2 : 1), 0);
