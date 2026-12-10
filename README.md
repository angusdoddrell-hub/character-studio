# Character Studio

A private character video studio. **No Supabase account or migrations are required.**

## What runs where

- The website runs on your always-on server.
- A local SQLite database stores your login, characters, uploads metadata, jobs and video gallery metadata in `data/studio.db`.
- Character images, motion clips, LoRAs and finished videos stay on your server under `data/media`.
- The local Docker coordinator processes profiles/imports and sends only needed inputs to the GPU pod.
- DeepSeek creates structured character profiles. Video prompts are assembled locally from saved character details and template settings. Its API key stays on your server.
- The Image generator menu uses your OpenAI API key to create character references. Generated images are only stored when you choose to save them, which queues a DeepSeek profile.
- RunPod runs ComfyUI and the video models. It receives files from the coordinator using authenticated resumable transfers and sends results back.

Back up the whole `data` folder. Keep `.env.local` private.

## H3 Image character swap (default first frame)

**Generations → First-frame workflow → H3 Image character swap** edits the scene image directly with the dedicated MiniMax H3 Image model and the Akatz character-swap LoRA: the scene is `<Picture 1>` and the first identity reference is `<Picture 2>`. It takes about 25 seconds on an RTX 6000 Ada, uses 6 steps (CFG 1, euler/simple), and renders at about 1 MP (standard still resolution) or 2 MP (high). The scene's own outfit is kept unless your direction mentions clothing. It needs a scene image. The older replacement and original Ref2VA workflows remain available.

