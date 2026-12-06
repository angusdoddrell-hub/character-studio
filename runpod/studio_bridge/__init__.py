"""Private file-transfer bridge. Reach only through the authenticated 8188 proxy."""
import hashlib
import os
import re
import tempfile
import asyncio
import ipaddress
import socket
from urllib.parse import urljoin, urlparse
import aiohttp
from pathlib import Path
from aiohttp import web
from server import PromptServer
import folder_paths

NODE_CLASS_MAPPINGS = {}
NODE_DISPLAY_NAME_MAPPINGS = {}
class StudioRelaxPose:
    @classmethod
    def INPUT_TYPES(cls):
        return {'required': {'image': ('IMAGE',), 'upper_fraction': ('FLOAT', {'default': 0.55, 'min': 0.0, 'max': 0.8, 'step': 0.05})}}
    RETURN_TYPES = ('IMAGE',)
    FUNCTION = 'relax'
    CATEGORY = 'Character Studio'
    def relax(self, image, upper_fraction):
        output = image.clone()
        output[:, :int(output.shape[1] * upper_fraction), :, :] = 0
        return (output,)
NODE_CLASS_MAPPINGS['StudioRelaxPose'] = StudioRelaxPose
NODE_DISPLAY_NAME_MAPPINGS['StudioRelaxPose'] = 'Relax upper-body pose (experimental)'
ALLOWED = {'image': {'png', 'jpg', 'jpeg', 'webp'}, 'video': {'mp4', 'webm', 'mov'}, 'lora': {'safetensors'}}
LOCKS = {}
DOWNLOADS = {}

class PublicResolver(aiohttp.abc.AbstractResolver):
    async def resolve(self, host, port=0, family=socket.AF_INET):
        records = await asyncio.get_running_loop().getaddrinfo(host, port, type=socket.SOCK_STREAM)
        if not records or any(not ipaddress.ip_address(record[4][0]).is_global for record in records):
            raise ValueError('Download host resolved to a non-public address')
        return [{'hostname': host, 'host': record[4][0], 'port': port, 'family': record[0], 'proto': record[2], 'flags': 0} for record in records]
    async def close(self):
        pass

def allowed_huggingface_url(url):
    parsed = urlparse(url)
    host = (parsed.hostname or '').lower()
    return (parsed.scheme == 'https' and not parsed.username and not parsed.password and
            parsed.port in (None, 443) and (host == 'huggingface.co' or host.endswith('.huggingface.co') or
            host == 'hf.co' or host.endswith('.hf.co') or host.endswith('.xethub.hf.co')))

async def download_lora(url, file, name, expected, total):
    state = DOWNLOADS[expected]
    partial = file.with_suffix(file.suffix + '.download')
    try:
        file.parent.mkdir(parents=True, exist_ok=True)
        connector = aiohttp.TCPConnector(resolver=PublicResolver())
        async with aiohttp.ClientSession(connector=connector, timeout=aiohttp.ClientTimeout(total=3600, sock_read=120), trust_env=False) as session:
            for _ in range(6):
                if not allowed_huggingface_url(url):
                    raise ValueError('Only public Hugging Face download links are supported')
                async with session.get(url, allow_redirects=False) as response:
                    if response.status in (301, 302, 303, 307, 308):
                        url = urljoin(url, response.headers.get('Location', ''))
                        continue
                    if response.status != 200:
                        raise ValueError(f'Download returned HTTP {response.status}; the link may have expired or require access')
                    digest = hashlib.sha256()
                    size = 0
                    with partial.open('wb') as output:
                        async for chunk in response.content.iter_chunked(1024 * 1024):
                            size += len(chunk)
                            if size > total or size > 5 * 1024**3:
                                raise ValueError('Download is larger than the saved LoRA')
                            output.write(chunk)
                            digest.update(chunk)
                            state['bytes'] = size
                    if size != total or digest.hexdigest() != expected:
                        raise ValueError('Downloaded file differs from the saved LoRA; check the link')
                    from safetensors import safe_open
                    with safe_open(str(partial), framework='pt', device='cpu') as weights:
                        if not list(weights.keys()):
                            raise ValueError('Downloaded LoRA has no tensors')
                    os.replace(partial, file)
                    state.update(status='complete', name=name)
                    return
            raise ValueError('Too many download redirects')
    except Exception as error:
        partial.unlink(missing_ok=True)
        state.update(status='failed', error=str(error)[:250])

