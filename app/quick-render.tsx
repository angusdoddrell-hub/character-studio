"use client";
import LengthPicker from "./length-picker";
import PromptField from "./prompt-field";
import { useEffect, useState } from "react";
export default function QuickRender({
  busy,
  onSubmit,
}: {
  busy: boolean;
  onSubmit: (data: FormData) => void;
}) {
  const [imageUrl, setImageUrl] = useState("");
  const [motionUrl, setMotionUrl] = useState("");
  const [lengthMode, setLengthMode] = useState("windowed");
  useEffect(
    () => () => {
      if (imageUrl) URL.revokeObjectURL(imageUrl);
    },
    [imageUrl],
  );
  useEffect(
    () => () => {
      if (motionUrl) URL.revokeObjectURL(motionUrl);
    },
    [motionUrl],
  );
  const [referenceName, setReferenceName] = useState("");
  const [motionName, setMotionName] = useState("");
  const [motionDimensions, setMotionDimensions] = useState<{
    width: number;
    height: number;
    duration: number;
  } | null>(null);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(new FormData(e.currentTarget));
      }}
    >
      <p>
        Upload a character image and an original motion video together. The
        server creates the profile and queues your render automatically.
        Rendering waits while the pod is offline.
      </p>
      <label className="dropzone">
        {imageUrl && (
          <img
            className="quick-file-preview"
            src={imageUrl}
            alt="Selected character reference"
          />
        )}
        <strong>Character image</strong>
        <span>{referenceName || "Drop here or browse · PNG, JPG, WebP"}</span>
        <input
          name="reference"
          onChange={(e) => {
            const f = e.target.files?.[0];
            setReferenceName(f?.name || "");
            setImageUrl(f ? URL.createObjectURL(f) : "");
          }}
          type="file"
          accept=".jpg,.jpeg,.png,.webp"
          required
          disabled={busy}
        />
      </label>
      <label className="dropzone" style={{ marginTop: 16 }}>
        {motionUrl && (
          <video
            key={motionUrl}
            src={motionUrl}
            className="quick-file-preview"
            muted
            autoPlay
            loop
            playsInline
            aria-label="Selected driving clip"
            onLoadedMetadata={(e) => {
              const v = e.currentTarget;
              setMotionDimensions({
                width: v.videoWidth,
                height: v.videoHeight,
                duration: v.duration,
              });
            }}
          />
        )}
        <strong>Motion video</strong>
        <span>{motionName || "Drop here or browse · MP4, MOV, WebM"}</span>
        <input
          name="motion"
          onChange={(e) => {
            const file = e.target.files?.[0];
            setMotionName(file?.name || "");
            setMotionDimensions(null);
            setMotionUrl(file ? URL.createObjectURL(file) : "");
          }}
          type="file"
          accept=".mp4,.mov,.webm,video/mp4,video/quicktime,video/webm"
          required
          disabled={busy}
        />
      </label>
      {motionDimensions && (
        <p className="muted source-quality-note">
          Source: {motionDimensions.width} × {motionDimensions.height} px.
          {Math.max(motionDimensions.width, motionDimensions.height) < 640 ||
          Math.min(motionDimensions.width, motionDimensions.height) < 480
            ? " Low-resolution templates limit recoverable detail."
            : " Pixel size is adequate; sharpness and compression still matter."}
        </p>
      )}
      <LengthPicker
        duration={motionDimensions?.duration}
        value={lengthMode}
        onChange={setLengthMode}
      />
      <details className="advanced-options">
      <summary>Render style</summary>
      <label>
        Render style
        <select name="preset">
          <option value="animate">Replace subject · preserve scene</option>
          <option value="remix">Guided remix · Fun Control</option>
        </select>
      </label>
      <p className="muted">
        Replace subject keeps the source performance and scene. Choose Guided
        remix only when you want to change the scene or action.
      </p>
      </details>
      <label>
        Quality
        <select name="quality" defaultValue="high">
          <option value="standard">Standard · up to 640 px</option>
          <option value="high">High detail · recommended</option>
          <option value="draft">Draft · up to 512 px</option>
        </select>
      </label>
      <details className="advanced-options">
        <summary>Advanced options</summary>
        <p className="muted">
          Leave these at their defaults for a straightforward, realistic
          replacement.
        </p>
        <PromptField
          label="Style guidance"
          name="template_prompt"
          maxLength={4000}
          placeholder="Optional visual style notes; leave blank for a natural match."
        />
        <label>
          Optional output upscale
          <select name="enhancement" defaultValue="off">
            <option value="off">Off · keep generated detail</option>
            <option value="lanczos2">
              2× Lanczos, capped at 1080p · CPU only
            </option>
          </select>
        </label>
      </details>
      <PromptField
        label="Scene direction (optional)"
        name="scene"
        maxLength={2000}
        placeholder="A quiet park in warm afternoon light…"
      />
      <PromptField
        label="Action direction (optional)"
        name="special_actions"
        maxLength={1500}
        placeholder="Run forward, then glance back and briefly wave…"
      />
      <p className="muted">
        Start with the template as-is; add a short scene or action direction
        only when you need one.
      </p>
      <button className="full-width" disabled={busy}>
        Create character & queue video
      </button>
    </form>
  );
}
