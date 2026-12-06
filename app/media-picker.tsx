"use client";
import { useEffect, useState } from "react";

export type LibraryMedia = { id: string; name: string; url: string; characterIds: string[]; assignedCharacterId: string };
type Character = { id: string; name: string };
type Usage = { characters: string[]; references: string[]; scenes: string[]; assigned: string[]; generations: number; activeJobs: number };
const pageSize = 36;
export async function assignMedia(assetId: string, characterId: string) {
  const response = await fetch("/api/media-library", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ assetId, characterId: characterId || null }) });
  const data = await response.json(); if (!response.ok) throw Error(data.error || "Could not organize media.");
  window.dispatchEvent(new Event("studio-media-changed"));
}
export default function MediaPicker({ kind, onSelect, label, disabled = false, defaultOpen = false, initialCharacterId = "all" }: { kind: "image" | "video"; onSelect?: (item: LibraryMedia) => void; label?: string; disabled?: boolean; defaultOpen?: boolean; initialCharacterId?: string }) {
  const [items, setItems] = useState<LibraryMedia[]>([]), [characters, setCharacters] = useState<Character[]>([]);
  const [open, setOpen] = useState(defaultOpen), [loading, setLoading] = useState(false), [loaded, setLoaded] = useState(false);
  const [error, setError] = useState(""), [message, setMessage] = useState(""), [filter, setFilter] = useState(initialCharacterId), [search, setSearch] = useState(""), [sort, setSort] = useState("newest");
  const [trash, setTrash] = useState(false), [total, setTotal] = useState(0), [selected, setSelected] = useState<LibraryMedia | null>(null), [usage, setUsage] = useState<Usage | null>(null), [name, setName] = useState(""), [saving, setSaving] = useState(false), [revision, setRevision] = useState(0);
  useEffect(() => { const refresh = () => setRevision((v) => v + 1); window.addEventListener("studio-media-changed", refresh); return () => window.removeEventListener("studio-media-changed", refresh); }, []);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController(); setLoading(true); setLoaded(false);
    const params = new URLSearchParams({ kind, limit: String(pageSize), offset: "0", search, character: filter, sort, trash: trash ? "1" : "0" });
    const timer = window.setTimeout(() => void fetch(`/api/media-library?${params}`, { cache: "no-store", signal: controller.signal }).then(async (res) => { const data = await res.json(); if (!res.ok) throw Error(data.error || "Could not load media."); setItems(data.assets); setCharacters(data.characters); setTotal(data.total); setError(""); setLoaded(true); }).catch((e) => { if (e.name !== "AbortError") { setError(e.message); setLoaded(true); } }).finally(() => { if (!controller.signal.aborted) setLoading(false); }), 150);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [open, kind, filter, search, sort, trash, revision]);
  async function more() {
    setLoading(true); setError("");
    try { const params = new URLSearchParams({ kind, limit: String(pageSize), offset: String(items.length), search, character: filter, sort, trash: trash ? "1" : "0" }); const res = await fetch(`/api/media-library?${params}`, { cache: "no-store" }); const data = await res.json(); if (!res.ok) throw Error(data.error || "Could not load media."); setItems((current) => [...current, ...data.assets]); setTotal(data.total); }
    catch (e) { setError((e as Error).message); } finally { setLoading(false); }
  }
  async function details(item: LibraryMedia) {
    setSelected(item); setName(item.name); setUsage(null); setError("");
    try { const response = await fetch(`/api/media-library?kind=${kind}&usage=${encodeURIComponent(item.id)}`); const data = await response.json(); if (!response.ok) throw Error(data.error || "Could not load media details."); setUsage(data.usage); } catch (e) { setError((e as Error).message); }
  }
  async function mutate(body: object, success: string, close = false) {
    setSaving(true); setError(""); setMessage("");
    try { const res = await fetch("/api/media-library", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }); const data = await res.json(); if (!res.ok) throw Error(data.error || "Could not save."); if (close) setSelected(null); else if (selected && "name" in body) setSelected({ ...selected, name: String(body.name) }); setMessage(success); window.dispatchEvent(new Event("studio-media-changed")); window.dispatchEvent(new Event("studio-references-changed")); }
    catch (e) { setError((e as Error).message); } finally { setSaving(false); }
  }
  return <details className="media-picker" open={open} onToggle={(event) => setOpen(event.currentTarget.open)}><summary>{label || `Choose a saved ${kind}`}</summary>
    <div className="media-toolbar"><label>Search<input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={`Search ${kind}s`} /></label><label>Character<select value={filter} onChange={(e) => setFilter(e.target.value)}><option value="all">All characters</option><option value="unassigned">Unassigned</option>{characters.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label><label>Sort<select value={sort} onChange={(e) => setSort(e.target.value)}><option value="newest">Newest</option><option value="oldest">Oldest</option><option value="name">Name</option></select></label><label className="media-trash-toggle"><input type="checkbox" checked={trash} onChange={(e) => { setTrash(e.target.checked); setSelected(null); }} /> Trash</label></div>
    {trash && <p>Trash is recoverable. Files remain on this server and continue to use storage.</p>}{error && <p role="alert">{error}</p>}{message && <p role="status">{message}</p>}{!loaded && loading && <p role="status">Loading saved {kind}s…</p>}{loaded && !error && !items.length && <p>No {kind}s found.</p>}
    <div className="media-grid">{items.map((item) => <div key={item.id} className="media-tile"><button className="media-choice" type="button" disabled={disabled} onClick={() => void details(item)}>{kind === "image" ? <img src={item.url} alt="" loading="lazy" /> : <video src={item.url} muted playsInline preload="metadata" />}<span>{item.name}</span></button></div>)}</div>
    {items.length < total && <button type="button" className="secondary" disabled={loading} onClick={() => void more()}>{loading ? "Loading…" : `Show more (${items.length} of ${total})`}</button>}
    {selected && <div className="media-detail" role="region" aria-label={`${selected.name} details`}><div className="media-detail-preview">{kind === "image" ? <img src={selected.url} alt={selected.name} /> : <video src={selected.url} controls playsInline />}</div><div className="media-detail-fields"><div className="media-detail-title"><strong>Media details</strong><button type="button" className="secondary" onClick={() => setSelected(null)}>Close</button></div><label>Name<input value={name} maxLength={200} onChange={(e) => setName(e.target.value)} /></label><button type="button" className="secondary" disabled={saving || !name.trim() || name === selected.name} onClick={() => void mutate({ action: "rename", assetId: selected.id, name }, "Name saved.")}>Save name</button>
      {!trash && <label>Organize under<select value={selected.assignedCharacterId} disabled={saving} onChange={(e) => { const id = e.target.value; setSaving(true); void assignMedia(selected.id, id).then(() => { setSelected({ ...selected, assignedCharacterId: id }); setMessage("Assignment saved."); }).catch((err) => setError(err.message)).finally(() => setSaving(false)); }}><option value="">No manual assignment</option>{characters.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}
      {usage ? <p>Used by: {[...usage.characters.map((n) => `${n} (primary)`), ...usage.references.map((n) => `${n} (reference)`), ...usage.scenes.map((n) => `${n} (scene)`), ...usage.assigned.map((n) => `${n} (assigned)`), ...(usage.generations ? [`${usage.generations} generation(s)`] : []), ...(usage.activeJobs ? [`${usage.activeJobs} active job(s)`] : [])].join(", ") || "No saved associations"}.</p> : <p>Loading usage…</p>}
      <div className="media-detail-actions">{!trash && onSelect && <button type="button" disabled={disabled || saving} onClick={() => { onSelect(selected); setSelected(null); }}>Use {kind}</button>}<a href={selected.url} download target="_blank" rel="noreferrer">Open / download</a>{trash ? <button type="button" className="secondary" disabled={saving} onClick={() => void mutate({ action: "restore", assetId: selected.id }, "Restored to your library.", true)}>Restore</button> : <button type="button" className="media-delete" disabled={saving || !usage || Boolean(usage.activeJobs) || Boolean(usage.characters.length)} title={usage?.characters.length ? "Replace the character's primary image first" : usage?.activeJobs ? "Wait for active jobs to finish" : "Move to trash"} onClick={() => { if (window.confirm(`Move “${selected.name}” to trash? Its saved associations can be restored.`)) void mutate({ action: "trash", assetId: selected.id }, "Moved to trash.", true); }}>Move to trash</button>}</div>
      {usage && (usage.characters.length > 0 || usage.activeJobs > 0) && <p>{usage.characters.length ? "Replace the primary character image before trashing this file. " : ""}{usage.activeJobs ? "Wait for active jobs to finish." : ""}</p>}
    </div></div>}
  </details>;
}
