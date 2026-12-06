#!/usr/bin/env bash
set -euo pipefail

models=/workspace/ComfyUI/models/llm
prefix=Qwen3.8-Flash-Next-Uncensored
shards=("${models}/${prefix}-Q4_K_M-0000"{1,2,3}"-of-00003.gguf")
projector="${models}/mmproj-${prefix}-F16.gguf"
runtime=/opt/studio/llama

# The model downloader uses .part files until each download finishes.
while [[ ! -s "${shards[0]}" || ! -s "${shards[1]}" || ! -s "${shards[2]}" || ! -s "$projector" ]]; do
  sleep 10
done

cd "$runtime/app"
exec "$runtime/lib/ld-linux-x86-64.so.2" --library-path "$runtime/lib:$runtime/app" \
  "$runtime/app/llama-server" \
  --model "${shards[0]}" --mmproj "$projector" \
  --host 127.0.0.1 --port 8190 --ctx-size 8192 --parallel 1 --jinja --n-gpu-layers 0 --no-mmproj-offload --mmproj-device none \
  --alias orcarouter/Qwen3.8-Flash-Next-Uncensored-GGUF
