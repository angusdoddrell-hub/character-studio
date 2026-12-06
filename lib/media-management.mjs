// Trash is a reversible visibility state; relationships and files stay intact.
export function mediaUsage(db, owner, assetId) {
  const characters = db.prepare(`SELECT name FROM characters WHERE user_id=? AND asset_id=?`).all(owner, assetId).map((r) => r.name);
  const references = db.prepare(`SELECT c.name FROM character_references r JOIN characters c ON c.id=r.character_id AND c.user_id=r.user_id WHERE r.user_id=? AND r.asset_id=?`).all(owner, assetId).map((r) => r.name);
  const scenes = db.prepare(`SELECT c.name FROM scene_images i JOIN scene_categories c ON c.id=i.category_id AND c.user_id=i.user_id WHERE i.user_id=? AND i.asset_id=?`).all(owner, assetId).map((r) => r.name);
  const assigned = db.prepare(`SELECT c.name FROM media_characters m JOIN characters c ON c.id=m.character_id AND c.user_id=m.user_id WHERE m.user_id=? AND m.asset_id=?`).all(owner, assetId).map((r) => r.name);
  const generations = db.prepare(`SELECT COUNT(*) AS count FROM generations WHERE user_id=? AND asset_id=?`).get(owner, assetId).count;
  const jobs = db.prepare(`SELECT COUNT(*) AS count FROM jobs j WHERE j.user_id=? AND j.status IN ('queued','running') AND (EXISTS (SELECT 1 FROM json_tree(j.payload) WHERE value=?) OR EXISTS (SELECT 1 FROM json_tree(COALESCE(j.result,'{}')) WHERE value=?))`).get(owner, assetId, assetId).count;
  return { characters, references, scenes, assigned, generations, activeJobs: jobs };
}

export function setMediaTrash(db, owner, assetId, trash) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const asset = db.prepare(`SELECT id FROM assets WHERE id=? AND user_id=? AND kind IN ('image','video')`).get(assetId, owner);
    if (!asset) throw Error('Media unavailable.');
    if (trash) {
      const usage = mediaUsage(db, owner, assetId);
      if (usage.characters.length) throw Error('This is a character’s primary image. Choose a different primary image before deleting it.');
      if (usage.activeJobs) throw Error('This media is used by a queued or running job. Wait for it to finish.');
      db.prepare(`INSERT OR IGNORE INTO media_trash(asset_id,user_id) VALUES(?,?)`).run(assetId, owner);
    } else db.prepare(`DELETE FROM media_trash WHERE asset_id=? AND user_id=?`).run(assetId, owner);
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}
