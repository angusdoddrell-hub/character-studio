"use client";

import { useEffect, useRef, useState } from "react";
import { downloadAsset, localUpload } from "@/lib/media-client";
import { paintCaption } from "./image-caption-editor";
import styles from "./image-caption-editor.module.css";
import CaptionProgress from "./caption-progress";
import MediaPicker, { assignMedia } from "./media-picker";

type Clip = { url: string; id?: string; file?: File; characterId?: string };
type ExportJob = { id: string; status: string; stage: string; error?: string };

async function request(url: string, body?: object) {
  const response = await fetch(url, body ? {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  } : { cache: "no-store" });
  const result = await response.json();
  if (!response.ok) throw Error(result.error || "Video caption request failed.");
  return result;
}

export default function VideoCaptionEditor({ source, assetId, description = "" }: {
  source?: string;
  assetId?: string;
  description?: string;
}) {
  const [upload, setUpload] = useState<Clip>();
  useEffect(() => () => { if (upload?.url.startsWith("blob:")) URL.revokeObjectURL(upload.url); }, [upload]);
  if (source && assetId)
    return <CaptionClip key={assetId} clip={{ url: source, id: assetId }} description={description} />;
  if (upload)
    return <CaptionClip key={upload.url} clip={upload} description="" onRemove={() => setUpload(undefined)} />;
  const select = (file?: File) => {
    if (file) setUpload({ url: URL.createObjectURL(file), file });
  };
  return <><MediaPicker kind="video" onSelect={(item) => setUpload({ url: item.url, id: item.id, characterId: item.assignedCharacterId || item.characterIds[0] })} />
  <label className={styles.drop}
    onDragOver={(event) => { event.preventDefault(); }}
    onDrop={(event) => { event.preventDefault(); select(event.dataTransfer.files[0]); }}>
    <input type="file" aria-label="Upload a video to caption" accept="video/mp4,video/webm,video/quicktime,.mov" onChange={(event) => select(event.target.files?.[0])} />
    <strong>Upload a video to caption</strong>
    <span>Choose or drop an MP4, WebM, or browser-playable MOV.</span>
  </label></>;
}

