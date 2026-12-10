"use client";
import { useCallback, useEffect, useState } from "react";
import MediaLightbox, { setPosted, type LibraryItem } from "./media-lightbox";
import "./library.css";

type Character = { id: string; name: string };
const pageSize = 48;

// Every completed generation, filterable by character. The Post button puts an item on its character's grid.
export default function Library() {
  const [items, setItems] = useState<LibraryItem[]>([]);
  const [characters, setCharacters] = useState<Character[]>([]);
  const [character, setCharacter] = useState("all");
  const [type, setType] = useState("all");
  const [posted, setPostedFilter] = useState("all");
  const [sort, setSort] = useState("newest");
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [open, setOpen] = useState<LibraryItem | null>(null);
  const query = useCallback((offset: number) => new URLSearchParams({ character, type, posted, sort, limit: String(pageSize), offset: String(offset) }), [character, type, posted, sort]);

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const response = await fetch(`/api/library?${query(0)}`, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw Error(data.error || "Could not load the library.");
      setItems(data.items); setTotal(data.total); setCharacters(data.characters);
    } catch (e) { setError((e as Error).message); } finally { setLoading(false); }
  }, [query]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const refresh = () => void load();
    window.addEventListener("studio-posts-changed", refresh);
    window.addEventListener("studio-media-changed", refresh);
    return () => { window.removeEventListener("studio-posts-changed", refresh); window.removeEventListener("studio-media-changed", refresh); };
  }, [load]);

  async function more() {
    setLoading(true);
    try {
      const response = await fetch(`/api/library?${query(items.length)}`, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw Error(data.error || "Could not load more.");
      setItems((current) => [...current, ...data.items]);
    } catch (e) { setError((e as Error).message); } finally { setLoading(false); }
  }
  async function toggle(item: LibraryItem) {
    setBusy(item.asset_id); setError("");
    try {
      await setPosted(item, !item.posted);
      setItems((current) => current.map((entry) => entry.asset_id === item.asset_id ? { ...entry, posted: !item.posted } : entry));
      setOpen((current) => current && current.asset_id === item.asset_id ? { ...current, posted: !item.posted } : current);
    } catch (e) { setError((e as Error).message); } finally { setBusy(""); }
  }

  return <section className="library">
    <div className="library-filters">
      <label>Character<select value={character} onChange={(event) => setCharacter(event.target.value)}><option value="all">All characters</option>{characters.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
      <label>Type<select value={type} onChange={(event) => setType(event.target.value)}><option value="all">Images and videos</option><option value="image">Images</option><option value="video">Videos</option></select></label>
      <label>Posted<select value={posted} onChange={(event) => setPostedFilter(event.target.value)}><option value="all">Everything</option><option value="posted">Posted</option><option value="unposted">Not posted yet</option></select></label>
      <label>Sort<select value={sort} onChange={(event) => setSort(event.target.value)}><option value="newest">Newest first</option><option value="oldest">Oldest first</option></select></label>
      <span className="library-count">{total} {total === 1 ? "generation" : "generations"}</span>
    </div>
    {error && <p role="alert">{error}</p>}
    {!loading && !items.length && !error && <p className="lora-empty">Nothing here yet. Finished videos and first frames appear in this library.</p>}
    <ul className="library-grid">
      {items.map((item) => <li key={item.asset_id} className="library-tile">
        <button type="button" className="library-open" onClick={() => setOpen(item)} aria-label={`Open ${item.caption}`}>
          {item.kind === "video" ? <video src={item.url} muted playsInline preload="metadata" /> : <img src={item.url} alt="" loading="lazy" />}
          {item.kind === "video" && <span className="video-mark">▷</span>}
        </button>
        <button type="button" className={item.posted ? "post-button posted" : "post-button"} disabled={busy === item.asset_id} aria-pressed={item.posted}
          title={item.posted ? `Remove from ${item.character_name}'s grid` : `Post to ${item.character_name}'s grid`} onClick={() => void toggle(item)}>
          {item.posted ? "✓ Posted" : "Post"}
        </button>
        <span className="library-meta"><strong>{item.character_name}</strong><small>{item.caption}</small></span>
      </li>)}
    </ul>
    {items.length < total && <button type="button" className="secondary" disabled={loading} onClick={() => void more()}>{loading ? "Loading…" : "Show more"}</button>}
    {open && <MediaLightbox item={open} onClose={() => setOpen(null)}>
      <div className="profile-actions"><button type="button" disabled={busy === open.asset_id} onClick={() => void toggle(open)}>{open.posted ? "Remove from grid" : `Post to ${open.character_name}'s grid`}</button></div>
    </MediaLightbox>}
  </section>;
}
