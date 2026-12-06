"use client";
import { useEffect, useState } from "react";
import MediaPicker from "./media-picker";

type Reference = { id: string; character_id: string; asset_id: string };
type ReferenceLabel = { asset_id: string; character_id: string; view: string; preferred: number };
async function request(url: string, options?: RequestInit) {
  const response = await fetch(url, options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Request failed");
  return data;
}
export default function CharacterReferences({ characterId, name, originalId, originalUrl, slideshow = false }: {
  characterId: string; name?: string; originalId?: string; originalUrl?: string; slideshow?: boolean;
}) {
  const [items, setItems] = useState<Reference[]>([]);
  const [labels, setLabels] = useState<ReferenceLabel[]>([]);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [slide, setSlide] = useState(0);
  const [paused, setPaused] = useState(() => typeof window !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches);
  async function refresh() {
    const data = await request("/api/character-references");
    const selected = data.references.filter((item: Reference) => item.character_id === characterId);
    setItems(selected);
    setLabels((data.labels || []).filter((item: ReferenceLabel) => item.character_id === characterId));
    const ids = selected.map((item: Reference) => item.asset_id);
    const signed = ids.length ? await request("/api/media/sign", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids }) }) : [];
    setUrls(Object.fromEntries(signed.map((item: { id: string; url: string }) => [item.id, item.url])));
  }
  useEffect(() => { void refresh().catch((error) => setMessage(error.message)); }, [characterId]);
  useEffect(() => {
    const update = () => { void refresh().catch(() => {}); };
    window.addEventListener("studio-references-changed", update);
    return () => window.removeEventListener("studio-references-changed", update);
  }, [slideshow, characterId]);
  const slides = [
    ...(originalUrl ? [{ id: originalId, url: originalUrl, label: "Original reference" }] : []),
    ...items.filter((item) => item.asset_id !== originalId && urls[item.asset_id])
      .map((item, index) => ({ id: item.asset_id, url: urls[item.asset_id], label: `Reference ${index + 1}` })),
  ];
  const total = slides.length;
  useEffect(() => {
    if (!slideshow || paused || total < 2) return;
    const timer = setInterval(() => setSlide((current) => (current + 1) % total), 4500);
    return () => clearInterval(timer);
  }, [slideshow, paused, total]);
  if (slideshow) {
    const index = total ? slide % total : 0;
    const current = slides[index];
    return <div className="reference-photo reference-slideshow" aria-label="Character reference slideshow">
      {current && <img src={current.url} alt={`${name} ${current.label.toLowerCase()}`} />}
      {current && <span>{current.label}{total > 1 ? ` · ${index + 1} / ${total}` : ""}</span>}
      {total > 1 && <div className="slideshow-controls">
        <button type="button" aria-label="Previous reference" onClick={() => { setPaused(true); setSlide((index + total - 1) % total); }}>‹</button>
        <button type="button" aria-label={paused ? "Play slideshow" : "Pause slideshow"} onClick={() => setPaused(!paused)}>{paused ? "▶" : "Ⅱ"}</button>
        <button type="button" aria-label="Next reference" onClick={() => { setPaused(true); setSlide((index + 1) % total); }}>›</button>
      </div>}
    </div>;
  }
  async function upload(file: File) {
    setBusy(true); setMessage("");
    try {
      const start = await request("/api/uploads", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: file.name, size: file.size, kind: "image" }) });
      const chunkSize = 8 * 1024 * 1024;
      for (let offset = 0; offset < file.size; offset += chunkSize)
        await request(`/api/uploads/${start.id}?offset=${offset}`, { method: "PUT", body: file.slice(offset, offset + chunkSize) });
      const asset = await request(`/api/uploads/${start.id}`, { method: "POST" });
      await request("/api/character-references", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "add", characterId, assetId: asset.id }) });
      await refresh(); window.dispatchEvent(new Event("studio-references-changed")); setMessage("Reference added.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not upload reference."); }
    finally { setBusy(false); }
  }
  async function remove(assetId: string) {
    setBusy(true); setMessage("");
    try {
      await request("/api/character-references", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "remove", characterId, assetId }) });
      await refresh(); window.dispatchEvent(new Event("studio-references-changed")); setMessage("Reference removed.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not remove reference."); }
    finally { setBusy(false); }
  }
  async function addExisting(assetId: string) {
    setBusy(true); setMessage("");
    try {
      await request("/api/character-references", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "add", characterId, assetId }) });
      await refresh(); window.dispatchEvent(new Event("studio-references-changed")); setMessage("Reference added.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not add reference."); }
    finally { setBusy(false); }
  }
  async function labelReference(assetId: string, view: string, preferred: boolean) {
    setBusy(true); setMessage("");
    try {
      await request("/api/character-references", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "label", characterId, assetId, view, preferred }) });
      await refresh(); window.dispatchEvent(new Event("studio-references-changed")); setMessage("Reference view saved.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not save view."); }
    finally { setBusy(false); }
  }
  async function setPrimary(assetId: string) {
    setBusy(true); setMessage("");
    try { await request("/api/character-references", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "set_primary", characterId, assetId }) }); window.dispatchEvent(new Event("studio-references-changed")); window.dispatchEvent(new Event("studio-media-changed")); setMessage("Primary image changed. The previous image remains a reference."); }
    catch (error) { setMessage(error instanceof Error ? error.message : "Could not change primary image."); } finally { setBusy(false); }
  }
  return <details className="advanced-options">
    <summary>Character reference images ({items.length + 1})</summary>
    <p>Label each image by view. Mark one preferred image per view; missing views can fall back to your original.</p>
    <div className="reference-checklist" aria-label="Reference view checklist">{["portrait", "front", "side", "back"].map((view) => <span key={view}>{labels.some((item) => item.view === view) ? "✓" : "○"} {view}{!labels.some((item) => item.view === view) && <a href={`/?library=images&character=${encodeURIComponent(characterId)}&view=${view}`}> · Create</a>}</span>)}</div>
    <label>Add reference<input type="file" accept="image/png,image/jpeg,image/webp" disabled={busy} onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void upload(file); }} /></label>
    <MediaPicker kind="image" label="Choose a saved reference image" disabled={busy} onSelect={(item) => void addExisting(item.id)} />
    {message && <p role="status">{message}</p>}
    <div style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
      {[...(originalId ? [{ id: "original", asset_id: originalId, character_id: characterId }] : []), ...items.filter((item) => item.asset_id !== originalId)].map((item) => {
        const label = labels.find((entry) => entry.asset_id === item.asset_id);
        const view = label?.view || "unlabeled";
        const url = item.asset_id === originalId ? originalUrl : urls[item.asset_id];
        return <div key={item.id} style={{ width: 150 }}>
          {url && <img src={url} alt={item.asset_id === originalId ? "Original character reference" : "Character reference"} style={{ width: 150, height: 150, objectFit: "cover", borderRadius: 8, display: "block" }} />}
          <label>View<select value={view} disabled={busy} onChange={(event) => void labelReference(item.asset_id, event.target.value, false)}><option value="unlabeled">Unlabeled</option><option value="portrait">Portrait</option><option value="front">Front</option><option value="side">Side</option><option value="back">Back</option><option value="three_quarter">Three-quarter</option></select></label>
          <label><input type="checkbox" checked={Boolean(label?.preferred)} disabled={busy || view === "unlabeled"} onChange={(event) => void labelReference(item.asset_id, view, event.target.checked)} /> Preferred</label>
          {item.asset_id !== originalId && <button className="secondary" type="button" disabled={busy} onClick={() => void remove(item.asset_id)}>Remove</button>}
          {item.asset_id !== originalId && <button className="secondary" type="button" disabled={busy} onClick={() => void setPrimary(item.asset_id)}>Make primary</button>}
        </div>;
      })}
    </div>
  </details>;
}
