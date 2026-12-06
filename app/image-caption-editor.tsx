"use client";

import { useEffect, useRef, useState } from "react";
import styles from "./image-caption-editor.module.css";
import CaptionProgress from "./caption-progress";

function draw(canvas: HTMLCanvasElement, image: HTMLImageElement, caption = "", limit = 4096) {
  const scale = Math.min(1, limit / Math.max(image.naturalWidth, image.naturalHeight));
  const width = Math.max(1, Math.round(image.naturalWidth * scale));
  const height = Math.max(1, Math.round(image.naturalHeight * scale));
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw Error("This browser cannot render the caption.");
  ctx.clearRect(0, 0, width, height);
  ctx.drawImage(image, 0, 0, width, height);
  paintCaption(ctx, width, height, caption);
}

export function paintCaption(ctx: CanvasRenderingContext2D, width: number, height: number, caption: string) {
  if (!caption.trim()) return;

  let font = Math.min(width * 0.041, height * 0.066);
  const lineWidth = width * 0.88;
  let lines: string[] = [];
  for (let attempt = 0; attempt < 18; attempt++) {
    ctx.font = `400 ${font}px Arial, sans-serif`;
    lines = [];
    for (const paragraph of caption.trim().split("\n")) {
      let line = "";
      for (const word of paragraph.trim().split(/\s+/)) {
        const combined = line ? line + " " + word : word;
        if (ctx.measureText(combined).width <= lineWidth) {
          line = combined;
        } else {
          if (line) lines.push(line);
          line = "";
          for (const char of word) {
            if (line && ctx.measureText(line + char).width > lineWidth) {
              lines.push(line);
              line = "";
            }
            line += char;
          }
        }
      }
      if (line || !paragraph.trim()) lines.push(line);
    }
    if ((lines.length * 1.28 + 1.4) * font <= height * 0.44 || attempt === 17) break;
    font *= 0.82;
  }
  const lineHeight = font * 1.28;
  const bandHeight = lines.length * lineHeight + font * 1.4;
  const top = (height * 0.73) - bandHeight / 2;
  ctx.fillStyle = "rgba(0, 0, 0, 0.55)";
  ctx.fillRect(0, top, width, bandHeight);
  ctx.fillStyle = "#fff";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  lines.forEach((line, index) => ctx.fillText(line, width / 2, top + font * 0.7 + (index + 0.5) * lineHeight, lineWidth));
}

export function captionSample(photo: HTMLImageElement) {
  const sample = document.createElement("canvas");
  draw(sample, photo, "", 640);
  return sample.toDataURL("image/jpeg", 0.7);
}

