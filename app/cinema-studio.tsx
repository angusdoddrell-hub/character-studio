"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { h3Resolutions } from "@/lib/h3-resolution.mjs";
import styles from "./cinema-studio.module.css";

type Character = { id: string; name: string; image?: string };
type Scene = { id: string; name: string; prompt?: string; location_id?: string };
type Place = { id: string; name: string; prompt?: string };
type Shot = { key: string; sceneId: string; locationId: string; location: string; clothing: string; makeup: string; direction: string; sound: string; seconds: number; frameId?: string; stale?: boolean; approved?: boolean; reason?: string };
type Job = { id: string; status: string; stage?: string; error?: string | null; cancel_requested?: boolean; payload: { cinema?: { frames_only?: boolean; shots: unknown[] } }; result?: { long_scene?: { segments: { opening_frame_id: string; frame_done?: boolean; done?: boolean }[] }; swap_notice?: string } };
type Draft = { characterId: string; shots: Shot[]; quality: keyof typeof h3Resolutions; pending: Record<string, string[]>; applied: string[]; studioLoras: boolean; filmLocation: string; idea: string; target: string; title: string; synopsis: string };
type Planned = { sceneId: string; locationId?: string; location: string; clothing: string; makeup?: string; direction: string; sound: string; seconds: number; reason?: string };

const maxShots = 12;
const qualityNames: Record<string, string> = { standard: "Draft", low: "Low", medium: "Medium", good: "Good", high: "High", max: "Max" };
let counter = 0;
const newShot = (patch: Partial<Shot> = {}): Shot => ({ key: `s${Date.now().toString(36)}${counter++}`, sceneId: "", locationId: "", location: "", clothing: "", makeup: "", direction: "", sound: "", seconds: 10, ...patch });

async function request(url: string, body?: object, method = body ? "POST" : "GET") {
  const response = await fetch(url, { method, headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined, cache: "no-store" });
  const data = await response.json();
  if (!response.ok) throw Error(data.error || "Request failed.");
  return data;
}

