# Getting a convincing amateur look: audit and test plan

## What I found in your LoRA library

I read each LoRA file's header (training metadata) and compared it with the type set in the library. This was done offline, with no pod needed.

| LoRA | File says it was trained for | Library says | Verdict |
|---|---|---|---|
| Candid Amatuer Iphone | **H3 Image** (`minimaxh3image`, 79 training photos, descriptive captions) | blank, so treated as **Video** | **Wrong stage.** It never touches the opening frame, and on video it is an image-model LoRA. Probably why it seemed to do little. |
| pawg-minimax-h3-image-base | **H3 Image** | Video | Same mistake. |
| zy_Amateur_Pov_H3 | H3 video | Video | Correct. Trigger `zy_amateurpov` is saved. No caption metadata in the file, so the trigger itself is unverified. |
| Realism People | H3 video (`minimax-h3-fl2va`) | Video | Correct. Trigger `r34l1sm` matches the publisher's card. |
| AIO Realism | video-model weights | Video | Correct. No trigger saved. |
| [H3 Image] Realism slider | no metadata | Image (by name) | Fine by name. |
| Instapic_M3_V4 | no architecture metadata (key layout matches the image-model pose LoRA) | Video, weight 0.7 | **Unknown.** Test it in both stages. |

The app now shows this in **LoRA library**: a red notice on any LoRA whose file disagrees with its setting, with a one-click switch. It only appears when the file's metadata is clear, so files with no metadata are never flagged.

### Other things that affect the look

- **Phone finish only touches the opening frame.** It softens, lowers contrast and adds grain to the first frame (swap stills only). The video itself gets none of that, so the grain and softness can vanish after the first frame.
- **The candid style lives in prompts.** The cinema planner's "Candid phone style" text (Settings, prompts) already asks for small natural shake, shifting exposure and imperfect framing, and bans slow motion, dolly and colour grading. Editing it is the cheapest dial for shakiness.
- **Candid Amatuer Iphone's trigger.** A web search suggests the Civitai page names a trigger (`cndamiph`) but I could not confirm it is the same model, and the word does not appear in the file's training captions. The captions are descriptive ("A photo taken from a few steps away of …"). Try it with no trigger first, then with the trigger, with a fixed seed.

## Test protocol

Change one thing at a time and keep the seed fixed.

1. Load the sample scenes (**Scene library → Add sample test scenes**). Use **Look · Direct flash snapshot at night**, **Look · Car selfie, harsh daylight** and **Look · Phone propped, awkward framing**.
2. Switch Candid Amatuer Iphone to **Image** (use the notice, or *Edit details → For*).
3. In the generator, add it as an **opening-frame** LoRA and use **Compare with / without still LoRAs**. This renders the first frame with and without the selected image LoRAs, so you can judge it without a video.
   - Weights to try: 0.4, 0.6, 0.8, 1.0.
   - Then add the Realism slider at 0.25 on top, and compare again.
4. Turn **Phone finish** on and off at the best weight.
5. For video, repeat with the amateur video LoRAs (zy_Amateur_Pov_H3, Realism People at 0.4, Instapic at 0.5 to 0.8) on the **Look · Shaky handheld phone video** scene. Keep one video LoRA at a time first, then stack.
6. Try Instapic as an image LoRA too if its video result is weak.

What to look at: skin texture (not airbrushed), uneven white balance, flash falloff, motion blur, grain that stays through the clip, and whether the shake is irregular rather than a smooth drift.

## Facing-away poses

Scenes named **Pose · …** cover the hard geometry: back to camera, over-the-shoulder, rear three-quarter, mirror selfie from behind, hair over the face, and a turn from back to front. Label reference images with the right view (back, side, three-quarter) so the prompt tells the model which parts of the character are visible. If a back-facing reference is mislabelled as "front", the model tries to invent a face that isn't there.

## Possible next steps (not built)

- A **video phone finish**: grain, slight softening and a gentle random handheld sway applied with ffmpeg to the finished clip, so the amateur look does not depend only on the model.
- Showing the file's training captions beside each LoRA so you can write prompts in the style it was trained on.

## Pod session runbook (stills only)

Aim: pay for the GPU only while it renders. The first session is the expensive one because the models download to the volume; later sessions reuse them.

Before starting the pod (free):
1. Web and worker containers are running; sign in and load **Scene library → Add sample test scenes**.
2. In **LoRA library**, confirm no red notices remain, and open Candid Amatuer Iphone's *Training captions* to see its phrasing.
3. Pick the character you will test with and make sure it has the reference views labelled (front, plus back/side where you have them).
4. Decide the batch in advance so the pod is not idle while you think: 3 look scenes x weights 0.4, 0.6, 0.8, 1.0 (about 12 compare runs), then the same scenes with phone finish off.

Starting the pod:
- Image `angusdoddrell1/character-studio-runpod:h3-cu130-r1` (the README's standard H3 image), HTTP port **8188**, a `COMFYUI_PASSWORD` of at least 16 characters, and a persistent volume mounted at `/workspace` (the README suggests 200 GB; Qwen is not needed for this test).
- That image needs an NVIDIA driver 580 or newer. If the pod's logs or **Settings** show a driver or CUDA error, stop and redeploy on another host rather than debugging while billed.
- Put the pod ID and password in **Settings**. You do not need to recreate the worker container: it reads those settings from the saved file, but if **Settings** does not show the GPU worker as connected after a minute, recreate it (command in the earlier notes).
- Wait for the pod's logs to finish downloading models before queueing anything.

During the session:
- Run the **Compare with / without still LoRAs** batch and save the results you like (the library keeps them).
- Stop the pod as soon as the batch is done. Stopping keeps the volume; terminating deletes it.

After:
- Decide the best weight and whether phone finish helps. Only then plan a short video session for the Shaky handheld scene with the video finish on and off.