export default function ImageCaptionEditor({ source, original, description, signedIn, onStore, onRemove, initialCaption, editable = true }: {
  source: string;
  original: File | null;
  description: string;
  signedIn: boolean;
  onStore: (file: File) => Promise<void>;
  onRemove: () => void;
  initialCaption?: { caption: string; provider: string };
  editable?: boolean;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [photo, setPhoto] = useState<HTMLImageElement>();
  const [caption, setCaption] = useState(initialCaption?.caption || "");
  const [context, setContext] = useState("");
  const [enabled, setEnabled] = useState(Boolean(initialCaption?.caption));
  const [providers, setProviders] = useState<{ deepseek: boolean; qwen: boolean; openai: boolean }>();
  const [writer, setWriter] = useState(initialCaption?.provider || "");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const text = enabled ? caption : "";
  useEffect(() => {
    const image = new Image();
    image.onload = () => setPhoto(image);
    image.onerror = () => setError("This image could not be opened. Try a PNG, JPEG, or WebP.");
    image.src = source;
    return () => { image.onload = null; image.onerror = null; };
  }, [source]);
  useEffect(() => {
    if (photo && canvas.current) {
      try { draw(canvas.current, photo, text); }
      catch (reason) { setError((reason as Error).message); }
    }
  }, [photo, text]);
  useEffect(() => {
    if (!editable || !enabled || !signedIn) return;
    const controller = new AbortController();
    void fetch("/api/images/caption", { signal: controller.signal, cache: "no-store" })
      .then((response) => response.ok ? response.json() : null)
      .then((data) => { if (!controller.signal.aborted && data) setProviders(data); })
      .catch(() => {});
    return () => controller.abort();
  }, [editable, enabled, signedIn]);

  async function suggest(provider: "deepseek" | "qwen" | "openai" | "auto") {
    if (!photo) return;
    setBusy(provider);
    setError("");
    try {
      const image = captionSample(photo);
      const response = await fetch("/api/images/caption", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider, draft: caption, description: context.trim() || description, image }),
      });
      const result = await response.json();
      if (!response.ok) throw Error(result.error || "Caption generation failed.");
      setCaption(result.caption);
      setWriter(result.provider || "");
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setBusy("");
    }
  }

  async function exportImage(save: boolean) {
    if (!photo || !canvas.current) return;
    setBusy(save ? "store" : "download");
    setError("");
    try {
      let file = original;
      if (text.trim()) {
        draw(canvas.current, photo, text);
        const blob = await new Promise<Blob>((resolve, reject) => canvas.current!.toBlob(
          (value) => value ? resolve(value) : reject(Error("Could not export this image.")), "image/png",
        ));
        file = new File([blob], "captioned-image.png", { type: "image/png" });
      } else if (!file) {
        file = new File([await (await fetch(source)).blob()], "openai-character-reference.png", { type: "image/png" });
      }
      if (save) await onStore(file);
      else {
        const url = URL.createObjectURL(file);
        const link = document.createElement("a");
        link.href = url;
        link.download = file.name;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setBusy("");
    }
  }

  return <div className={styles.editor}>
    <canvas ref={canvas} className={styles.preview} hidden={!photo} role="img" aria-label={text ? `Image with caption: ${text}` : "Image preview"} />
    {!photo && !error && <p role="status">Opening image…</p>}
    {editable && <label className={styles.toggle}><input type="checkbox" checked={enabled} disabled={Boolean(busy)} onChange={(event) => setEnabled(event.target.checked)} /> Add caption band</label>}
    {editable && enabled && <div className={styles.controls}>
      <label htmlFor="image-caption">Caption</label>
      <textarea id="image-caption" rows={2} value={caption} maxLength={160} disabled={Boolean(busy)} onChange={(event) => setCaption(event.target.value)} placeholder="Type a caption or ask AI to suggest one." />
      {providers?.qwen && original && <label>Image description for Qwen
        <input value={context} maxLength={4000} disabled={Boolean(busy)} onChange={(event) => setContext(event.target.value)} placeholder="Optional context for the caption" />
      </label>}
      <div className={styles.actions}>
        <button type="button" className="secondary" disabled={!photo || Boolean(busy)} onClick={() => void suggest("auto")}>{busy === "auto" ? "Writing caption…" : "Suggest caption"}</button>
        {providers?.qwen && providers.deepseek && <button type="button" className="secondary" disabled={!photo || Boolean(busy)} onClick={() => void suggest("qwen")}>Use Qwen</button>}
        {providers && <button type="button" className="secondary" title={!providers.openai ? "Add an OpenAI API key in Settings" : undefined} disabled={!providers.openai || !photo || Boolean(busy)} onClick={() => void suggest("openai")}>Use OpenAI</button>}
      </div>
      {(busy === "auto" || busy === "deepseek" || busy === "qwen" || busy === "openai") && <CaptionProgress provider={busy === "openai" ? "OpenAI" : busy === "deepseek" || (busy === "auto" && providers?.deepseek) ? "DeepSeek" : "Qwen"} />}
      {providers?.deepseek && <small>DeepSeek uses a small copy of this image to write its suggestion.</small>}
      {providers?.qwen && <small>Qwen uses this image and your caption system prompt.</small>}
      {providers && !providers.openai && <small>Add an OpenAI API key in Settings to enable OpenAI captions.</small>}
      {writer && <small role="status">Suggested by {writer}.</small>}
      {providers && !providers.deepseek && !providers.qwen && !providers.openai && <small>Connect an AI provider in Settings for caption suggestions.</small>}
    </div>}
    {error && <p className="image-generator-error" role="alert">{error}</p>}
    <div className={styles.actions}>
      <button type="button" disabled={!signedIn || !photo || Boolean(busy)} onClick={() => void exportImage(true)}>{busy === "store" ? "Saving…" : "Save image"}</button>
      <button type="button" className="secondary" disabled={!photo || Boolean(busy)} onClick={() => void exportImage(false)}>{busy === "download" ? "Preparing…" : "Download image"}</button>
      <button type="button" className="secondary" disabled={Boolean(busy)} onClick={onRemove}>Remove image</button>
    </div>
  </div>;
}
