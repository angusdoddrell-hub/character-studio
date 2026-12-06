#!/usr/bin/env bash
set -euo pipefail
if [ "${#COMFYUI_PASSWORD}" -lt 8 ]; then echo 'Set COMFYUI_PASSWORD to at least eight characters.' >&2; exit 1; fi
mkdir -p /workspace/ComfyUI /workspace/your-imagination/data /workspace/ComfyUI/models/llm
# Network volumes can allow file writes while rejecting metadata preservation.
cp -Rn /opt/ComfyUI/. /workspace/ComfyUI/
mkdir -p /workspace/ComfyUI/custom_nodes/studio_bridge
cp /opt/ComfyUI/custom_nodes/studio_bridge/__init__.py /workspace/ComfyUI/custom_nodes/studio_bridge/__init__.py
mkdir -p /workspace/ComfyUI/{input,output,temp,models}
rm -rf /opt/your-imagination/data
ln -s /workspace/your-imagination/data /opt/your-imagination/data
if [ ! -f /workspace/your-imagination/data/config.json ]; then
  printf '%s\n' '{"comfy_url":"http://127.0.0.1:8189","models_root":"/workspace/ComfyUI/models"}' > /workspace/your-imagination/data/config.json
fi
printf '%s\n' "$COMFYUI_PASSWORD" | htpasswd -i -c /etc/nginx/studio.htpasswd studio >/dev/null
chmod 640 /etc/nginx/studio.htpasswd
chown root:www-data /etc/nginx/studio.htpasswd
nginx -t && nginx
cd /workspace/ComfyUI
comfy_args=(--listen 127.0.0.1 --port 8189 --max-upload-size 5120)
if [ "${STUDIO_H3_ENCODER_CACHE:-0}" = 1 ]; then
  cache_paths=/opt/studio/h3-encoder-path.yaml
  if bash /opt/studio/cache-h3-encoder.sh "$PWD/models" /opt/studio/h3-model-cache "$cache_paths"; then
    comfy_args+=(--extra-model-paths-config "$cache_paths")
  else
    echo 'Continuing with the H3 encoder on the persistent volume.' >&2
  fi
fi
if [ "${STUDIO_SMOKE_TEST:-0}" = 1 ]; then comfy_args+=(--cpu); fi
python main.py "${comfy_args[@]}" &
comfy_pid=$!
cd /opt/your-imagination
PORT=7860 python /opt/studio/yi_boot.py &
yi_pid=$!
qwen_pid=""
if [ "${STUDIO_ENABLE_QWEN:-0}" = 1 ]; then
  bash /opt/studio/start-qwen.sh &
  qwen_pid=$!
else
  echo 'Qwen prompt server disabled; using the configured external text provider.'
fi
trap 'kill "$comfy_pid" "$yi_pid" ${qwen_pid:+"$qwen_pid"} 2>/dev/null || true; nginx -s quit' EXIT TERM INT
wait -n "$comfy_pid" "$yi_pid"
