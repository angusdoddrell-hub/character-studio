import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { readFile, readdir, writeFile, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { validateGraph } from "../worker/workflows.mjs";
import { pushToPod } from "../worker/pod-client.mjs";
const image = process.argv[2] || "angusdoddrell1/character-studio-runpod:1.2.2",
  name = "studio-smoke-" + randomBytes(4).toString("hex");
const password = randomBytes(24).toString("hex");
process.env.COMFYUI_PASSWORD = password;
const run = (args, input) =>
  execFileSync("docker", args, {
    encoding: "utf8",
    input,
    maxBuffer: 8 * 1024 * 1024,
    env: { ...process.env, COMFYUI_PASSWORD: password },
  }).trim();
const temp = await mkdtemp(path.join(os.tmpdir(), "studio-smoke-"));
try {
  run([
    "run",
    "-d",
    "--name",
    name,
    "-e",
    "COMFYUI_PASSWORD",
    "-e",
    "STUDIO_SMOKE_TEST=1",
    "-p",
    "127.0.0.1::8188",
    image,
  ]);
  const mapping = run(["port", name, "8188/tcp"]);
  const base = "http://" + mapping.split("\n")[0];
  process.env.COMFY_URL = base;
  let ready = false;
  for (let n = 0; n < 120; n++) {
    try {
      const r = await fetch(base + "/healthz", {
        signal: AbortSignal.timeout(3000),
      });
      if (r.ok) {
        ready = true;
        break;
      }
    } catch {}
    await sleep(2000);
  }
  if (!ready) {
    console.error(run(["logs", "--tail", "80", name]));
    throw Error("Container did not become healthy");
  }
  const unauth = await fetch(base + "/object_info");
  if (unauth.status !== 401) throw Error("ComfyUI must require authentication");
  const headers = {
    Authorization:
      "Basic " + Buffer.from("studio:" + password).toString("base64"),
  };
  // Filename discovery should match the image manifest, even on a machine without model weights.
  run(
    ["exec", "-i", "-w", "/workspace/ComfyUI", name, "python", "-"],
    `
import json
from pathlib import Path
from PIL import Image
for manifest in ("models.lock.json", "extension-models.lock.json"):
    for m in json.loads((Path('/opt/studio/runpod') / manifest).read_text()):
        file = Path('models') / m['directory'] / m['name']
        file.parent.mkdir(exist_ok=True, parents=True)
        file.touch()
for filename in ("reference.png", "last-frame.png"):
    Image.new('RGB', (64, 64)).save(Path('input') / filename)
`,
  );
  run([
    "exec",
    "-w",
    "/workspace/ComfyUI",
    name,
    "ffmpeg",
    "-loglevel",
    "error",
    "-f",
    "lavfi",
    "-i",
    "color=s=64x64:r=24",
    "-frames:v",
    "5",
    "input/motion.mp4",
  ]);
  const response = await fetch(base + "/object_info", { headers });
  if (!response.ok) throw Error("Authenticated ComfyUI unavailable");
  const info = await response.json();
  const logs = spawnSync("docker", ["logs", name], {
    encoding: "utf8",
    maxBuffer: 8 * 1024 * 1024,
  });
  if (logs.status !== 0) throw Error("Could not inspect container logs");
  const schemaErrors = (logs.stdout + logs.stderr)
    .split("\n")
    .filter((line) =>
      line.includes("An error occurred while retrieving information"),
    );
  if (schemaErrors.length) throw Error(schemaErrors.join("\n"));
  const workflows = {};
  for (const file of (await readdir("public/workflows")).filter((file) =>
    file.endsWith(".api.json"),
  )) {
    const graph = JSON.parse(
      await readFile(path.join("public/workflows", file), "utf8"),
    );
    validateGraph(graph, info);
    workflows[file] = graph;
  }
  // Use ComfyUI's own type and input validation without queuing a render.
  run(
    [
      "exec",
      "-i",
      "-w",
      "/workspace/ComfyUI",
      name,
      "python",
      "-c",
      `
import asyncio, json, sys
import ctypes
from pathlib import Path
import onnxruntime
import torch
from main import nodes, execution, server
if "CUDAExecutionProvider" not in onnxruntime.get_available_providers():
    raise RuntimeError("ONNX Runtime CUDA provider is unavailable")
provider = Path(onnxruntime.__file__).parent / "capi" / "libonnxruntime_providers_cuda.so"
ctypes.CDLL(str(provider), mode=ctypes.RTLD_GLOBAL)
async def check():
    instance = server.PromptServer(asyncio.get_running_loop())
    await nodes.init_extra_nodes()
    for label, graph in json.load(sys.stdin).items():
        valid, error, _, node_errors = await execution.validate_prompt(label, graph, None)
        if not valid or node_errors:
            raise RuntimeError(f"{label}: {error} {node_errors}")
asyncio.run(check())
`,
      "--cpu",
    ],
    JSON.stringify(workflows),
  );
  const header = Buffer.from(
    JSON.stringify({
      weight: { dtype: "F32", shape: [1], data_offsets: [0, 4] },
    }),
  );
  const prefix = Buffer.alloc(8);
  prefix.writeBigUInt64LE(BigInt(header.length));
  const file = path.join(temp, "sample.safetensors");
  await writeFile(file, Buffer.concat([prefix, header, Buffer.alloc(4)]));
  const uploaded = await pushToPod(base, file, "lora");
  if ((await pushToPod(base, file, "lora")) !== uploaded)
    throw Error("Pod cache mismatch");
  console.log(
    `PASS: authenticated port 8188, ONNX Runtime CUDA provider dependencies, clean schema listing, ${Object.keys(workflows).length} workflows verified by ComfyUI, LoRA upload and cache. CPU only, using model filename fixtures.`,
  );
} finally {
  try {
    run(["rm", "-fv", name]);
  } catch {}
  await rm(temp, { recursive: true, force: true });
}
