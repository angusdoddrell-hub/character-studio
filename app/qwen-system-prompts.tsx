"use client";

import { useEffect, useState } from "react";

type Prompt = { id: string; label: string; text: string; defaultText: string };

export default function QwenSystemPrompts({ provider = "qwen" }: { provider?: "qwen" | "deepseek" }) {
  const [prompts, setPrompts] = useState<Prompt[]>([]);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    void fetch(`/api/prompts/${provider}`, { cache: "no-store", signal: controller.signal }).then(async (response) => {
      if (!response.ok) throw Error("Could not load Qwen system prompts.");
      const data = await response.json();
      if (!controller.signal.aborted) setPrompts(data.prompts);
    }).catch((error) => { if (!controller.signal.aborted) setNotice(error.message); });
    return () => controller.abort();
  }, [provider]);

  async function save(prompt: Prompt, reset = false) {
    setBusy(prompt.id);
    setNotice("");
    try {
      const response = await fetch(`/api/prompts/${provider}`, {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ purpose: prompt.id, text: reset ? null : drafts[prompt.id] ?? prompt.text }),
      });
      const data = await response.json();
      if (!response.ok) throw Error(data.error || "Could not save system prompt.");
      setPrompts(data.prompts);
      setDrafts((current) => { const next = { ...current }; delete next[prompt.id]; return next; });
      setNotice(reset ? "Default prompt restored." : "System prompt saved for the next request.");
    } catch (error) {
      setNotice((error as Error).message);
    } finally {
      setBusy("");
    }
  }

  return <section className="settings-panel">
    <h2>{provider === "qwen" ? "Qwen" : "DeepSeek"} prompts</h2>
    {prompts.map((prompt) => <details key={prompt.id}>
      <summary>{prompt.label}</summary>
      <label className="qwen-system-field">{prompt.label} system prompt
        <textarea rows={5} maxLength={6000} value={drafts[prompt.id] ?? prompt.text}
          onChange={(event) => setDrafts((current) => ({ ...current, [prompt.id]: event.target.value }))}
          disabled={busy === prompt.id} />
      </label>
      <div className="profile-actions">
        <button type="button" disabled={Boolean(busy) || !drafts[prompt.id]?.trim() || drafts[prompt.id] === prompt.text} onClick={() => void save(prompt)}>Save prompt</button>
        <button type="button" className="secondary" disabled={Boolean(busy) || (prompt.text === prompt.defaultText && drafts[prompt.id] === undefined)} onClick={() => void save(prompt, true)}>Restore default</button>
      </div>
    </details>)}
    {notice && <p role="status">{notice}</p>}
  </section>;
}
