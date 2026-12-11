# Reproducing pipeline problems

Use **Scene library → Add sample test scenes** to load scenes that each stress a different part of the pipeline (see `lib/sample-scenes.ts`). Run them in this order: if the baseline fails, the problem is infrastructure, not the prompt.

## 1. Check the plumbing first

Every problem we have actually hit was plumbing, not generation quality:

| Symptom | Cause | How to reproduce | Check |
|---|---|---|---|
| `EACCES … /app/.env.local` on sign-in | App dir owned by root, app runs as `node` | Run the image without `STUDIO_ENV_PATH` and without the chown | `docker exec character-studio-web touch /app/x` |
| `EACCES … .env.local.tmp` saving a key | Same | Save any setting in the UI | `docker exec character-studio-web ls -ld /app /app/data` |
| "Could not refresh the studio" every few seconds | Front end called an API route that was never committed (`data/` in `.gitignore` also matched `app/api/data/`) | Delete `app/api/data` and reload | `curl -i localhost:3000/api/data` should be 401, not 404 |
| Job stuck on "Waiting for worker" | No coordinator running, or it started before the pod URL/password were saved so it never reached the pod and never advertised the `h3` engine | Stop `character-studio-worker`, queue a job; or start it with an empty `COMFY_URL` | `worker_status` table: role and `engines` must include `h3`; `last_seen` under 90 s |
| Sign-in rejected when "creating an account" | First account must use the `STUDIO_PASSWORD` value | Enter any other password on a fresh database | Users table empty and password differs from env |

## 2. Prompt-shaped cases (the sample scenes)

| Scene | What it exposes |
|---|---|
| Plain studio | Baseline; should always work |
| Backlit window | High contrast, slow camera move |
| Rain and motion | Fast motion, many moving elements, heavier GPU load and longer run (idle-timeout risk) |
| Two people | Identity bleed between subjects |
| Tiny subject, wide scene | Small face area, identity/detail loss |
| One word | Almost-empty prompt handling |
| Punctuation and unicode | Quotes, ampersands, angle brackets, backslashes through JSON, DB, pod bridge and the workflow graph |
| Very long prompt | ~3900 chars; request size and text-encoder truncation |
| NSFW · … (2 scenes) | Only appear with the header NSFW toggle on; checks filtering across Scene library, Cinema and H3 pickers |

## 3. Failure injection (things to try on purpose)

- Stop the pod mid-job, then restart it: does the job fail clearly or stay "Rendering" forever?
- Set a wrong `COMFYUI_PASSWORD`: expect a clear auth error, not a silent wait.
- Run a long, high-motion job (idle websocket) and watch for dropped progress through the RunPod proxy.
- Recreate the worker after changing settings: the coordinator only reads its environment at start.
- Run web and worker at once and queue many jobs to watch for `database is locked`.

## 4. Research notes

- **SQLite in WAL mode across two containers on Docker Desktop for Windows.** Sources conflict. Reports of "database is locked" on Windows-shared volumes blame CIFS/Samba locking ([Docker forum](https://forums.docker.com/t/sqlite-db-locked-when-on-a-windows-volume/13757), [Vaultwarden discussion](https://github.com/dani-garcia/vaultwarden/discussions/2207)). A 2026 post reports WAL works between containers on one host ([Simon Willison](https://simonwillison.net/2026/Apr/7/sqlite-wal-docker-containers/)). We have not seen locking errors so far. If you do, the usual remedy is a Docker **named volume** shared by both containers instead of a Windows bind mount.
- **ComfyUI behind the RunPod proxy.** Large websocket uploads and idle sockets are reported to be cut by the proxy; a long sampling run with no progress messages can look idle ([RunPod proxy guide](https://www.runpod.io/blog/runpod-proxy-guide), [ComfyUI reconnect guide](https://runaihome.com/blog/comfyui-reconnecting-error-fix-2026/), [ComfyUI timeout guide](https://markaicode.com/errors/comfyui-timeout-fix/)). Third-party guides, not verified here. Nothing found specifically about basic auth in front of the proxy: test `/ws` directly with credentials.
- **Next.js standalone in Docker as non-root.** Directories the app writes to must be created and `chown`ed in the image ([Docker's Next.js guide](https://docs.docker.com/guides/nextjs/containerize/), [Fly.io thread](https://community.fly.io/t/getting-eacces-permission-denied-mkdir-app-next-cache-images/4885)). That is what the Dockerfile now does, and saved settings live in the mounted data volume so they survive recreation.
