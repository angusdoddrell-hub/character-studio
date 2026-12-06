export function chooseReferenceViews(ids, labels, mode = "all", manual) {
  if (manual?.length) {
    const allowed = new Set(ids);
    if (manual.some((id) => !allowed.has(id))) throw Error("A selected character reference is unavailable.");
    return { ids: [...new Set(manual)], missing: [] };
  }
  if (mode === "all") return { ids, missing: [] };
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