@PromptServer.instance.routes.post('/studio/assets/fetch')
async def fetch_asset(request):
    data = await request.json()
    digest = data.get('sha', '')
    file, name = target('lora', digest, 'safetensors')
    total, url = data.get('size'), data.get('url', '')
    if not isinstance(total, int) or not 0 < total <= 5 * 1024**3 or not isinstance(url, str) or not allowed_huggingface_url(url):
        raise web.HTTPBadRequest(text='Invalid Hugging Face LoRA download')
    if file.is_file():
        return web.json_response({'status': 'complete', 'name': name, 'bytes': total})
    if digest not in DOWNLOADS or DOWNLOADS[digest]['status'] == 'failed':
        DOWNLOADS[digest] = {'status': 'running', 'bytes': 0, 'total': total}
        asyncio.create_task(download_lora(url.replace('/blob/', '/resolve/'), file, name, digest, total))
    return web.json_response(DOWNLOADS[digest])

@PromptServer.instance.routes.get('/studio/assets/fetch')
async def fetch_asset_status(request):
    digest = request.query.get('sha', '')
    file, name = target('lora', digest, 'safetensors')
    if file.is_file():
        return web.json_response({'status': 'complete', 'name': name})
    return web.json_response(DOWNLOADS.get(digest, {'status': 'missing'}))

def target(kind, digest, ext):
    if kind not in ALLOWED or ext not in ALLOWED[kind] or not re.fullmatch('[a-f0-9]{64}', digest):
        raise web.HTTPBadRequest(text='Invalid asset metadata')
    base = Path(folder_paths.models_dir) / 'loras' if kind == 'lora' else Path(folder_paths.get_input_directory())
    relative = f'studio/{digest}.{ext}'
    return base / relative, relative

@PromptServer.instance.routes.get('/studio/assets/status')
async def asset_status(request):
    file, name = target(request.query.get('kind'), request.query.get('sha', ''), request.query.get('ext'))
    partial = file.with_suffix(file.suffix + '.part')
    return web.json_response({'exists': file.is_file(), 'name': name, 'offset': partial.stat().st_size if partial.exists() else 0})

@PromptServer.instance.routes.post('/studio/assets')
async def upload_asset(request):
    file, name = target(request.query.get('kind'), request.query.get('sha', ''), request.query.get('ext'))
    file.parent.mkdir(parents=True, exist_ok=True)
    try:
        offset, total = int(request.query['offset']), int(request.query['total'])
    except (KeyError, ValueError):
        raise web.HTTPBadRequest(text='Missing offset or size')
    if total <= 0 or total > 5*1024**3 or offset < 0:
        raise web.HTTPBadRequest(text='Invalid size')
    partial = file.with_suffix(file.suffix + '.part')
    async with LOCKS.setdefault(str(file), asyncio.Lock()):
        if file.exists():
            return web.json_response({'name': name, 'offset': total, 'complete': True})
        if (partial.stat().st_size if partial.exists() else 0) != offset:
            raise web.HTTPConflict(text='Offset changed; check upload status')
        received = 0
        try:
            with partial.open('ab') as output:
                async for chunk in request.content.iter_chunked(1024*1024):
                    received += len(chunk)
                    if received > 8*1024**2 or offset+received > total:
                        raise web.HTTPBadRequest(text='Chunk too large')
                    output.write(chunk)
        except BaseException:
            with partial.open('ab') as output:
                output.truncate(offset)
            raise
        if offset+received == total:
            digest = hashlib.sha256()
            with partial.open('rb') as source:
                for chunk in iter(lambda: source.read(8*1024**2), b''):
                    digest.update(chunk)
            if digest.hexdigest() != request.query['sha']:
                partial.unlink(missing_ok=True)
                raise web.HTTPBadRequest(text='File checksum mismatch')
            if request.query['kind'] == 'lora':
                from safetensors import safe_open
                with safe_open(str(partial), framework='pt', device='cpu') as weights:
                    if not list(weights.keys()):
                        raise web.HTTPBadRequest(text='No tensors in LoRA')
            os.replace(partial, file)
        return web.json_response({'name': name, 'offset': offset+received, 'complete': file.exists()})
