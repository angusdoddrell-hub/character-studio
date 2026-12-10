import { randomUUID } from "node:crypto";
// Completed generations for the Library tab: every finished video and every first-frame
// image job, newest first, with whether each is posted to its character's grid.
export function libraryItems(db, userId) {
  const rows = db.prepare(`
    SELECT x.asset_id, x.kind, x.character_id, x.caption, x.created_at, c.name AS character_name,
      EXISTS(SELECT 1 FROM character_posts p WHERE p.user_id=? AND p.character_id=x.character_id AND p.asset_id=x.asset_id) AS posted
    FROM (
      SELECT g.asset_id AS asset_id, 'video' AS kind, g.character_id AS character_id, g.caption AS caption, g.created_at AS created_at
        FROM generations g WHERE g.user_id=?
      UNION ALL
      SELECT json_extract(j.result,'$.frame_id'), 'image', json_extract(j.payload,'$.character_id'),
             COALESCE(NULLIF(TRIM(json_extract(j.payload,'$.brief')),''), 'Opening frame'), j.created_at
        FROM jobs j WHERE j.user_id=? AND j.kind='h3' AND j.status='complete'
          AND json_extract(j.payload,'$.still_only')=1 AND json_extract(j.result,'$.frame_id') IS NOT NULL
    ) x
    JOIN assets a ON a.id=x.asset_id AND a.user_id=? AND a.kind=x.kind
    JOIN characters c ON c.id=x.character_id AND c.user_id=?
    WHERE NOT EXISTS(SELECT 1 FROM media_trash t WHERE t.asset_id=x.asset_id AND t.user_id=?)
    GROUP BY x.asset_id
    ORDER BY x.created_at DESC`).all(userId, userId, userId, userId, userId, userId);
  return rows.map((row) => ({ ...row, posted: Boolean(row.posted) }));
}

export function filterLibrary(items, { character = "all", type = "all", posted = "all", sort = "newest" } = {}) {
  let result = items.filter((item) => (character === "all" || item.character_id === character)
    && (type === "all" || item.kind === type)
    && (posted === "all" || (posted === "posted" ? item.posted : !item.posted)));
  if (sort === "oldest") result = [...result].reverse();
  return result;
}

export function postedItems(db, userId, characterId) {
  const all = libraryItems(db, userId).filter((item) => item.character_id === characterId && item.posted);
  const order = new Map(db.prepare("SELECT asset_id, created_at FROM character_posts WHERE user_id=? AND character_id=?").all(userId, characterId).map((row) => [row.asset_id, row.created_at]));
  return all.sort((a, b) => String(order.get(b.asset_id)).localeCompare(String(order.get(a.asset_id))));
}

export function setPosted(db, userId, characterId, assetId, posted) {
  const item = libraryItems(db, userId).find((entry) => entry.character_id === characterId && entry.asset_id === assetId);
  if (!item) throw Error("That generation is not available to post.");
  if (posted) db.prepare("INSERT OR IGNORE INTO character_posts(id,user_id,character_id,asset_id) VALUES(?,?,?,?)").run(randomUUID(), userId, characterId, assetId);
  else db.prepare("DELETE FROM character_posts WHERE user_id=? AND character_id=? AND asset_id=?").run(userId, characterId, assetId);
}
