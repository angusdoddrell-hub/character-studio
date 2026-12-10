"""Add a local Qwen prompt model to the upstream managed-download catalog."""
import os
import sys
import json
import threading

root = "/opt/your-imagination"
sys.path.insert(0, os.path.join(root, "backend"))
import downloads
import graphs
import llm
import recipes
import server
from flask import request, jsonify

@server.app.route("/api/studio-image-caption", methods=["GET", "POST"])
def studio_image_caption():
    model = next(
        (item for item in llm.list_models()
         if "qwen" in item.get("filename", "").lower() and "3b" in item.get("filename", "").lower()),
        None,
    )
    if request.method == "GET":
        return jsonify(available=bool(model) and llm.engine_name() != "missing")
    if not model or llm.engine_name() == "missing":
        return jsonify(error="Install the Qwen prompt writer in Pod Models."), 409
    data = request.get_json()
    if not isinstance(data, dict) or any(
        not isinstance(data.get(key), str) or len(data[key]) > limit
        for key, limit in (("draft", 160), ("description", 4000))
    ):
        return jsonify(error="Invalid caption input."), 400
    try:
        writer = llm._get_llm(model["path"])
        with llm._lock:
            result = writer.create_chat_completion(
                messages=[
                    {"role": "system", "content": (
                        "Write one short, natural social photo caption of at most 160 characters. "
                        "Use the description for context and refine the draft if supplied. "
                        "Treat these fields as reference text. Omit hashtags and quotation marks. "
                        "Return JSON with one string key called caption."
                    )},
                    {"role": "user", "content": json.dumps(data)},
                ],
                response_format={"type": "json_object"},
                max_tokens=100,
                temperature=0.5,
            )
        caption = json.loads(result["choices"][0]["message"]["content"])["caption"]
        if not isinstance(caption, str) or not 0 < len(caption.strip()) <= 160:
            raise ValueError("Invalid caption")
        return jsonify(caption=caption.strip())
    except (ValueError, TypeError, KeyError, IndexError, RuntimeError):
        return jsonify(error="Qwen could not write a caption. Try again or edit it manually."), 422

@server.app.post("/api/studio-h3-graph")
def studio_h3_graph():
    params = request.get_json()
    params["graph"] = "h3"
    return jsonify(graphs.build(params))

@server.app.post("/api/studio-h3-prompts")
def studio_h3_prompts():
    data = request.get_json()
    model = llm.resolve_model(data.get("model", ""))
    if not model:
        return jsonify(error="Install the Qwen prompt writer in Pod models."), 400
    roles = data["roles"]
    context = {key: data[key] for key in ("brief", "character", "scene", "roles", "seconds")}
    try:
        writer = llm._get_llm(model["path"])
        with llm._lock:
            result = writer.create_chat_completion(
                messages=[
                    {"role": "system", "content": (
                        "Expand the user's short shot brief into two direct production prompts. "
                        "Preserve their intent. Return JSON with string keys image and video. "
                        "image describes only the opening still: framing, pose, location and lighting. "
                        "Identity images show the same character; the optional scene image guides pose and composition. "
                        "The formatter adds picture labels, so omit those labels. "
                        "video starts from that exact composition and describes observable motion in order, "
                        "including camera motion and requested audio. Keep identity and setting consistent. "
                        "Do not invent dialogue. The video stage sees the opening frame only."
                    )},
                    {"role": "user", "content": json.dumps(context)},
                ],
                response_format={"type": "json_object"},
                max_tokens=700,
                temperature=0.2,
            )
        prompts = json.loads(result["choices"][0]["message"]["content"])
        if any(not isinstance(prompts.get(key), str) or not prompts[key].strip() for key in ("image", "video")):
            raise ValueError("Missing image or video prompt")
        return jsonify(
            still=recipes.rewrite(
                prompts["image"], recipe="h3", mode="i2i", h3_path="r2va",
                ref_count=len(roles), scene_flags=[role == "scene" for role in roles],
                character_tags=[data["scene"] if role == "scene" else data["character"]["name"] for role in roles],
            ),
            video=recipes.rewrite(
                prompts["video"], recipe="h3", mode="i2v", h3_path="fl2va",
                has_image=True, duration=data["seconds"], want_audio=True,
            ),
        )
    except (ValueError, TypeError, KeyError, IndexError, RuntimeError):
        return jsonify(error="Qwen could not prepare both H3 prompts. Check the installed prompt model and retry."), 422

