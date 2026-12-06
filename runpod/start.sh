#!/usr/bin/env bash
set -euo pipefail
studio_password="${COMFYUI_PASSWORD:-}"
if [ "${#studio_password}" -lt 16 ] || [[ "$studio_password" == REPLACE* ]]; then echo 'Set a unique COMFYUI_PASSWORD of at least 16 characters.' >&2; exit 1; fi
mkdir -p /workspace/ComfyUI /run/studio
cp -a /opt/ComfyUI/. /workspace/ComfyUI/
mkdir -p /workspace/ComfyUI/{input,output,temp,models} /workspace/huggingface
printf '%s\n' "$COMFYUI_PASSWORD" | htpasswd -i -c /etc/nginx/studio.htpasswd studio >/dev/null
chmod 640 /etc/nginx/studio.htpasswd
chown root:www-data /etc/nginx/studio.htpasswd
cp /opt/studio/runpod/nginx.conf /etc/nginx/nginx.conf
printf '{"state":"preparing","message":"Preparing models. Check pod logs."}\n' > /run/studio/status.json
nginx -t
nginx
trap 'kill "${comfy_pid:-}" 2>/dev/null || true; nginx -s quit' EXIT TERM INT
if [ "${STUDIO_SMOKE_TEST:-0}" != '1' ]; then python /opt/studio/runpod/download_models.py; fi
printf '{"state":"starting","message":"Starting ComfyUI"}\n' > /run/studio/status.json
cd /workspace/ComfyUI
studio_args=(--listen 127.0.0.1 --port 8189 --max-upload-size 5120 --preview-method auto)
if [ "${STUDIO_SMOKE_TEST:-0}" = '1' ]; then studio_args+=(--cpu); fi
python main.py "${studio_args[@]}" &
comfy_pid=$!
for attempt in $(seq 1 120); do
  if curl --fail --silent http://127.0.0.1:8189/system_stats >/dev/null; then break; fi
  if ! kill -0 "$comfy_pid" 2>/dev/null; then echo 'ComfyUI failed to start' >&2; exit 1; fi
  sleep 5
done
curl --fail --silent http://127.0.0.1:8189/system_stats >/dev/null
printf '{"state":"ready","message":"ComfyUI is ready"}\n' > /run/studio/status.json
echo 'Character Studio pod ready. Expose HTTP port 8188 in RunPod. Username: studio.'
wait "$comfy_pid"
