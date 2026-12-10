"use client";

import { useEffect, useState } from "react";
import ImageCaptionEditor, { captionSample } from "./image-caption-editor";
import styles from "./image-caption-editor.module.css";
import CaptionProgress from "./caption-progress";
import MediaPicker from "./media-picker";

const promptKey = "character-studio:last-image-prompt";

export default function ImageGenerator({
  signedIn,
  onStore,
  characters,
}: {
  signedIn: boolean;
  onStore: (file: File, characterId?: string) => Promise<void>;
  characters: { id: string; name: string }[];
}) {
  const [prompt, setPrompt] = useState("");
  const [promptLoaded, setPromptLoaded] = useState(false);
  const [image, setImage] = useState("");
  const [original, setOriginal] = useState<File | null>(null);
  const [imageDescription, setImageDescription] = useState("");
  const [autoCaption, setAutoCaption] = useState(false);
  const [captionProvider, setCaptionProvider] = useState<"auto" | "openai">("auto");
  const [captioning, setCaptioning] = useState(false);
  const [generatedCaption, setGeneratedCaption] = useState<{ caption: string; provider: string }>();
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [writing, setWriting] = useState(false);
  const [storing, setStoring] = useState(false);
  const [error, setError] = useState("");
  const [retryable, setRetryable] = useState(false);
  const [failedPrompt, setFailedPrompt] = useState("");
  const [notice, setNotice] = useState("");
  const [storageWarning, setStorageWarning] = useState("");
  const [saveCharacter, setSaveCharacter] = useState("");

  useEffect(() => {
    try {
      setPrompt(localStorage.getItem(promptKey) || "");
    } catch {
      setStorageWarning(
        "This browser cannot save your prompt, so it may not be here next time.",
      );
    }
    setPromptLoaded(true);
  }, []);
  useEffect(() => () => {
    if (image.startsWith("blob:")) URL.revokeObjectURL(image);
  }, [image]);

  function updatePrompt(value: string) {
    setPrompt(value);
    setError("");
    setNotice("");
    if (failedPrompt && value !== failedPrompt) {
      setFailedPrompt("");
      setRetryable(false);
    }
    try {
      localStorage.setItem(promptKey, value);
      setStorageWarning("");
    } catch {
      setStorageWarning(
        "This browser cannot save your prompt, so it may not be here next time.",
      );
    }
  }

  async function generate(value: string) {
    setBusy(true);
    setError("");
    setNotice("");
    setRetryable(false);
    setFailedPrompt("");
    try {
      const response = await fetch("/api/images/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: value }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok) {
        const failure = new Error(
          result?.error || "Image generation failed. Please try again.",
        );
        setRetryable(
          typeof result?.retryable === "boolean"
            ? result.retryable
            : response.status === 429 || response.status >= 500,
        );
        setFailedPrompt(value);
        throw failure;
      }
      if (
        typeof result?.image !== "string" ||
        !result.image.startsWith("data:image/png;base64,")
      ) {
        setRetryable(true);
        setFailedPrompt(value);
        throw new Error("OpenAI returned an image in an unsupported format.");
      }
      setOriginal(null);
      setImageDescription(value);
      setGeneratedCaption(undefined);
      let captionNotice = "Image ready to download or store.";
      if (autoCaption) {
        setCaptioning(true);
        try {
          const photo = new Image();
          photo.src = result.image;
          await photo.decode();
          const response = await fetch("/api/images/caption", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ provider: captionProvider, draft: "", description: value, image: captionSample(photo) }),
          });
          const caption = await response.json();
          if (!response.ok || typeof caption.caption !== "string" || !caption.caption.trim()) throw Error(caption.error || "Could not generate a caption.");
          setGeneratedCaption(caption);
          captionNotice = "Image and caption ready.";
        } catch (error) {
          captionNotice = `Image ready without a caption: ${error instanceof Error ? error.message : "Caption request failed."}`;
        } finally {
          setCaptioning(false);
        }
      }
      setImage(result.image);
      setNotice(captionNotice);
    } catch (reason) {
      if (reason instanceof TypeError) {
        setRetryable(true);
        setFailedPrompt(value);
        setError("Could not reach the image service. Check your connection.");
      } else {
        setError(
          reason instanceof Error ? reason.message : "Image generation failed.",
        );
      }
    } finally {
      setBusy(false);
    }
  }
  async function improvePrompt() {
    setWriting(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/images/prompt", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ draft: prompt }),
      });
      const data = await response.json();
      if (!response.ok) throw Error(data.error || "Could not improve the prompt.");
      updatePrompt(data.suggestion);
      setNotice(`Prompt suggested by ${data.provider}. Review it before generating.`);
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setWriting(false);
    }
  }

  function uploadImage(file?: File) {
    if (!file || busy || storing || image) return;
    setError("");
    setNotice("");
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > 20 * 1024 ** 2) {
      setError("Choose a PNG, JPEG, or WebP image under 20 MB.");
      return;
    }
    setOriginal(file);
    setGeneratedCaption(undefined);
    setImageDescription("");
    setImage(URL.createObjectURL(file));
  }

  async function storeImage(file: File) {
    setStoring(true);
    setError("");
    setNotice("");
    try {
      await onStore(file, saveCharacter);
      setImage("");
      setOriginal(null);
      setNotice("Image saved to your library below.");
    } finally {
      setStoring(false);
    }
  }

  function deleteImage() {
    setImage("");
    setOriginal(null);
    setError("");
    setNotice("Image removed from the editor.");
  }

  return (
    <><section className="image-generator">
      <div className="image-generator-form">
        <h2>Create a new image</h2>
        <label htmlFor="image-generation-prompt">Describe the image (OpenAI)</label>
        <textarea
          id="image-generation-prompt"
          value={prompt}
          maxLength={4000}
          onChange={(event) => updatePrompt(event.target.value)}
          placeholder="A natural-looking portrait of a fictional character..."
          disabled={!promptLoaded || !signedIn || busy || storing || writing}
        />
        <small>
          Your latest prompt is saved in this browser and restored when you
          return.
        </small>
        {storageWarning && (
          <p className="image-generator-warning" role="status">
            {storageWarning}
          </p>
        )}
        {captioning && <CaptionProgress provider="AI" />}
        {!signedIn && (
          <p className="image-generator-warning" role="alert">
            Sign in to generate and store character images.
          </p>
        )}
        <label className={styles.toggle}><input type="checkbox" checked={autoCaption}
          onChange={(event) => setAutoCaption(event.target.checked)} disabled={busy || !signedIn} /> Add AI caption</label>
        {autoCaption && <label>Caption provider<select value={captionProvider} disabled={busy} onChange={(event) => setCaptionProvider(event.target.value as "auto" | "openai" )}><option value="auto">Default (DeepSeek)</option><option value="openai">OpenAI</option></select></label>}
        <div className="image-generator-actions">
          <button
            type="button"
            disabled={
              !signedIn ||
              !promptLoaded ||
              busy ||
              writing ||
              storing ||
              !prompt.trim() ||
              Boolean(image)
            }
            onClick={() => void generate(prompt)}
          >
            {captioning ? "Adding caption…" : busy ? "Generating…" : "Generate image"}
          </button>
          <button type="button" className="secondary" disabled={!signedIn || !prompt.trim() || busy || storing || writing}
            onClick={() => void improvePrompt()}>{writing ? "Improving prompt…" : "Improve image prompt"}</button>
          {retryable && !image && (
            <button
              type="button"
              className="secondary"
              disabled={busy || storing}
              onClick={() => void generate(failedPrompt)}
            >
              {busy ? "Retrying…" : "Quick retry"}
            </button>
          )}
        </div>
        <p className="image-generator-note">
          Uses OpenAI image generation. Each generation or retry may incur
          OpenAI charges.
        </p>
        {error && (
          <p className="image-generator-error" role="alert">
            {error}
          </p>
        )}
        {notice && (
          <p className="image-generator-notice" role="status">
            {notice}
          </p>
        )}
      </div>
      <div className="image-generator-result">
        <label>Save under character<select value={saveCharacter} onChange={(event) => setSaveCharacter(event.target.value)}><option value="">Unassigned</option>{characters.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        {image ? (
          <ImageCaptionEditor key={image} source={image} original={original} description={imageDescription} signedIn={signedIn} onStore={storeImage} onRemove={deleteImage} initialCaption={generatedCaption} editable={Boolean(original) || !image.startsWith("data:")} />
        ) : (
          <label className={styles.drop} data-dragging={dragging}
            onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => { event.preventDefault(); setDragging(false); uploadImage(event.dataTransfer.files[0]); }}>
            <input type="file" accept="image/png,image/jpeg,image/webp" disabled={busy}
              onChange={(event) => uploadImage(event.target.files?.[0])} />
            <strong>{busy ? "Generating image…" : "Add a Snapchat-style caption to a photo"}</strong>
            <span>Choose a file or drag a PNG, JPEG, or WebP here, or pick a saved image below.</span>
          </label>
        )}
      </div>
    </section><section style={{ marginTop: 32 }}>
      <h2>Saved images</h2>
      <p>Choose an image to caption, or organize it by character.</p>
      {signedIn && <MediaPicker kind="image" label="Browse saved images" defaultOpen disabled={busy || storing} onSelect={(item) => {
        setError(""); setOriginal(null); setGeneratedCaption(undefined); setImageDescription(""); setImage(item.url);
        setSaveCharacter(item.assignedCharacterId || item.characterIds[0] || "");
      }} />}
    </section></>
  );
}
