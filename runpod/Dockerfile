FROM pytorch/pytorch:2.8.0-cuda12.8-cudnn9-runtime
ENV DEBIAN_FRONTEND=noninteractive PYTHONUNBUFFERED=1 COMFY_ROOT=/workspace/ComfyUI COMFY_URL=http://127.0.0.1:8189 HF_HOME=/workspace/huggingface
RUN apt-get update && apt-get install -y --no-install-recommends git curl ffmpeg nginx apache2-utils libgl1 libglib2.0-0 ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /opt/studio
COPY runpod ./runpod
RUN python -c "import json,subprocess; r=json.load(open('runpod/revisions.json')); repos=[('https://github.com/Comfy-Org/ComfyUI','/opt/ComfyUI','comfy'),('https://github.com/Fannovel16/comfyui_controlnet_aux','/opt/ComfyUI/custom_nodes/comfyui_controlnet_aux','aux'),('https://github.com/kijai/ComfyUI-segment-anything-2','/opt/ComfyUI/custom_nodes/ComfyUI-segment-anything-2','sam2'),('https://github.com/kijai/ComfyUI-WanAnimatePreprocess','/opt/ComfyUI/custom_nodes/ComfyUI-WanAnimatePreprocess','wanAnimatePreprocess'),('https://github.com/kijai/ComfyUI-KJNodes','/opt/ComfyUI/custom_nodes/ComfyUI-KJNodes','kjNodes')]; [(subprocess.run(['git','clone',url,path],check=True),subprocess.run(['git','-C',path,'checkout',r[key]],check=True)) for url,path,key in repos]"
RUN pip install --no-cache-dir -r /opt/ComfyUI/requirements.txt -r /opt/ComfyUI/custom_nodes/comfyui_controlnet_aux/requirements.txt -r /opt/ComfyUI/custom_nodes/ComfyUI-WanAnimatePreprocess/requirements.txt -r /opt/ComfyUI/custom_nodes/ComfyUI-KJNodes/requirements.txt onnxruntime-gpu==1.26.0
# The pinned KJNodes release registers this experimental loader even without ComfyUI-GGUF.
# Studio ships safetensors workflows; omit the unsupported node from its registry.
RUN kj=/opt/ComfyUI/custom_nodes/ComfyUI-KJNodes/__init__.py && grep -q '^    "GGUFLoaderKJ":' "$kj" && sed -i '/^    "GGUFLoaderKJ":/d' "$kj"
COPY runpod/studio_bridge /opt/ComfyUI/custom_nodes/studio_bridge
COPY runpod/studio_fast_save /opt/ComfyUI/custom_nodes/studio_fast_save
RUN chmod +x /opt/studio/runpod/start.sh
EXPOSE 8188
VOLUME /workspace
HEALTHCHECK --interval=30s --start-period=120m CMD curl --fail --silent http://127.0.0.1:8188/healthz > /dev/null || exit 1
ENTRYPOINT ["/bin/bash","/opt/studio/runpod/start.sh"]
