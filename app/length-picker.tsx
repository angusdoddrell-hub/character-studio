import { clipPlan } from "../worker/presets.mjs";
export default function LengthPicker({
  duration,
  start = 0,
  value,
  onChange,
}: {
  duration?: number;
  start?: number;
  value: string;
  onChange: (value: string) => void;
}) {
  const known =
    duration !== undefined && Number.isFinite(duration) && duration > 0;
  const frames = known
    ? Math.max(0, Math.ceil((duration - start) * 24 - 1e-6))
    : 0;
  const { total, count } = clipPlan(frames, value);
  const seconds = total / 24;
  return (
    <div className="length-picker">
      <label>
        Render length
        <select
          name="length_mode"
          value={value}
          onChange={(e) => onChange(e.target.value)}
        >
          <option value="windowed">Recommended · up to 10 seconds</option>
          <option value="check">Test · first 2 seconds</option>
          <option value="full">Entire remaining template</option>
        </select>
      </label>
      <p className="render-estimate" role="status">
        {known
          ? frames > 0
            ? seconds.toFixed(1) +
              " seconds · 24 fps · " +
              count +
              (count === 1 ? " GPU pass" : " GPU passes")
            : "Choose a start time before the end of the clip."
          : value === "full" || value === "windowed"
            ? "Uses short passes to manage GPU memory."
            : value === "check"
              ? "Uses the same quality and seed for a short test."
              : "Select a render length."}
      </p>
    </div>
  );
}