// The storyboard: plan shots, review their opening frames, then render the film.
export default function CinemaStudio({ userId, characters, initialCharacterId }: { userId: string; characters: Character[]; initialCharacterId: string }) {
  const draftKey = `character-studio:cinema-v2:${userId}`;
  const [characterId, setCharacterId] = useState(initialCharacterId || characters[0]?.id || "");
  const [shots, setShots] = useState<Shot[]>([newShot(), newShot()]);
  const [selected, setSelected] = useState(0);
  const [quality, setQuality] = useState<keyof typeof h3Resolutions>("good");
  const [studioLoras, setStudioLoras] = useState(true);
  const [videoFinish, setVideoFinish] = useState(false);
  const [pending, setPending] = useState<Record<string, string[]>>({});
  const [applied, setApplied] = useState<string[]>([]);
  const [scenes, setScenes] = useState<Scene[]>([]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [idea, setIdea] = useState("");
  const [target, setTarget] = useState("");
  const [title, setTitle] = useState("");
  const [synopsis, setSynopsis] = useState("");
  const [note, setNote] = useState("");
  const [shotNote, setShotNote] = useState("");
  const [planning, setPlanning] = useState("");
  const asked = useRef(new Set<string>());
  const [scale, setScale] = useState(24);
  const [sceneImages, setSceneImages] = useState<Record<string, string>>({});
  const [places, setPlaces] = useState<Place[]>([]);
  const [placeImages, setPlaceImages] = useState<Record<string, string>>({});
  const [filmLocation, setFilmLocation] = useState("");
  const [drag, setDrag] = useState<{ key: string; dx: number; target: number; from: number } | null>(null);
  const blockRefs = useRef(new Map<string, HTMLDivElement>());
  const dragRef = useRef<{ key: string; startX: number; moved: boolean; from: number; target: number } | null>(null);
  const resizeRef = useRef<{ key: string; startX: number; start: number } | null>(null);

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(draftKey) || "null") as Partial<Draft> | null;
      if (saved) {
        if (Array.isArray(saved.shots) && saved.shots.length) setShots(saved.shots);
        if (saved.characterId && characters.some((c) => c.id === saved.characterId)) setCharacterId(saved.characterId);
        if (saved.quality && saved.quality in h3Resolutions) setQuality(saved.quality);
        if (saved.pending) setPending(saved.pending);
        if (saved.applied) setApplied(saved.applied);
        if (typeof saved.studioLoras === "boolean") setStudioLoras(saved.studioLoras);
        if (typeof saved.filmLocation === "string") setFilmLocation(saved.filmLocation);
        if (typeof saved.idea === "string") setIdea(saved.idea);
        if (typeof saved.target === "string") setTarget(saved.target);
        if (typeof saved.title === "string") setTitle(saved.title);
        if (typeof saved.synopsis === "string") setSynopsis(saved.synopsis);
      }
    } catch { /* a fresh storyboard is fine */ }
    setLoaded(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftKey]);
  useEffect(() => {
    if (!loaded) return;
    try { localStorage.setItem(draftKey, JSON.stringify({ characterId, shots, quality, pending, applied: applied.slice(-40), studioLoras, filmLocation, idea, target, title, synopsis } satisfies Draft)); } catch { /* storage may be full */ }
  }, [loaded, draftKey, characterId, shots, quality, pending, applied, studioLoras, filmLocation, idea, target, title, synopsis]);

  useEffect(() => { void request("/api/location-library").then((data) => {
    setPlaces(data.categories);
    const first: Record<string, string> = {};
    for (const image of (data.images || []) as { category_id: string; asset_id: string; trashed?: boolean }[]) if (!image.trashed && !first[image.category_id]) first[image.category_id] = image.asset_id;
    setPlaceImages(first);
  }).catch(() => undefined); }, []);
  useEffect(() => { void request("/api/scene-library").then((data) => {
    setScenes(data.categories);
    const first: Record<string, string> = {};
    for (const image of (data.images || []) as { category_id: string; asset_id: string; trashed?: boolean }[]) if (!image.trashed && !first[image.category_id]) first[image.category_id] = image.asset_id;
    setSceneImages(first);
  }).catch((e) => setError(e.message)); }, []);
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      if (document.hidden) { if (active) timer = setTimeout(refresh, 3000); return; }
      try { const data = await request("/api/jobs?list=1"); if (active) setJobs((data.jobs as Job[]).filter((job) => job.payload?.cinema)); } catch { /* retry on the next tick */ }
      if (active) timer = setTimeout(refresh, 3000);
    }
    void refresh();
    return () => { active = false; clearTimeout(timer); };
  }, []);

  // Frames from finished jobs, including frames made on the way to a film, land on their shots.
  useEffect(() => {
    for (const job of jobs) {
      if (job.status !== "complete" || !job.payload.cinema || applied.includes(job.id) || !pending[job.id]) continue;
      const keys = pending[job.id];
      const segments = job.result?.long_scene?.segments || [];
      setShots((items) => items.map((shot) => {
        const k = keys.indexOf(shot.key);
        const id = segments[k]?.opening_frame_id;
        if (k < 0 || !id || shot.frameId === id) return shot;
        return { ...shot, frameId: id, stale: false, approved: false };
      }));
      setApplied((items) => [...items, job.id]);
    }
  }, [jobs, pending, applied]);

  const filmJob = jobs.find((job) => !job.payload.cinema?.frames_only && job.status === "complete");
  const wanted = useMemo(() => [...shots.map((shot) => shot.frameId), ...shots.map((shot) => shot.sceneId ? sceneImages[shot.sceneId] : undefined), ...Object.values(placeImages), filmJob?.id].filter((id): id is string => Boolean(id)), [shots, sceneImages, placeImages, filmJob?.id]);
  useEffect(() => {
    const missing = wanted.filter((id) => !urls[id] && !asked.current.has(id));
    if (!missing.length) return;
    missing.forEach((id) => asked.current.add(id));
    void request("/api/media/sign", { ids: missing }).then((items: { id?: string; url: string }[]) => setUrls((current) => ({ ...current, ...Object.fromEntries(missing.map((id, i) => [id, (items.find((item) => item.id === id) || items[i])?.url || ""])) }))).catch(() => missing.forEach((id) => asked.current.delete(id)));
  }, [wanted, urls]);

  const character = characters.find((c) => c.id === characterId);
  const active = jobs.find((job) => job.status === "queued" || job.status === "running");
  const total = shots.reduce((sum, shot) => sum + shot.seconds, 0);
  // Which place a shot is set in: its own choice, then the whole film's, then its scene's default. "none" switches the background off.
  const placeOf = (shot: Shot) => shot.locationId === "none" ? "" : shot.locationId || filmLocation || scenes.find((scene) => scene.id === shot.sceneId)?.location_id || "";
  const placeName = (id: string) => places.find((item) => item.id === id)?.name || "";
  const incomplete = shots.findIndex((shot) => !shot.sceneId && !placeOf(shot) && !shot.location.trim() && !shot.direction.trim());
  const ready = shots.filter((shot) => shot.frameId && !shot.stale).length;
  const disabled = busy || Boolean(active) || !character || Boolean(planning);
  const selectedShot = shots[Math.min(selected, shots.length - 1)];

  const edit = useCallback((key: string, patch: Partial<Shot>, invalidatesFrame = false) =>
    setShots((items) => items.map((shot) => shot.key === key ? { ...shot, ...patch, ...(invalidatesFrame && shot.frameId ? { stale: true, approved: false } : {}) } : shot)), []);
  function move(index: number, by: number) {
    const target = index + by;
    if (target < 0 || target >= shots.length) return;
    setShots((items) => { const next = [...items]; [next[index], next[target]] = [next[target], next[index]]; return next; });
    setSelected(target);
  }
  // A short place name for a block: the first phrase of the location, trimmed.
  const place = (shot: Shot) => {
    const text = (shot.location || shot.direction.replace(/^Camera:[^.]*\.\s*/, "")).split(/[,.;:]/)[0].trim();
    return text.length > 34 ? text.slice(0, 32).trimEnd() + "…" : text;
  };
  // While a block is dragged, the blocks it passes slide out of its way.
  const slide = (index: number) => {
    if (!drag) return undefined;
    const width = blockWidth(shots[drag.from]?.seconds || 10) + 6;
    if (drag.from < drag.target && index > drag.from && index <= drag.target) return `translateX(${-width}px)`;
    if (drag.from > drag.target && index >= drag.target && index < drag.from) return `translateX(${width}px)`;
    return undefined;
  };
  const blockWidth = (seconds: number) => Math.max(76, seconds * scale);
  const previewUrl = selectedShot ? urls[selectedShot.frameId || ""] || urls[(selectedShot.sceneId && sceneImages[selectedShot.sceneId]) || ""] || urls[placeImages[placeOf(selectedShot)] || ""] || "" : "";
  function duplicate(index: number) {
    setShots((items) => { const copy = newShot({ ...items[index], frameId: undefined, stale: false, approved: false, reason: undefined }); return [...items.slice(0, index + 1), copy, ...items.slice(index + 1)]; });
    setSelected(index + 1);
  }
  function remove(index: number) {
    setShots((items) => items.filter((_, i) => i !== index));
    setSelected(Math.max(0, index - (index >= shots.length - 1 ? 1 : 0)));
  }
  // Pointer-based drag: a block follows the pointer, and drops where its centre lands among the others.
  function blockDown(event: React.PointerEvent<HTMLDivElement>, shot: Shot, index: number) {
    if ((event.target as HTMLElement).closest("[data-nodrag]")) return;
    setSelected(index);
    if (disabled) return;
    dragRef.current = { key: shot.key, startX: event.clientX, moved: false, from: index, target: index };
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function blockMove(event: React.PointerEvent<HTMLDivElement>) {
    const state = dragRef.current;
    if (!state) return;
    const dx = event.clientX - state.startX;
    if (!state.moved && Math.abs(dx) < 6) return;
    state.moved = true;
    const mine = blockRefs.current.get(state.key)?.getBoundingClientRect();
    if (!mine) return;
    const center = mine.left + mine.width / 2;
    let target = 0;
    for (const other of shots) {
      if (other.key === state.key) continue;
      const rect = blockRefs.current.get(other.key)?.getBoundingClientRect();
      if (rect && rect.left + rect.width / 2 < center) target++;
    }
    state.target = target;
    setDrag({ key: state.key, dx, target, from: state.from });
  }
  function blockUp() {
    const state = dragRef.current;
    dragRef.current = null;
    setDrag(null);
    if (!state?.moved || state.target === state.from) return;
    setShots((items) => { const next = [...items]; const [moved] = next.splice(state.from, 1); next.splice(state.target, 0, moved); return next; });
    setSelected(state.target);
  }
  // Dragging a block's right edge changes its length, one second per step.
  function resizeDown(event: React.PointerEvent<HTMLSpanElement>, shot: Shot) {
    if (disabled) return;
    event.stopPropagation(); event.preventDefault();
    resizeRef.current = { key: shot.key, startX: event.clientX, start: shot.seconds };
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function resizeMove(event: React.PointerEvent<HTMLSpanElement>) {
    const state = resizeRef.current;
    if (!state) return;
    edit(state.key, { seconds: Math.min(15, Math.max(2, Math.round(state.start + (event.clientX - state.startX) / scale))) });
  }
  const resizeUp = () => { resizeRef.current = null; };
  const wire = (shot: Shot, withFrame: boolean) => ({
    scene_id: shot.sceneId, location: shot.location, clothing: shot.clothing, makeup: shot.makeup, direction: shot.direction, sound: shot.sound, seconds: shot.seconds, location_id: shot.locationId === "none" ? "none" : shot.locationId || filmLocation,
    ...(withFrame && shot.frameId && !shot.stale ? { first_frame_id: shot.frameId } : {}),
  });
  async function queue(framesFor: Shot[] | null) {
    setBusy(true); setError("");
    try {
      const base = { character_id: characterId, brief: "", seconds: 5, quality, still_method: "swap", phone_finish: true, video_finish: videoFinish, studio_loras: studioLoras, seed: Math.floor(Math.random() * 2147483646) };
      const frames = framesFor !== null;
      const list = frames ? framesFor : shots;
      const job = await request("/api/jobs", { kind: "h3", payload: { ...base, cinema: { frames_only: frames, shots: list.map((shot) => wire(shot, !frames)) } } });
      setPending((current) => ({ ...current, [job.id]: list.map((shot) => shot.key) }));
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  const [reviewFirst, setReviewFirst] = useState(true);
  const needFrames = shots.filter((shot) => !shot.frameId || shot.stale);
  async function cancel() {
    if (!active) return;
    try { await request("/api/jobs", { id: active.id }, "PATCH"); } catch (e) { setError((e as Error).message); }
  }
  const toShots = (planned: Planned[]) => planned.map((item) => newShot({ ...item, locationId: item.locationId || "", makeup: item.makeup || "" }));
  const current = (): Planned[] => shots.map((shot) => ({ sceneId: shot.sceneId, locationId: shot.locationId, location: shot.location, clothing: shot.clothing, makeup: shot.makeup, direction: shot.direction, sound: shot.sound, seconds: shot.seconds }));
  async function direct(mode: "plan" | "revise") {
    if (mode === "plan" && shots.some((shot) => shot.frameId) && !window.confirm("Planning again replaces the current shots and their opening frames. Continue?")) return;
    setPlanning(mode); setError("");
    try {
      const result = await request("/api/cinema-plan", { characterId, idea, mode, note: mode === "revise" ? note : undefined, targetSeconds: target ? Number(target) : undefined, filmLocationId: filmLocation || undefined, current: mode === "revise" ? current() : undefined });
      setShots(toShots(result.shots)); setTitle(result.title); setSynopsis(result.synopsis); setSelected(0); setNote("");
    } catch (e) { setError((e as Error).message); } finally { setPlanning(""); }
  }
  async function rewrite(index: number) {
    setPlanning("shot"); setError("");
    try {
      const result = await request("/api/cinema-plan", { characterId, idea, mode: "shot", index, note: shotNote, current: current() });
      const next = result.shot as Planned;
      setShots((items) => items.map((shot, i) => i === index ? { ...shot, ...next, ...(shot.frameId ? { stale: true, approved: false } : {}) } : shot)); setShotNote("");
    } catch (e) { setError((e as Error).message); } finally { setPlanning(""); }
  }
  const step = active ? (active.payload.cinema?.frames_only ? "Making opening frames" : "Rendering your film") : "";

  return <section className={styles.studio} aria-labelledby="cinema-heading">
    <header className={styles.header}>
      <div><h1 id="cinema-heading">Cinema</h1><p>Plan your shots, review the opening frames on the storyboard, then render the film.</p></div>
      <div className={styles.headerControls}>
        <label>Character<select value={characterId} disabled={disabled} onChange={(event) => { setCharacterId(event.target.value); setShots((items) => items.map((s) => ({ ...s, frameId: undefined, stale: false, approved: false }))); }}>
          {!characters.length && <option value="">Create a character first</option>}
          {characters.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></label>
        <label>Quality<select value={quality} disabled={disabled} onChange={(event) => setQuality(event.target.value as keyof typeof h3Resolutions)}>
          {Object.entries(h3Resolutions).map(([id, size]) => <option key={id} value={id}>{qualityNames[id]} · {size.width}×{size.height}</option>)}
        </select></label>
      </div>
    </header>

    <section className={styles.director} aria-label="Director">
      <h2>Your idea</h2>
      <textarea rows={3} maxLength={1500} value={idea} disabled={disabled} onChange={(event) => setIdea(event.target.value)} placeholder="A day in the life of the character, from sunrise to sunset. It rains at some point." />
      <div className={styles.directorRow}>
        <label>Length<select value={target} disabled={disabled} onChange={(event) => setTarget(event.target.value)}>
          <option value="">Let the director decide</option><option value="30">About 30 seconds</option><option value="60">About 1 minute</option><option value="90">About 90 seconds</option><option value="120">About 2 minutes</option><option value="150">About 2½ minutes</option><option value="180">About 3 minutes (the maximum)</option>
        </select></label>
        <label>Location for the whole film (optional)<select value={filmLocation} disabled={disabled} onChange={(event) => { setFilmLocation(event.target.value); setShots((items) => items.map((shot) => shot.frameId ? { ...shot, stale: true, approved: false } : shot)); }}>
          <option value="">None: the director describes each place</option>
          {places.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></label>
        <button type="button" disabled={disabled || idea.trim().length < 3} onClick={() => void direct("plan")}>{planning === "plan" ? "The director is planning…" : title ? "Plan again" : "Plan my film"}</button>
      </div>
      {title && <details className={styles.treatment} open><summary>{title}</summary><p>{synopsis}</p></details>}
      {title && <div className={styles.directorRow}>
        <input aria-label="Ask for a change" value={note} maxLength={600} disabled={disabled} onChange={(event) => setNote(event.target.value)} placeholder="Ask for a change: make it rain earlier, add a gym scene…" />
        <button type="button" className="secondary" disabled={disabled || note.trim().length < 3} onClick={() => void direct("revise")}>{planning === "revise" ? "Revising…" : "Revise plan"}</button>
      </div>}
      <p className={styles.note}>The director only suggests. Nothing renders until you press a render button below, and every field can be edited.</p>
    </section>

    <section className={styles.timelineCard} aria-label="Storyboard">
      <div className={styles.toolbar}>
        <div><strong>Storyboard</strong><span> · {shots.length} shots · {Math.floor(total / 60)}:{String(total % 60).padStart(2, "0")} · {ready} of {shots.length} frames ready</span></div>
        <div className={styles.toolbarRight}>
          <label className={styles.zoom}>Zoom<input type="range" min={12} max={48} step={2} value={scale} onChange={(event) => setScale(Number(event.target.value))} /></label>
          {needFrames.length > 0 && <button type="button" className="secondary" disabled={disabled || incomplete >= 0} onClick={() => void queue(needFrames)}>{needFrames.length === shots.length ? "Make frames" : `Make ${needFrames.length} ${needFrames.length === 1 ? "frame" : "frames"}`}</button>}
          <label className={styles.zoom} title="Stops after the opening frames so you can remake bad ones before the slow video step."><input type="checkbox" checked={reviewFirst} onChange={(event) => setReviewFirst(event.target.checked)} /> Review frames first</label>
          <button type="button" disabled={disabled || incomplete >= 0 || shots.length < 2} onClick={() => void (reviewFirst && needFrames.length ? queue(needFrames) : queue(null))}>{ready === shots.length ? "Render film" : reviewFirst ? "Make frames to review" : "Make frames and render"}</button>
        </div>
      </div>
      <div className={styles.track} role="list" aria-label="Shots in order">
        {shots.map((shot, index) => {
          const time = shots.slice(0, index).reduce((sum, item) => sum + item.seconds, 0);
          const sceneThumb = shot.sceneId ? urls[sceneImages[shot.sceneId] || ""] : "";
          const frame = shot.frameId ? urls[shot.frameId] : "";
          const spot = placeOf(shot);
          const picture = frame || sceneThumb || urls[placeImages[spot] || ""] || "";
          const state = shot.frameId ? (shot.stale ? "stale" : shot.approved ? "approved" : "ready") : "empty";
          const dragging = drag?.key === shot.key;
          return <div role="listitem" key={shot.key} ref={(element) => { if (element) blockRefs.current.set(shot.key, element); else blockRefs.current.delete(shot.key); }}
            className={styles.block} data-selected={index === selected} data-state={state} data-dragging={dragging}
            style={{ width: blockWidth(shot.seconds), transform: dragging ? `translateX(${drag.dx}px)` : slide(index) }}
            onPointerDown={(event) => blockDown(event, shot, index)} onPointerMove={blockMove} onPointerUp={blockUp} onPointerCancel={blockUp}>
            {picture ? <img src={picture} alt="" draggable={false} /> : <span className={styles.placeholder}>{place(shot) || "Describe this shot"}</span>}
            <span className={styles.shade} />
            <span className={styles.badge}>{index + 1} · {Math.floor(time / 60)}:{String(time % 60).padStart(2, "0")}</span>
            <span className={styles.length}>{shot.seconds}s</span>
            <span className={styles.label}>{shot.sceneId ? scenes.find((s) => s.id === shot.sceneId)?.name || "Scene" : place(shot) || "Custom scene"}</span>
            {spot ? <span className={styles.spot} title={`Background: ${placeName(spot)}`}>⌂ {placeName(spot)}</span> : null}
            {shot.frameId ? <span className={styles.chip} data-state={state}>{shot.stale ? "Outdated" : shot.approved ? "✓ Approved" : frame ? "Frame" : ""}</span> : null}
            <span className={styles.tools} data-nodrag>
              {shot.frameId && !shot.stale && <button type="button" title={shot.approved ? "Remove approval" : "Approve this frame"} aria-label="Approve frame" aria-pressed={shot.approved} disabled={disabled} onClick={() => edit(shot.key, { approved: !shot.approved })}>✓</button>}
              {shot.frameId && <button type="button" title="Make a new opening frame" aria-label="Remake frame" disabled={disabled} onClick={() => void queue([shot])}>↻</button>}
              <button type="button" title="Duplicate shot" aria-label="Duplicate shot" disabled={disabled || shots.length >= maxShots} onClick={() => duplicate(index)}>⧉</button>
              <button type="button" title="Remove shot" aria-label="Remove shot" disabled={disabled || shots.length <= 1} onClick={() => remove(index)}>✕</button>
            </span>
            <span className={styles.handle} data-nodrag role="separator" aria-orientation="vertical" aria-label={`Resize shot ${index + 1}, ${shot.seconds} seconds`} tabIndex={0}
              onPointerDown={(event) => resizeDown(event, shot)} onPointerMove={resizeMove} onPointerUp={resizeUp} onPointerCancel={resizeUp}
              onKeyDown={(event) => { if (event.key === "ArrowRight") edit(shot.key, { seconds: Math.min(15, shot.seconds + 1) }); if (event.key === "ArrowLeft") edit(shot.key, { seconds: Math.max(2, shot.seconds - 1) }); }} />
          </div>;
        })}
        {shots.length < maxShots && <button type="button" className={styles.addShot} disabled={disabled} onClick={() => { setShots((items) => [...items, newShot()]); setSelected(shots.length); }}><span>+</span>Add shot</button>}
      </div>
      <p className={styles.hint}>Drag a shot to reorder. Drag its right edge to set the length (2 to 15 seconds). Frames are made first, so review them here before the video renders. Render film uses every frame shown and makes any that are missing or outdated.</p>
    </section>

    {selectedShot && <section className={styles.editor} aria-label={`Shot ${selected + 1}`}>
      <aside className={styles.preview}>
        {previewUrl ? <img src={previewUrl} alt={`Preview for shot ${selected + 1}`} /> : <span>No picture yet. Pick a scene or make the opening frame.</span>}
        <small>{selectedShot.frameId && !selectedShot.stale ? "Opening frame" : selectedShot.sceneId ? "Scene image (the frame will be made from this)" : "Custom scene"}</small>
        <div className={styles.moveRow}><button type="button" className="secondary" disabled={disabled || selected === 0} onClick={() => move(selected, -1)}>◂ Earlier</button><button type="button" className="secondary" disabled={disabled || selected === shots.length - 1} onClick={() => move(selected, 1)}>Later ▸</button></div>
      </aside>
      <div className={styles.fields}>
      <h2>Shot {selected + 1}</h2>
      {selectedShot.reason && <p className={styles.note}>Why this shot: {selectedShot.reason}</p>}
      <div className={styles.grid}>
        <label>Scene<select value={selectedShot.sceneId} disabled={disabled} onChange={(event) => edit(selectedShot.key, { sceneId: event.target.value }, true)}>
          <option value="">Custom scene (describe it below)</option>
          {scenes.map((scene) => <option key={scene.id} value={scene.id}>{scene.name}</option>)}
        </select></label>
        <label>Length · {selectedShot.seconds} seconds<input type="range" min={2} max={15} step={1} value={selectedShot.seconds} disabled={disabled} onChange={(event) => edit(selectedShot.key, { seconds: Number(event.target.value) })} /></label>
      </div>
      <label>Background (optional)<select value={selectedShot.locationId} disabled={disabled} onChange={(event) => edit(selectedShot.key, { locationId: event.target.value }, true)}>
        <option value="">{placeOf(selectedShot) && !selectedShot.locationId ? `Automatic: ${placeName(placeOf(selectedShot))}` : "Automatic: none, the scene or the text below decides"}</option>
        <option value="none">No background photo</option>
        {places.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>
      {(!selectedShot.sceneId || placeOf(selectedShot)) && <label>{placeOf(selectedShot) ? "Which part of the place" : "Location"}<input maxLength={500} value={selectedShot.location} disabled={disabled} onChange={(event) => edit(selectedShot.key, { location: event.target.value }, true)} placeholder="A rainy street at dusk, wet pavement and shop lights" /></label>}
      <label>Outfit<input maxLength={500} value={selectedShot.clothing} disabled={disabled} onChange={(event) => edit(selectedShot.key, { clothing: event.target.value }, true)} placeholder="Cream knit jumper, blue jeans" /></label>
      <label>Makeup<input maxLength={300} value={selectedShot.makeup} disabled={disabled} onChange={(event) => edit(selectedShot.key, { makeup: event.target.value }, true)} placeholder="Natural, glossy lips" /></label>
      <label>What happens<textarea rows={3} maxLength={800} value={selectedShot.direction} disabled={disabled} onChange={(event) => edit(selectedShot.key, { direction: event.target.value })} placeholder="She looks up from her phone and laughs, then glances out of the window." /></label>
      <details className={styles.advanced}><summary>Advanced</summary>
        <label>Sound<input maxLength={400} value={selectedShot.sound} disabled={disabled} onChange={(event) => edit(selectedShot.key, { sound: event.target.value })} placeholder="Cafe chatter and a coffee machine hiss" /></label>
        {idea.trim().length >= 3 && <div className={styles.directorRow}>
          <input aria-label="Different take" value={shotNote} maxLength={600} disabled={disabled} onChange={(event) => setShotNote(event.target.value)} placeholder="Optional: how should this shot be different?" />
          <button type="button" className="secondary" disabled={disabled} onClick={() => void rewrite(selected)}>{planning === "shot" ? "Rewriting…" : "Rewrite this shot"}</button>
        </div>}
        {selectedShot.seconds > 10 && <p className={styles.note}>Shots longer than 10 seconds have not been tested on this model yet.</p>}
        <label className={styles.check}><input type="checkbox" checked={studioLoras} disabled={disabled} onChange={(event) => setStudioLoras(event.target.checked)} /> Apply studio LoRAs (such as realism) to every frame and video</label>
        <label className={styles.check}><input type="checkbox" checked={videoFinish} disabled={disabled} onChange={(event) => setVideoFinish(event.target.checked)} /> Phone-video finish (handheld sway, soft focus, muted colour, grain) on every clip</label>
        <button type="button" className="secondary" disabled={shots.length <= 1 || disabled} onClick={() => { setShots((items) => items.filter((shot) => shot.key !== selectedShot.key)); setSelected(Math.max(0, selected - 1)); }}>Remove this shot</button>
      </details>
      </div>
    </section>}

    {!active && reviewFirst && shots.length > 0 && ready === shots.length && !filmJob && <p className={styles.note}>All frames are ready. Check them on the storyboard, remake any bad ones with ↻, then press Render film.</p>}
    {error && <p className={styles.problem} role="alert">{error}</p>}
    {incomplete >= 0 && <p className={styles.note}>Shot {incomplete + 1} needs a scene, a location or something that happens.</p>}
    {active && <div className={styles.status} role="status"><strong>{step}</strong> · {active.stage || "Starting"}{active.cancel_requested ? " · stopping" : ""}<button type="button" className="secondary" onClick={() => void cancel()}>Cancel</button>
      {active.result?.swap_notice && <small>{active.result.swap_notice}</small>}</div>}
    {!active && jobs[0]?.status === "failed" && <p className={styles.problem} role="alert">The last render failed: {jobs[0].error || "unknown error"}</p>}

    {filmJob && urls[filmJob.id] && <section className={styles.result}><h2>Your film</h2><video src={urls[filmJob.id]} controls playsInline /><p>Saved to the Library, where you can post it to the character’s grid.</p></section>}
  </section>;
}
