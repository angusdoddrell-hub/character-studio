"use client";
import { useCallback, useEffect, useState } from "react";
import MediaLightbox, { setPosted, type LibraryItem } from "./media-lightbox";
import "./library.css";

// Instagram-style grid of the items posted for one character.
export default function CharacterPosts({ characterId, onOpenVideo }: { characterId: string; onOpenVideo?: (assetId: string) => boolean }) {
  const [posts, setPosts] = useState<LibraryItem[] | null>(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<LibraryItem | null>(null);
  const load = useCallback(async () => {
    try {
      const response = await fetch(`/api/posts?character_id=${characterId}`, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw Error(data.error || "Could not load posts.");
      setPosts(data.posts); setError("");
    } catch (e) { setError((e as Error).message); }
  }, [characterId]);
  useEffect(() => {
    void load();
    window.addEventListener("studio-posts-changed", load);
    window.addEventListener("studio-media-changed", load);
    return () => { window.removeEventListener("studio-posts-changed", load); window.removeEventListener("studio-media-changed", load); };
  }, [load]);

  function select(item: LibraryItem) {
    // Videos with full generation details open in the existing details dialog.
    if (item.kind === "video" && onOpenVideo?.(item.asset_id)) return;
    setOpen(item);
  }
  return <section className="post-grid-section">
    <div className="gallery-heading"><h3>▦ Posts <span>{posts?.length ?? 0}</span></h3></div>
    {error && <p role="alert">{error}</p>}
    {posts && !posts.length && <div className="gallery-empty"><span>▦</span><h3>Nothing posted yet</h3><p>Open the Library and press Post on a video or image to add it to this grid.</p></div>}
    {posts && posts.length > 0 && <ul className="post-grid">
      {posts.map((item) => <li key={item.asset_id}>
        <button type="button" onClick={() => select(item)} aria-label={`Open ${item.caption}`}>
          {item.kind === "video" ? <video src={item.url} muted playsInline preload="metadata" /> : <img src={item.url} alt="" loading="lazy" />}
          {item.kind === "video" && <span className="video-mark">▷</span>}
        </button>
      </li>)}
    </ul>}
    {open && <MediaLightbox item={open} onClose={() => setOpen(null)}>
      <div className="profile-actions"><button type="button" className="secondary" onClick={() => void setPosted(open, false).then(() => setOpen(null)).catch((e) => setError(e.message))}>Remove from grid</button></div>
    </MediaLightbox>}
  </section>;
}
