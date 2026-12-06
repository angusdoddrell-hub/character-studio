"use client";
import { useRef, useState, type TextareaHTMLAttributes } from "react";
type Props = TextareaHTMLAttributes<HTMLTextAreaElement> & {
  label: string;
  name: "template_prompt" | "scene" | "special_actions";
  onApply?: (value: string) => void;
};
export default function PromptField({ label, onApply, ...props }: Props) {
  const field = useRef<HTMLTextAreaElement>(null);
  const [busy, setBusy] = useState(false);
  const [suggestion, setSuggestion] = useState("");
  const [error, setError] = useState("");
  async function suggest() {
    if (!field.current || busy) return;
    const form = field.current.form;
    const settings = form && new FormData(form);
    const mode = settings?.get("mode") || settings?.get("preset") || "animate";
    setBusy(true);
    setError("");
    setSuggestion("");
    try {
      const response = await fetch("/api/prompts/suggest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          field: props.name,
          draft: field.current.value,
          mode: mode === "animate" ? "animate" : "remix",
        }),
      });
      const result = await response.json();
      if (!response.ok) throw Error(result.error || "Suggestion failed.");
      setSuggestion(result.suggestion);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Suggestion failed.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="prompt-field">
      <label>
        {label}
        <textarea {...props} ref={field} />
      </label>
      <button
        type="button"
        className="secondary suggest-button"
        disabled={busy || props.disabled}
        onClick={suggest}
      >
        {busy ? "Writing suggestion…" : "Suggest direction"}
      </button>
      <div aria-live="polite">
        {error && <p role="alert">{error}</p>}
        {suggestion && (
          <div className="suggestion-result">
            <p>{suggestion}</p>
            <button
              type="button"
              onClick={() => {
                if (!field.current) return;
                if (onApply) onApply(suggestion);
                else field.current.value = suggestion;
                setSuggestion("");
                field.current.focus();
              }}
            >
              Use suggestion
            </button>{" "}
            <button
              type="button"
              className="secondary"
              onClick={() => setSuggestion("")}
            >
              Dismiss
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
