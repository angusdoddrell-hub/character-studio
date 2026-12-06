"""Download immutable model revisions, resume partial files, verify SHA-256."""
import hashlib
import json
import os
from pathlib import Path
import subprocess

ROOT = Path(os.environ.get('COMFY_ROOT', '/workspace/ComfyUI')).resolve()
manifest = json.loads(Path(__file__).with_name('models.lock.json').read_text())
preset = os.environ.get('MODEL_PRESET', 'all')
if preset not in ('animate', 'remix', 'all'):
    raise RuntimeError('MODEL_PRESET must be animate, remix, or all')
def needed(model):
    name = model['name']
    if preset == 'all':
        return True
    if preset == 'animate':
        return 'fun_control' not in name
    return not (name.startswith('Wan2_2-Animate') or name.startswith('lightx2v_I2V') or name.startswith('wan2.2_animate_') or name == 'clip_vision_h.safetensors')
manifest = [model for model in manifest if needed(model)]
if os.getenv('ENABLE_VIDEO_EXTENSION', '').lower() in ('1', 'true'):
    manifest += json.loads(Path(__file__).with_name('extension-models.lock.json').read_text())
print('Model preset:', preset, '- files:', len(manifest), flush=True)

def digest(file):
    h = hashlib.sha256()
    with file.open('rb') as source:
        for chunk in iter(lambda: source.read(8 * 1024 * 1024), b''):
            h.update(chunk)
    return h.hexdigest()

for model in manifest:
    target = (ROOT / 'models' / model['directory'] / model['name']).resolve()
    if not target.is_relative_to(ROOT):
        raise RuntimeError('Model path escapes ComfyUI')
    target.parent.mkdir(parents=True, exist_ok=True)
    if target.exists() and digest(target) == model['sha256']:
        print('Verified:', model['name'], flush=True)
        continue
    partial = target.with_suffix(target.suffix + '.partial')
    if partial.exists() and digest(partial) == model['sha256']:
        partial.replace(target)
        continue
    print('Downloading:', model['name'], flush=True)
    subprocess.run(['curl', '--fail', '--location', '--retry', '5', '--retry-delay', '5',
                    '--connect-timeout', '30', '--continue-at', '-', '--output', str(partial), model['url']], check=True)
    if digest(partial) != model['sha256']:
        partial.unlink(missing_ok=True)
        raise RuntimeError('Checksum mismatch: ' + model['name'])
    partial.replace(target)
print('All required model files verified.', flush=True)