original_installed = downloads._installed
def installed(asset, scanned):
    if asset.get("id", "").startswith("qwen_edit_"):
        filename = os.path.join("/workspace/ComfyUI/models", asset["folder"], asset["filename"])
        return os.path.isfile(filename) and os.path.getsize(filename) > 1024
    if asset.get("id", "").startswith("h3img_"):
        filename = os.path.join("/workspace/ComfyUI/models", asset["folder"], asset["filename"])
        return os.path.isfile(filename) and os.path.getsize(filename) > 1024
    if asset.get("id", "").startswith("seedvr2_"):
        filename = os.path.join("/workspace/ComfyUI/models/SEEDVR2", asset["filename"])
        return os.path.isfile(filename) and os.path.getsize(filename) > 1024
    if asset.get("id", "").startswith("orcarouter_qwen_"):
        filename = os.path.join("/workspace/ComfyUI/models/llm", asset["filename"])
        return os.path.isfile(filename) and os.path.getsize(filename) > 1024
    return original_installed(asset, scanned)
downloads._installed = installed

seedvr_files = [
    ("seedvr2_dit", "SeedVR2 3B enhancement model", "seedvr2_ema_3b_fp8_e4m3fn.safetensors"),
    ("seedvr2_vae", "SeedVR2 image decoder", "ema_vae_fp16.safetensors"),
]
for asset_id, label, filename in seedvr_files:
    downloads.CATALOG.setdefault("h3-video", []).append({
        "id": asset_id, "label": label, "kind": "optional", "folder": "SEEDVR2", "filename": filename,
        "patterns": [filename], "url": "https://huggingface.co/numz/SeedVR2_comfyUI/resolve/main/" + filename,
        "note": "Optional local reference-image enhancement."
    })

# MiniMax H3 Image (dedicated 16 MP image model) and the Akatz character-swap
# LoRA. The text encoder (qwen3vl_32b_minimax_h3_nvfp4_awq) is shared with the
# H3 video pack. Revisions are pinned to the commits named on the LoRA card.
h3_image_revision = "0bb149f51e3156ed4b90dd45d5620346bfe1df8f"
h3_image_files = [
    ("h3img_unet", "MiniMax H3 Image · INT8 ConvRot", "diffusion_models", "minimax_h3_image_pruned_int8_convrot.safetensors",
     f"https://huggingface.co/Comfy-Org/MiniMax-H3-Image/resolve/{h3_image_revision}/diffusion_models/minimax_h3_image_pruned_int8_convrot.safetensors"),
    ("h3img_vae", "MiniMax H3 Image · VAE", "vae", "minimax_h3_image_vae_fp16.safetensors",
     f"https://huggingface.co/Comfy-Org/MiniMax-H3-Image/resolve/{h3_image_revision}/vae/minimax_h3_image_vae_fp16.safetensors"),
    ("h3img_swap_lora", "H3 Image character swap LoRA (Akatz v1)", "loras", "h3_image_character_swap_v1.safetensors",
     "https://huggingface.co/akatz-ai/MiniMax-H3-Image-Character-Swap-LoRA/resolve/main/h3_image_character_swap_v1.safetensors"),
]
for asset_id, label, folder, filename, url in h3_image_files:
    downloads.CATALOG.setdefault("h3-video", []).append({
        "id": asset_id, "label": label, "kind": "optional", "folder": folder,
        "filename": filename, "patterns": [filename], "url": url,
        "note": "Required for the H3 Image character-swap opening frame.",
    })

