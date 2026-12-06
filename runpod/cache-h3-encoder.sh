#!/usr/bin/env bash
set -euo pipefail

model_root=${1:?Pass the persistent ComfyUI models directory}
cache_root=${2:?Pass the local cache directory}
paths_file=${3:?Pass the extra model paths YAML file}
name=qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors
source="$model_root/text_encoders/$name"
target="$cache_root/text_encoders/$name"

if [[ ! -f "$source" ]]; then
  echo 'H3 encoder cache skipped: install the encoder on the persistent volume first.' >&2
  exit 1
fi
mkdir -p -- "$cache_root/text_encoders"

stamp=$(stat -Lc '%s %y' -- "$source")
if [[ ! -f "$target" || ! -f "$target.source" || "$(cat "$target.source")" != "$stamp" ]]; then
  required=$(stat -Lc '%s' -- "$source")
  available=$(df -B1 --output=avail -- "$cache_root" | tail -1)
  if (( available < required + 1073741824 )); then
    echo 'H3 encoder cache skipped: local disk needs room for the encoder plus 1 GiB.' >&2
    exit 1
  fi
  partial=$(mktemp "$target.part.XXXXXX")
  trap 'rm -f -- "$partial"' EXIT
  echo 'Copying the H3 text encoder to the local pod disk.' >&2
  cp -- "$source" "$partial"
  if [[ "$(stat -Lc '%s %y' -- "$source")" != "$stamp" || "$(stat -c '%s' -- "$partial")" != "$required" ]]; then
    echo 'The H3 encoder changed during the copy. Try again after the download finishes.' >&2
    exit 1
  fi
  mv -f -- "$partial" "$target"
  printf '%s\n' "$stamp" > "$target.source"
fi

cat > "$paths_file" <<EOF
studio_h3_local:
  base_path: "$cache_root"
  is_default: true
  text_encoders: text_encoders
EOF
echo 'H3 text encoder cache ready.' >&2
