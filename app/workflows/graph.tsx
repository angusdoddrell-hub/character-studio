"use client";
import { useRef, useState } from "react";
export type Graph = Record<
  string,
  {
    class_type: string;
    inputs: Record<string, string | number | boolean | [string, number]>;
  }
>;
const descriptions: Record<string, [string, string]> = {
  CLIPLoader: [
    "Text encoder",
    "Loads Wan’s text encoder so the model can interpret the render prompts.",
  ],
  VAELoader: [
    "Video autoencoder",
    "Loads the model that converts between pixels and compressed video latents.",
  ],
  CLIPTextEncode: [
    "Encode prompt",
    "Converts the supplied text into conditioning for the sampler.",
  ],
  LoadImage: [
    "Reference image",
    "Reads an image used for identity or as a continuation frame.",
  ],
  LoadVideo: [
    "Driving clip",
    "Reads the prepared section of the motion template.",
  ],
  GetVideoComponents: [
    "Extract frames",
    "Separates the driving clip into frames for motion analysis.",
  ],
  ImageFromBatch: [
    "Select frames",
    "Selects a frame range and aligns it with the current render window.",
  ],
  OnnxDetectionModelLoader: [
    "Pose detectors",
    "Loads the person and pose detectors used for motion tracking.",
  ],
  PoseAndFaceDetection: [
    "Track performer",
    "Finds the performer, body landmarks and facial movement in the driving clip.",
  ],
  DrawViTPose: [
    "Draw pose guide",
    "Draws the tracked skeleton for each frame.",
  ],
  DownloadAndLoadSAM2Model: [
    "Segmentation model",
    "Loads SAM 2 for tracking the performer’s silhouette.",
  ],
  Sam2Segmentation: [
    "Track silhouette",
    "Builds a mask of the performer across the driving frames.",
  ],
  GrowMaskWithBlur: [
    "Soften mask edges",
    "Expands the mask and softens its edge for blending.",
  ],
  BlockifyMask: [
    "Prepare model mask",
    "Converts the silhouette into a coarse mask for Wan’s replacement conditioning.",
  ],
  DrawMaskOnImage: [
    "Prepare background",
    "Blacks out the performer to give Wan a background reference.",
  ],
  CLIPVisionLoader: [
    "Vision encoder",
    "Loads the encoder for character reference features.",
  ],
  CLIPVisionEncode: [
    "Encode character",
    "Extracts visual features from the character reference.",
  ],
  WanAnimateToVideo: [
    "Condition replacement",
    "Combines identity, expression, pose, masks and background into replacement conditioning.",
  ],
  UNETLoader: [
    "Load video model",
    "Loads the diffusion weights for this sampling stage.",
  ],
  LoraLoaderModelOnly: [
    "Apply LoRA",
    "Applies this adapter at the displayed weight to the incoming model. The next node receives the modified model.",
  ],
  ModelSamplingSD3: [
    "Sampling schedule",
    "Sets the flow-model shift used by the sampler.",
  ],
  KSampler: [
    "Generate frames",
    "Denoises a video latent using the model, conditioning, seed and sampling settings.",
  ],
  KSamplerAdvanced: [
    "Denoise stage",
    "Processes the selected range of sampling steps. Remix hands its high-noise result to the low-noise model.",
  ],
  TrimVideoLatent: [
    "Trim reference latent",
    "Removes the extra latent frames used for reference conditioning.",
  ],
  VAEDecode: [
    "Decode pixels",
    "Converts the generated latent sequence into visible frames.",
  ],
  ImageCompositeMasked: [
    "Restore the scene",
    "Blends the generated performer into the template frames using the softened mask.",
  ],
  CreateVideo: [
    "Assemble video",
    "Packs the frames into a video at the configured frame rate.",
  ],
  StudioFastSaveVideo: [
    "Save MP4",
    "Encodes the result on the pod for the studio to retrieve.",
  ],
  DWPreprocessor: [
    "Extract poses",
    "Detects body and hand poses in the original footage.",
  ],
  StudioRelaxPose: [
    "Loosen upper body",
    "Reduces upper-body guidance so a prompt can change the gesture.",
  ],
  Wan22FunControlToVideo: [
    "Condition remix",
    "Uses the character image and structural motion guide to condition both sampling stages.",
  ],
  Wan22ImageToVideoLatent: [
    "Anchor continuation",
    "Encodes the last rendered frame as the starting point for five new seconds of motion.",
  ],
};
function title(node: Graph[string]) {
  if (node.class_type === "LoraLoaderModelOnly")
    return String(node.inputs.lora_name).replace(/\.safetensors$/i, "");
  return descriptions[node.class_type]?.[0] || node.class_type;
}
export default function NodeGraph({ graph }: { graph: Graph }) {
  const [chosen, setChosen] = useState("1"),
    [zoom, setZoom] = useState(0.8);
  const view = useRef<HTMLDivElement>(null);
  const selected = graph[chosen] ? chosen : Object.keys(graph)[0],
    node = graph[selected];
  const depths = new Map<string, number>(),
    rows = new Map<number, number>(),
    locations = new Map<string, { x: number; y: number }>();
  function depth(id: string): number {
    if (depths.has(id)) return depths.get(id)!;
    const refs = Object.values(graph[id].inputs).filter(
      (v): v is [string, number] => Array.isArray(v),
    );
    const d = refs.length
      ? 1 + Math.max(...refs.map(([src]) => depth(String(src))))
      : 0;
    depths.set(id, d);
    return d;
  }
  const entries = Object.entries(graph);
  for (const [id] of entries) {
    const d = depth(id),
      row = rows.get(d) || 0;
    locations.set(id, { x: 24 + d * 228, y: 24 + row * 78 });
    rows.set(d, row + 1);
  }
  const width = 48 + Math.max(...depths.values()) * 228 + 184,
    height = 32 + Math.max(...rows.values()) * 78;
  const edges = entries.flatMap(([dest, n]) =>
    Object.entries(n.inputs).flatMap(([port, value]) =>
      Array.isArray(value)
        ? [{ src: String(value[0]), slot: value[1], dest, port }]
        : [],
    ),
  );
  function choose(id: string, move = true) {
    setChosen(id);
    if (move && view.current) {
      const p = locations.get(id)!;
      view.current.scrollTo({
        left: (p.x + 92) * zoom - view.current.clientWidth / 2,
        top: (p.y + 28) * zoom - view.current.clientHeight / 2,
        behavior: "smooth",
      });
    }
  }
  return (
    <section className="wf-panel">
      <div className="wf-toolbar">
        <h2>Node graph</h2>
        <div className="wf-zoom">
          <button
            aria-label="Zoom out"
            disabled={zoom <= 0.4}
            onClick={() => setZoom(Math.max(0.4, zoom - 0.2))}
          >
            −
          </button>
          <span>{Math.round(zoom * 100)}%</span>
          <button
            aria-label="Zoom in"
            disabled={zoom >= 1.6}
            onClick={() => setZoom(Math.min(1.6, zoom + 0.2))}
          >
            +
          </button>
        </div>
      </div>
      <div
        className="wf-map"
        ref={view}
        tabIndex={0}
        aria-label="Scrollable workflow graph"
      >
        <div
          style={{
            width: width * zoom,
            height: height * zoom,
            position: "relative",
          }}
        >
          <div
            className="wf-plane"
            style={{ width, height, transform: "scale(" + zoom + ")" }}
          >
            <svg width={width} height={height} aria-hidden="true">
              {edges.map((e) => {
                const a = locations.get(e.src)!,
                  b = locations.get(e.dest)!,
                  x = a.x + 184,
                  y = a.y + 27,
                  end = b.y + 27,
                  mid = (x + b.x) / 2;
                return (
                  <path
                    key={e.dest + e.port}
                    className={
                      e.src === selected || e.dest === selected ? "lit" : ""
                    }
                    d={["M", x, y, "C", mid, y, mid, end, b.x, end].join(" ")}
                  />
                );
              })}
            </svg>
            {entries.map(([id, n]) => {
              const p = locations.get(id)!;
              return (
                <button
                  key={id}
                  className={"wf-node" + (id === selected ? " selected" : "")}
                  style={{ left: p.x, top: p.y }}
                  title={title(n)}
                  aria-pressed={id === selected}
                  onClick={() => choose(id, false)}
                >
                  <small>
                    {id} · {n.class_type}
                  </small>
                  <strong>{title(n)}</strong>
                </button>
              );
            })}
          </div>
        </div>
      </div>
      <div className="wf-inspector">
        <label>
          Inspect node
          <select value={selected} onChange={(e) => choose(e.target.value)}>
            {entries.map(([id, n]) => (
              <option key={id} value={id}>
                {id} · {title(n)}
              </option>
            ))}
          </select>
        </label>
        <p>{descriptions[node.class_type]?.[1]}</p>
        <dl>
          {Object.entries(node.inputs).map(([port, v]) => (
            <div key={port}>
              <dt>{port}</dt>
              <dd>
                {Array.isArray(v) ? (
                  <button onClick={() => choose(String(v[0]))}>
                    ← {v[0]} · {title(graph[v[0]])} (output {v[1]})
                  </button>
                ) : (
                  String(v)
                )}
              </dd>
            </div>
          ))}
        </dl>
        <h3>Feeds into</h3>
        <div className="wf-outputs">
          {edges
            .filter((e) => e.src === selected)
            .map((e) => (
              <button key={e.dest + e.port} onClick={() => choose(e.dest)}>
                {e.dest} · {title(graph[e.dest])} → {e.port}
              </button>
            ))}
          {!edges.some((e) => e.src === selected) && (
            <span>Final workflow output</span>
          )}
        </div>
      </div>
    </section>
  );
}