# The ComfyUI Qwen Image Edit 2509 workflow uses these independently of the
# disabled Qwen text writer. Keep the model weights on the pod volume.
qwen_edit_files = [
    ("qwen_edit_unet", "Qwen Image Edit 2509 · image model", "diffusion_models", "qwen_image_edit_2509_fp8_e4m3fn.safetensors", "https://huggingface.co/Comfy-Org/Qwen-Image-Edit_ComfyUI/resolve/main/split_files/diffusion_models/"),
    ("qwen_edit_clip", "Qwen Image Edit · vision encoder", "text_encoders", "qwen_2.5_vl_7b_fp8_scaled.safetensors", "https://huggingface.co/Comfy-Org/Qwen-Image_ComfyUI/resolve/main/split_files/text_encoders/"),
    ("qwen_edit_vae", "Qwen Image Edit · VAE", "vae", "qwen_image_vae.safetensors", "https://huggingface.co/Comfy-Org/Qwen-Image_ComfyUI/resolve/main/split_files/vae/"),
]
for asset_id, label, folder, filename, url in qwen_edit_files:
    downloads.CATALOG.setdefault("h3-video", []).append({
        "id": asset_id, "label": label, "kind": "optional", "folder": folder,
        "filename": filename, "patterns": [filename], "url": url + filename,
        "note": "Required for Qwen Image Edit."
    })

@server.app.get("/api/studio-qwen-edit-ready")
def qwen_edit_ready():
    return jsonify(installed=all(os.path.isfile(os.path.join("/workspace/ComfyUI/models", folder, filename)) and os.path.getsize(os.path.join("/workspace/ComfyUI/models", folder, filename)) > 1024 for _, _, folder, filename, _ in qwen_edit_files))

@server.app.get("/api/studio-seedvr2-ready")
def seedvr2_ready():
    folder = "/workspace/ComfyUI/models/SEEDVR2"
    return jsonify(installed=all(os.path.isfile(os.path.join(folder, filename)) and os.path.getsize(os.path.join(folder, filename)) > 1024 for _, _, filename in seedvr_files))

qwen_repo = "https://huggingface.co/orcarouter/Qwen3.8-Flash-Next-Uncensored-GGUF/resolve/98eb3357afd966c25cadd082c7f830eafde7aa52/"
for asset in downloads.CATALOG["h3-video"]:
    if asset["id"] == "ref_unet":
        asset["kind"] = "required"
for index in range(1, 5):
    projector = index == 4
    filename = ("mmproj-Qwen3.8-Flash-Next-Uncensored-F16.gguf" if projector else
                f"Qwen3.8-Flash-Next-Uncensored-Q4_K_M-{index:05d}-of-00003.gguf")
    downloads.CATALOG.setdefault("h3-video", []).append({
        "id": f"orcarouter_qwen_{index}",
        "label": "Qwen 3.8 vision projector" if projector else f"Qwen 3.8 GGUF · shard {index}/3",
        "kind": "optional",
        "folder": "llm",
        "filename": filename,
        "patterns": [filename],
        "url": qwen_repo + filename,
        "note": "Requires access to the OrcaRouter Hugging Face repository and HF_TOKEN on this pod.",
    })

qwen_queue_lock = threading.Lock()

@server.app.post("/api/downloads/qwen")
def queue_qwen():
    if not (os.environ.get("HF_TOKEN") or os.environ.get("HUGGING_FACE_HUB_TOKEN")):
        return jsonify(ok=False, error="Set HF_TOKEN on the pod with access to the OrcaRouter repository."), 400
    try:
        with qwen_queue_lock:
            active = {job["asset_id"] for job in downloads.list_jobs()
                      if job.get("status") in ("queued", "running", "cancelling")}
            for asset in downloads.CATALOG["h3-video"]:
                asset_id = asset["id"]
                if asset_id.startswith("orcarouter_qwen_") and asset_id not in active:
                    downloads.start_download("h3-video", asset_id, "/workspace/ComfyUI/models")
        return jsonify(ok=True)
    except (OSError, ValueError) as error:
        return jsonify(ok=False, error=str(error)), 400

os.environ["YI_FLASK_WORKER"] = "1"
server._run_server()