Install three files from **Settings → Pod models → H3 Image · character swap** (about 22 GB; **Download all** fetches every missing model): the H3 Image INT8 ConvRot model, its VAE, and the swap LoRA. The workflow also uses the H3 Qwen3-VL text encoder from the H3 pack. These buttons need the pod image `angusdoddrell1/character-studio-runpod:h3-image-swap-r1` (build it with `docker build -f runpod/Dockerfile.h3-image-swap -t angusdoddrell1/character-studio-runpod:h3-image-swap-r1 .`, push it, then set it as the pod's container image). Until then, download the same files into `/workspace/ComfyUI/models` with `curl -L -C - -o`. Pods need ComfyUI 0.45 or newer.

First-frame LoRAs from the library are applied to this workflow only when their name starts with `[H3 Image]`, because Ref2VA adapters are not compatible with H3 Image. The MiniMax H3 Image community licence applies to these models.

## Generation settings

The Generation and Cinema tabs show only what you normally change: character, scene, shot direction, a **Render quality** slider and the clip length. Everything else is under **Advanced options**.

Render quality has six steps, all 9:16: Draft (288 × 512), Low (384 × 672), Medium (448 × 800), Good (512 × 896), **High (576 × 1024, the default)** and Max (704 × 1248). Every step above Draft also gets a full 2 MP first frame, so a lower step only lowers the video resolution and the opening frame stays sharp. Draft keeps a 1 MP first frame for fast tests. Advanced options hold the first-frame resolution override, character reference choice and limit, seed, first-frame workflow, phone finish and identity details. The recommended defaults are the H3 Image swap with phone finish on.

LoRAs are one panel per stage (Opening frame, Video). Each LoRA is a card with a name picker, a weight slider with a number box, an on/off switch and a remove button; each stage has its own master switch.

Other changes: the **Library** tab lists every finished video and first frame, filterable by character, with a Post button that adds an item to the character's Instagram-style grid on the Characters tab. The Images tab is now **Captions**, with the caption-band editor first. DeepSeek prompts are tuned for the API (temperature 1.0 for extraction, 1.3 for creative writing, one retry on blank JSON); Qwen controls are gone from the prompts page and the caption editors.

## Cinema storyboard

The Cinema tab is a storyboard timeline: each shot is a block whose width is its length, showing the scene image (or the generated opening frame once it exists). Drag a block to reorder, drag its right edge to resize it (2 to 15 seconds, or use the arrow keys on the edge), and use the buttons on a block to approve or remake its frame, duplicate or remove it. Zoom changes the timeline scale. The panel under the timeline edits the selected shot. Each shot has a scene (a saved scene, or a custom one you describe), an outfit, what happens, a length (2 to 15 seconds, 10 by default) and optional sound. Shots can be reordered, and up to 12 make a film. Every opening frame is made with the H3 Image swap (no scene image: a new photo from your location text), with phone finish on.

1. **Make opening frames** renders one frame per shot. Review them on the storyboard, press ↻ to remake one, and ✓ to mark it approved. Editing a shot's scene, location or outfit marks its frame "Outdated".
2. **Render film** renders the videos from the frames shown (making any missing or outdated frame first) and joins them with hard cuts. **Make frames and render film** does both in one click. The film is saved to the Library.

**Idea box (AI director).** Type a short idea, optionally pick a length, and press **Plan my film**. DeepSeek expands it into a title, a treatment and a shot list: for each shot it picks one of your saved scenes or writes a custom location, and writes the outfit, camera set-up, action, sound and length. It only suggests: nothing renders until you press a render button, and every field stays editable. **Revise plan** applies a note to the whole plan, and **Rewrite this shot** redoes one shot. The planner prompt and the candid phone-footage style are editable on the AI prompts page (Cinema planner).

All frames are rendered before any video, so each model loads once. Shots longer than 10 seconds have not been tested on the pod yet.

**Studio LoRAs** (LoRA library tab) are defaults applied to every opening frame and video, such as a realism LoRA. A LoRA saved on a scene, or chosen for a shot, overrides the default weight for the same file and stage. Each job allows eight LoRAs in total. Opening-frame LoRAs only reach the swap when their name starts with [H3 Image].

## Locations

The **Locations** tab holds places you want to reuse as backgrounds (her flat, a café). Each has a few photos and a description, and **Write from the photo** has DeepSeek describe it. Locations are always optional. A background photo can be set three ways, most specific first: per shot (the *Background* select in the shot editor), for the whole film (*Location for the whole film* beside the idea), or as a scene's *Default location* in the Scene library. With none set, DeepSeek describes the place for each shot as before. The photo is sent to H3 Image as an extra picture (the third for scene swaps, the second for new photos), and changing a background marks affected frames as outdated. Photos of one location rotate across shots so the angle varies. The H3 behaviour with a third picture has not been tried on a real pod yet.

## Cinema and reference enhancement

Use **Characters** to label reference images as front, back, portrait, side or three-quarter, and mark a preferred image for each view. Generation and Cinema offer front/back, four-view and all-reference presets; you can also select individual images. When a view is missing, the studio falls back to the original character image and shows a warning. H3's reference limit still applies.

In **Cinema**, select or add a timeline shot to edit its duration, scene, clothing and special instructions. Shots are joined with hard cuts. For shots with special instructions or clothing overrides, DeepSeek resolves those changes against the overall and scene directions before rendering; a DeepSeek failure stops the shot rather than silently ignoring the instructions. The resolved directions are visible with the completed shots.

The **Enhance** page uses SeedVR2 on the pod and keeps the original image. It requires the separate SeedVR2 pod image and the optional SeedVR2 model files downloaded through Settings → Pod Models. It does not require the H3 models merely to enhance an image. Enhancement may invent or alter details, so compare the output before using it as a reference.

The **Images** page can edit a saved or uploaded image with Qwen Image Edit 2509 on the pod. Describe the change, then optionally assign the result to a character and label its view. A side or back view is a generated interpretation, so check the face and clothing before use. The original stays saved. Install all three Qwen Image Edit files from Settings → Pod Models; these are separate from the disabled Qwen text writer. The workflow follows the non-Lightning path in [ComfyUI's official Qwen Image Edit 2509 template](https://github.com/Comfy-Org/workflow_templates/blob/main/templates/image_qwen_image_edit_2509.json).

To build the additional pod image locally (weights are downloaded separately):

```powershell
docker build -f runpod/Dockerfile.seedvr2 -t angusdoddrell1/character-studio-runpod:h3-image-edit-r2 .
```

The image must be published to your registry before a RunPod can pull it. Use the same port, password and `/workspace` volume settings as the existing H3 image. A first GPU test is still needed to verify the node and model combination on your pod.

## Qwen on the H3 pod

Qwen is disabled by default. For the standard setup use `angusdoddrell1/character-studio-runpod:h3-cu130-r1`, expose HTTP port 8188, and set `COMFYUI_PASSWORD`. The CUDA 13 image needs a compatible NVIDIA driver (580 or newer); run a short test before relying on it. Existing Qwen weights are left untouched on the volume. The instructions below describe the older optional Qwen setup; enabling it on the new image also requires `STUDIO_ENABLE_QWEN=1` on both the pod and the studio server.

The H3 Dockerfile bundles the llama.cpp runtime. The OrcaRouter Qwen weights download separately to the pod's persistent volume.

1. Deploy `angusdoddrell1/character-studio-runpod:h3-qwen-r5` with HTTP port **8188** and `COMFYUI_PASSWORD`. Keep the persistent volume mounted at `/workspace` and allow about **120 GB** for Qwen in addition to the H3 models. The bundled runner uses pod CPU and system RAM for Qwen, so size CPU memory for the model and ComfyUI together.
2. Request access to [the OrcaRouter GGUF repository](https://huggingface.co/orcarouter/Qwen3.8-Flash-Next-Uncensored-GGUF) and add a Hugging Face read token as `HF_TOKEN` in the RunPod environment.
3. Save the **Pod ID** and password in **Settings**. Under **Pod Models → OrcaRouter Qwen 3.8 Flash Next**, click **Queue Qwen download**. All three Q4_K_M shards and the vision projector are queued together. The pod starts Qwen automatically once all four files are present.
4. Open **AI prompts** to edit Qwen's caption, image, video, and profile system prompts. The studio uses the exact OrcaRouter model when it is ready and DeepSeek as a fallback. Standalone image rendering continues through OpenAI, and video rendering runs on ComfyUI.

## Fast setup without a GPU

1. Install Node 24 and Docker Desktop (Linux containers). Open PowerShell in this project folder.
2. Make your settings file:
   ```powershell
   Copy-Item .env.example .env.local
   notepad .env.local
   ```
3. Set `STUDIO_PASSWORD` to a unique password of at least 16 characters. The first time you sign in, enter an email address and that same password; the local account is created automatically. This is a single private account.
4. Create an API key at https://platform.deepseek.com/ and set `DEEPSEEK_API_KEY`. Character/profile generation needs this service. It is not included in the RunPod image.
5. To generate character reference images from a prompt, add an OpenAI API key in **Settings**. OpenAI charges for image generation. The server frames the prompt to preserve its intent while following safety requirements; this does not override OpenAI's safety checks or guarantee acceptance.
6. Leave `COMFY_URL=` blank until the pod is deployed. Keep the other local storage defaults.
7. Install/build/start:
   ```powershell
   corepack enable
   corepack prepare pnpm@11.25.0 --activate
   pnpm install --frozen-lockfile
   pnpm preflight
   pnpm build
   pnpm start
   ```
   Keep the PowerShell window running the website open. It listens on 0.0.0.0:3000.
7. In another PowerShell window run:
   ```powershell
   pnpm cpu:start
   pnpm cpu:logs
   ```
   `pnpm cpu:logs` is an optional convenience; alternatively use `docker compose -f compose.cpu.yml logs -f`. The CPU worker runs in the background as a Docker service.
8. Open the website, sign in with your studio password, and try creating a character profile. Do this before paying for a GPU.

The local database and media folder are created automatically. No external database, account, SQL, cloud file storage or Supabase keys are needed.

## RunPod setup

Version 1.2.2 pins ONNX Runtime to the CUDA 12-compatible build required by the pod's CUDA 12.8 runtime. The previous unpinned dependency selected a CUDA 13 build and logged a missing `libcublasLt.so.13`. If you see that error, rebuild and publish the updated image before updating the pod:

```powershell
.\scripts\prepare-runpod.ps1
docker login
docker push angusdoddrell1/character-studio-runpod:1.2.2
```

Then use `angusdoddrell1/character-studio-runpod:1.2.2` for Wan Animate character replacement.

To update an existing pod, open **Pods > ... > Edit Pod** in RunPod and set **Container image** to that tag. Keep the volume mounted at `/workspace`, the existing password, and HTTP port **8188**. Saving the edit resets the container disk. The mounted volume persists. Once the pod logs show **Character Studio pod ready**, open **Settings** in the studio and check that **GPU worker** lists **animate** before retrying the job.

Use the prepared quick test template in RunPod, or create a GPU Pod with:

| Setting           | Value                                          |
| ----------------- | ---------------------------------------------- |
| Image             | `angusdoddrell1/character-studio-runpod:1.2.2` |
| Container disk    | 40 GB                                          |
| Persistent volume | 200 GB mounted at `/workspace`                 |
| HTTP port         | **8188**                                       |
| TCP port          | None                                           |
| Start command     | Leave empty                                    |
| Environment       | `COMFYUI_PASSWORD`, `MODEL_PRESET=animate`     |

Set a unique `COMFYUI_PASSWORD` of at least 16 characters. Set that same value in your server’s `.env.local`. Do not add the DeepSeek key to the pod.

**Expose HTTP port 8188 in RunPod’s settings.** Docker's EXPOSE instruction alone does not open RunPod’s proxy. Port 8189 is internal and must not be exposed.

Deploy the pod. The first boot downloads model weights to its persistent volume, including about 1.5 GB of subject-detection and segmentation models for masked character replacement. Wait for the logs to report that weights are verified and ComfyUI is ready. Open RunPod's link for port 8188 and sign in with username `studio` and the password you configured.

Copy the HTTPS link from RunPod into server `.env.local`, for example:

```dotenv
COMFY_URL=https://YOUR-POD-ID-8188.proxy.runpod.net
COMFYUI_PASSWORD=THE_SAME_PASSWORD
MODEL_PRESET=animate
```

Recreate the local coordinator to load the setting:

```powershell
docker compose -f compose.cpu.yml up -d --force-recreate
```

Open **Settings** and check that the GPU worker is connected. The default **Replace subject** mode uses Wan Animate, SAM2 video tracking, and pose/face preprocessing to replace the person while preserving the template scene and motion. Start with a short source clip and the recommended Standard quality. The optional two-second test is available before a longer render. When finished testing, stop the GPU Pod in RunPod; the app does not stop it automatically.

No standard model requires a Civitai API key. Optional Civitai imports may require one on the server.

## Workflow in the website

Use **Quick render** to upload a character image and short motion video together. The coordinator saves both locally, DeepSeek creates an editable fictional profile with separate username, bio, physical description, hair and eye color, clothing, and distinctive-feature fields, then the render queues behind it. Replacement uses the reference photo, manually saved details, and any explicit template or scene directions. Remix also uses the saved appearance descriptors. The coordinator prepares the clip, transfers the necessary files and optional LoRA to the pod, submits a ComfyUI workflow, then saves the returned video under that character.

On **Queue**, use **Delete** to remove a job that is still waiting for a worker. Active jobs cannot be deleted this way; the worker automatically claims the next eligible job after the current task finishes.

Animate is a masked subject-replacement workflow: SAM2 tracks the source person, the original subject area is removed from the background frames, and Wan Animate reconstructs the character in that region using the template's face and pose guidance. With no special action directions, it preserves the source performance. Limited directions such as a glance or brief wave are passed through as an exception while asking the model to preserve the rest; these can reduce motion fidelity. Use Fun Control for larger action changes. If a template has multiple people, heavy occlusion, or a weak first-frame detection, review the output and try a clearer source; automatic masks can still need correction.

Motion videos and template settings are stored on the local studio server. The selected video is normalized and sent to the pod only when you submit a render; the pod checks its content hash and reuses an identical uploaded file. Saving a motion template does not upload it to RunPod.

The recommended render covers up to ten seconds at 24 fps in overlapping windows of 80 output frames. Wan Animate carries the last frame between windows and uses the original character reference in each pass. Standard uses 20 steps at up to 640 px; High uses the six-step sampler with the speed adapter at up to 832 px on short passes; Draft uses six steps with the speed adapter at up to 512 px. The two-second test uses the same seed and quality on the first 48 frames. The full-template option processes the remaining source. Fun Control windows render independently.

Animate uses the template pose, facial movement and masked background as model inputs, then saves the decoded model output without blending the original performer back over the replacement. Standard uses 20 steps, CFG 1, shift 5, and DPM++ sampling without LoRAs. High uses six-step Euler sampling with acceleration and no relighting by default. LoRAs are available in **Settings → Advanced tools → Workflow editor**. Custom LoRA stacks retain their saved weights. Clips are silent.

Optional **2× Lanczos** upscaling runs after the render on the local server's CPU and caps output at 1080p. It changes pixel dimensions without using more RunPod time, but does not recreate detail missing from a soft source. SeedVR2 offers diffusion-based video restoration, but its 3B workflow adds about 3.7 GB of model files, consumes substantial VRAM, and can change fine details; it is not enabled in the default flow.

Example workflow canvases and detailed model notes are under `public/workflows` and in the app’s setup guide. Normal website use needs no manual ComfyUI node editing.

After changing the RunPod URL or password in **Settings**, use **Restart coordinator** in the connection panel. It reloads the saved local settings and is disabled while a render is running. It does not start or stop the RunPod Pod.

### Inspect and edit a workflow

Open **Settings → Advanced tools → Workflow editor** to inspect a recipe and its node settings. Normal website use does not require opening this editor.

Import custom adapters from **Settings → Advanced tools → LoRA library**. In the workflow editor, select an adapter, choose **Add LoRA**, adjust its weight and choose **Save for next job**. A queued job reads the saved stack just before its first submission. Each later window and retry uses the same stack. Remix applies the stack to both noise stages. The five-second continuation workflow has its own stack for Wan 5B.

### Extend a gallery video

Open a generation and choose **Extend this video**. Follow remaining template footage appends up to five seconds from its saved position. Imagine from the last frame uses Wan 2.2 TI2V-5B to generate five seconds from a still, without another driving clip. Each extension saves a new gallery item. A last frame captures appearance, but gives the model no motion history. Small, plausible directions usually work better than complex choreography.

For imagined extensions on an existing studio pod, download the installer from **Settings** and run **bash install-wan-extension.sh** in the pod terminal. For fresh images built from this bundle, setting **ENABLE_VIDEO_EXTENSION=true** downloads the two optional weights at startup (11.4 GB). Template-guided continuation uses the existing models.

In **Edit profile**, use **Details to preserve in videos** for a few visible anchors such as thin round silver glasses. The default replacement prompt follows template motion and lighting. These notes supplement the reference image. Keep the optional style guidance blank for the most natural match.

[Wan Animate inference](https://github.com/Wan-Video/Wan2.2/blob/main/wan/animate.py) · [ComfyUI Wan 2.2 workflows](https://docs.comfy.org/tutorials/video/wan/wan2_2)

## Dry-running Cinema without a pod

`tools/fake-pod.mjs` is a tiny stand-in for the RunPod ComfyUI server. Point a worker at it (`COMFY_URL=http://127.0.0.1:8189`, `COMFY_REMOTE=true`, any `COMFYUI_PASSWORD`) and it accepts workflows, records them to `prompts.jsonl`, and returns synthetic frames and clips. This exercises planning, frame review, rendering, joining and the Library without a GPU, and shows exactly which prompts, LoRAs and sizes a render would send. Use a copy of `data/` so test jobs stay out of your real Library.
