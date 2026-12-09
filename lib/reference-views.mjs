export function chooseReferenceViews(ids, labels, mode = "all", manual) {
  if (manual?.length) {
    const allowed = new Set(ids);
    if (manual.some((id) => !allowed.has(id))) throw Error("A selected character reference is unavailable.");
    return { ids: [...new Set(manual)], missing: [] };
  }
  if (mode === "all") return { ids, missing: [] };
  if (mode === "identity_pair") {
    const pick = (view) => {
      const candidates = labels.filter((label) => label.view === view && ids.includes(label.asset_id));
      return (candidates.find((label) => label.preferred) || candidates[0])?.asset_id;
    };
    const first = pick("front") || pick("portrait") || ids[0];
    const second = [pick("three_quarter"), pick("portrait"), ...ids].find((id) => id && id !== first);
    return { ids: [...new Set([first, second].filter(Boolean))], missing: [] };
  }
  const required = mode === "front_back" ? ["front", "back"] : ["front", "back", "portrait", "side"];
  const choices = [], missing = [];
  for (const view of required) {
    const candidates = labels.filter((label) => label.view === view && ids.includes(label.asset_id));
    const selected = candidates.find((label) => label.preferred) || candidates[0];
    if (selected) choices.push(selected.asset_id); else missing.push(view);
  }
  if (missing.length && ids[0]) choices.push(ids[0]);
  return { ids: [...new Set(choices)], missing };
}