function CaptionClip({ clip, description, onRemove }: { clip: Clip; description: string; onRemove?: () => void }) {
  const player = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const asset = useRef(clip.id);
  const [dimensions, setDimensions] = useState({ width: 0, height: 0 });
  const [enabled, setEnabled] = useState(false);
  const [caption, setCaption] = useState("");
  const [context, setContext] = useState("");
  const [providers, setProviders] = useState<{ deepseek: boolean; qwen: boolean; openai: boolean }>();
  const [writer, setWriter] = useState("");
  const [working, setWorking] = useState("");
  const [captionProvider, setCaptionProvider] = useState("");
  const [error, setError] = useState("");
  const [job, setJob] = useState<ExportJob>();
  const [tracking, setTracking] = useState("");
  const [characters, setCharacters] = useState<{ id: string; name: string }[]>([]);
  const [characterId, setCharacterId] = useState(clip.characterId || "");
  const captionText = enabled ? caption : "";
  const exporting = job?.status === "queued" || job?.status === "running";
  const busy = Boolean(working) || exporting;
  const jobId = job?.id;
  const aspect = dimensions.height ? dimensions.width / dimensions.height : 16 / 9;

  useEffect(() => {
    void request("/api/media-library?kind=video").then((result) => setCharacters(result.characters)).catch(() => {});
  }, []);
  useEffect(() => {
    const overlay = canvas.current;
    if (!overlay || !dimensions.width || !dimensions.height) return;
    const scale = Math.min(1, 1024 / Math.max(dimensions.width, dimensions.height));
    overlay.width = Math.max(1, Math.round(dimensions.width * scale));
    overlay.height = Math.max(1, Math.round(dimensions.height * scale));
    const ctx = overlay.getContext("2d");
    if (ctx) paintCaption(ctx, overlay.width, overlay.height, captionText);
  }, [dimensions, captionText]);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    void request("/api/images/caption").then((result) => { if (active) setProviders(result); })
      .catch((reason) => { if (active) setError(reason.message); });
    return () => { active = false; };
  }, [enabled]);
  useEffect(() => {
    if (!jobId || !exporting) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const { job: current } = await request("/api/jobs?kind=video_caption&id=" + encodeURIComponent(jobId!));
        if (!active) return;
        if (!current) {
          setJob(undefined);
          setTracking("This export was removed from the queue.");
          return;
        }
        setJob(current);
        if (current.status === "complete") window.dispatchEvent(new Event("studio-media-changed"));
        setTracking("");
        if (current.status === "complete" || current.status === "failed") return;
      } catch {
        if (active) setTracking("Waiting to reconnect to export progress…");
      }
      if (active) timer = setTimeout(refresh, 2000);
    }
    timer = setTimeout(refresh, 1000);
    return () => { active = false; clearTimeout(timer); };
  }, [jobId, exporting]);

  async function suggest(provider: "deepseek" | "qwen" | "openai" | "auto") {
    const video = player.current;
    if (!video) return;
    setWorking("Writing caption…");
    setCaptionProvider(provider === "openai" ? "OpenAI" : provider === "deepseek" || (provider === "auto" && providers?.deepseek) ? "DeepSeek" : "Qwen");
    setError("");
    try {
      if (video.readyState < 2) throw Error("Play or seek the video to load a frame first.");
      const sample = document.createElement("canvas");
      const scale = Math.min(1, 640 / Math.max(video.videoWidth, video.videoHeight));
      sample.width = Math.max(1, Math.round(video.videoWidth * scale));
      sample.height = Math.max(1, Math.round(video.videoHeight * scale));
      const ctx = sample.getContext("2d");
      if (!ctx) throw Error("This browser cannot capture a video frame.");
      ctx.drawImage(video, 0, 0, sample.width, sample.height);
      const image = sample.toDataURL("image/jpeg", 0.7);
      const result = await request("/api/images/caption", { provider, draft: caption, description: (context.trim() || description).slice(0, 4000), image });
      setCaption(result.caption);
      setWriter(result.provider || "");
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setWorking("");
      setCaptionProvider("");
    }
  }

  async function exportClip() {
    if (!canvas.current || !captionText.trim()) return;
    setError("");
    setTracking("");
    try {
      const overlay = canvas.current.toDataURL();
      if (!asset.current && clip.file) {
        setWorking("Uploading video…");
        const uploaded = await localUpload(clip.file, "video", (progress) => setWorking(`Uploading video… ${Math.floor(progress)}%`));
        asset.current = uploaded.id;
      }
      if (asset.current && characterId) await assignMedia(asset.current, characterId);
      setWorking("Queuing caption export…");
      setJob(await request("/api/jobs", { kind: "video_caption", payload: { asset_id: asset.current, overlay } }));
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setWorking("");
    }
  }

  function readDimensions() {
    const video = player.current;
    if (video?.videoWidth && video.videoHeight)
      setDimensions({ width: video.videoWidth, height: video.videoHeight });
  }

  return <div className={styles.editor}>
    <label>Organize video under character<select value={characterId} disabled={busy} onChange={(event) => setCharacterId(event.target.value)}><option value="">Unassigned</option>{characters.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
    <div className={styles.videoStage} style={{ maxWidth: `min(${Math.round(460 * aspect)}px, ${55 * aspect}vh)` }}>
      <video ref={player} src={clip.url} controls playsInline preload="metadata" aria-label="Video caption preview"
        onLoadedMetadata={readDimensions} onResize={readDimensions}
        onError={() => setError("This clip cannot be previewed in your browser. Try an MP4 or WebM.")} />
      <canvas ref={canvas} hidden={!captionText.trim() || !dimensions.width} aria-hidden="true" />
    </div>
    <label className={styles.toggle}><input type="checkbox" checked={enabled} disabled={busy} onChange={(event) => setEnabled(event.target.checked)} /> Add caption band</label>
    {enabled && <div className={styles.controls}>
      <label>Video caption<textarea rows={2} value={caption} maxLength={160} disabled={busy} onChange={(event) => setCaption(event.target.value)} placeholder="Type a caption or ask AI to suggest one." /></label>
      {providers?.qwen && !description && <label>Video description for Qwen
        <input value={context} maxLength={4000} disabled={busy} onChange={(event) => setContext(event.target.value)} placeholder="Optional context for the caption" />
      </label>}
      <div className={styles.actions}>
        <button type="button" className="secondary" disabled={busy || !dimensions.width} onClick={() => void suggest("auto")}>Suggest caption</button>
        {providers?.deepseek && providers.qwen && <button type="button" className="secondary" disabled={busy || !dimensions.width} onClick={() => void suggest("qwen")}>Use Qwen</button>}
        {providers && <button type="button" className="secondary" title={!providers.openai ? "Add an OpenAI API key in Settings" : undefined} disabled={!providers.openai || busy || !dimensions.width} onClick={() => void suggest("openai")}>Use OpenAI</button>}
      </div>
      {captionProvider && <CaptionProgress provider={captionProvider} />}
      {providers && !providers.openai && <small>Add an OpenAI API key in Settings to enable OpenAI captions.</small>}
      {(providers?.deepseek || providers?.qwen || providers?.openai) && <small>Captions use the frame at the current playback position.</small>}
      {writer && <small role="status">Suggested by {writer}.</small>}
      {providers && !providers.deepseek && !providers.qwen && !providers.openai && <small>Connect an AI provider in Settings for caption suggestions.</small>}
    </div>}
    <div className={styles.actions}>
      {enabled && <button type="button" disabled={busy || !dimensions.width || !caption.trim()} onClick={() => void exportClip()}>Export captioned MP4</button>}
      {job?.status === "complete" && <button type="button" className="secondary" onClick={() => void downloadAsset(job.id).catch((reason) => setError(reason.message))}>Download captioned video</button>}
      {onRemove && <button type="button" className="secondary" disabled={Boolean(working)} onClick={onRemove}>Remove video</button>}
    </div>
    {(working || exporting || tracking) && <p role="status">{working || tracking || job?.stage}</p>}
    {(error || job?.error) && <p className="image-generator-error" role="alert">{error || job?.error}</p>}
  </div>;
}
