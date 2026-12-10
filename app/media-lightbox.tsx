"use client";
import { useEffect } from "react";

export type LibraryItem = { asset_id: string; kind: "image" | "video"; character_id: string; character_name: string; caption: string; created_at: string; posted: boolean; url: string };

// Full-size viewer for a library item. Closes on Escape or a click outside the media.
export default function MediaLightbox({ item, onClose, children }: { item: LibraryItem; onClose: () => void; children?: React.ReactNode }) {
  useEffect(() => {
    const close = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [onClose]);
  return <div className="modal-backdrop" onClick={onClose}>
    <section className="modal lightbox" role="dialog" aria-modal="true" aria-label={item.caption} onClick={(event) => event.stopPropagation()}>
      <button className="modal-close" aria-label="Close" onClick={onClose}>×</button>
      {item.kind === "video" ? <video src={item.url} controls autoPlay loop playsInline /> : <img src={item.url} alt={item.caption} />}
      <p className="lightbox-caption"><strong>{item.character_name}</strong> · {item.caption}</p>
      {children}
    </section>
  </div>;
}

export async function setPosted(item: Pick<LibraryItem, "asset_id" | "character_id">, posted: boolean) {
  const response = await fetch("/api/posts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ character_id: item.character_id, asset_id: item.asset_id, posted }) });
  const data = await response.json();
  if (!response.ok) throw Error(data.error || "Could not update the post.");
  window.dispatchEvent(new Event("studio-posts-changed"));
}
