// Maintainer utility: refresh immutable model revisions and LFS checksums.
import { readFile, writeFile } from "node:fs/promises";
import { MODELS } from "../worker/workflows.mjs";
const wanted = new Set(Object.values(MODELS));
const models = new Map();
for (const file of ["fun", "animate"]) {
  const source = JSON.parse(await readFile(`research/${file}.json`, "utf8"));
  function visit(x) {
    if (!x || typeof x !== "object") return;
    for (const model of x.properties?.models || [])
      if (wanted.has(model.name)) models.set(model.name, model);
    Object.values(x).forEach((v) => {
      if (typeof v === "object") visit(v);
    });
  }
  visit(source);
}
const extra = [
  {
    name: MODELS.relight,
    url: "https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged/resolve/main/split_files/loras/" + MODELS.relight,
    directory: "loras",
  },
  {
    name: "yolox_l.onnx",
    url: "https://huggingface.co/yzd-v/DWPose/resolve/main/yolox_l.onnx",
    directory: "../custom_nodes/comfyui_controlnet_aux/ckpts/yzd-v/DWPose",
  },
  {
    name: "dw-ll_ucoco_384_bs5.torchscript.pt",
    url: "https://huggingface.co/hr16/DWPose-TorchScript-BatchSize5/resolve/main/dw-ll_ucoco_384_bs5.torchscript.pt",
    directory:
      "../custom_nodes/comfyui_controlnet_aux/ckpts/hr16/DWPose-TorchScript-BatchSize5",
  },
];
const output = [];
for (const model of [...models.values(), ...extra]) {
  const match = model.url.match(/huggingface.co\/(.+?)\/resolve\/main\/(.+)/);
  const repo = match[1],
    file = match[2];
  const response = await fetch(
    `https://huggingface.co/api/models/${repo}?blobs=true`,
  );
  if (!response.ok) throw new Error(`Cannot resolve ${repo}`);
  const info = await response.json();
  const url = `https://huggingface.co/${repo}/resolve/${info.sha}/${file}`;
  const sha256 = info.siblings.find((s) => s.rfilename === file)?.lfs?.sha256;
  if (!sha256 || !/^[a-f0-9]{64}$/.test(sha256))
    throw new Error(`Missing LFS checksum for ${model.name}`);
  output.push({ ...model, url, sha256 });
}
await writeFile(
  "runpod/models.lock.json",
  JSON.stringify(output, null, 2) + "\n",
);
const revisions = {};
for (const [name, repo] of [
  ["comfy", "Comfy-Org/ComfyUI"],
  ["aux", "Fannovel16/comfyui_controlnet_aux"],
]) {
  const r = await fetch(
    `https://api.github.com/repos/${repo}/commits/${name === "comfy" ? "v0.3.75" : "main"}`,
  );
  if (!r.ok) throw new Error("GitHub revision lookup failed");
  revisions[name] = (await r.json()).sha;
}
await writeFile(
  "runpod/revisions.json",
  JSON.stringify(revisions, null, 2) + "\n",
);
console.log(`Locked ${output.length} required models and two source revisions`);
