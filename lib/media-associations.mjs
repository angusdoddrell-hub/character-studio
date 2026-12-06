export function mediaAssociations({ characters, references, generations, jobs, assigned, captions }) {
  const result = new Map();
  const ownedCharacters = new Set(characters.map((c) => c.id));
  const add = (asset, character) => {
    if (!asset || !ownedCharacters.has(character)) return;
    if (!result.has(asset)) result.set(asset, new Set());
    result.get(asset).add(character);
  };
  for (const c of characters) add(c.asset_id, c.id);
  for (const r of references) add(r.asset_id, r.character_id);
  for (const g of generations) add(g.asset_id, g.character_id);
  for (const j of jobs) if (j.result?.frame_id) add(j.result.frame_id, j.payload?.character_id);
  for (const m of assigned) add(m.asset_id, m.character_id);
  // Follow caption exports even if their jobs arrive in reverse chronological order.
  for (let pass = 0; pass < captions.length; pass++) {
    let changed = false;
    for (const j of captions) for (const character of result.get(j.payload?.asset_id) || []) {
      if (!result.get(j.id)?.has(character)) { add(j.id, character); changed = true; }
    }
    if (!changed) break;
  }
  return result;
}
