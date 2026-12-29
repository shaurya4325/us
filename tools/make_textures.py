# Packs photo-scanned CC0 surfaces (polyhaven.com) into small game maps:  python tools/make_textures.py <cacheDir>
#   <surface>-d.jpg  detail albedo, normalised to a light neutral so the game's vertex colours stay the real colour
#   <surface>-n.jpg  tangent-space normal map (OpenGL)      <surface>-o.jpg  R = AO, G = roughness, B = metal
# "trim" is a sheet of 8 horizontal strips in the same order as STRIPS in src/world/textures.ts.
import sys, os, json, io, urllib.request, concurrent.futures as cf
import numpy as np
from PIL import Image
CACHE = sys.argv[1]; OUT = os.path.join(os.path.dirname(__file__), '..', 'public', 'tex'); os.makedirs(CACHE, exist_ok=True); os.makedirs(OUT, exist_ok=True)
SURF = {'ground': 'sparse_grass', 'stone': 'rock_face', 'bark': 'sakura_bark', 'knit': 'knitted_fleece'}
STRIPS = ['weathered_planks', 'castle_brick_07', 'clay_roof_tiles_02', 'bark_brown_02', 'white_plaster_02', 'velour_velvet', 'metal_plate', 'mossy_rock']
get = lambda u: urllib.request.urlopen(urllib.request.Request(u, headers={'User-Agent': 'texture-fetch/1.0'}), timeout=60).read()
def fetch(a):
    files = None; out = {}
    for key, names in (('d', ('Diffuse', 'diff')), ('n', ('nor_gl',)), ('o', ('arm',))):
        f = os.path.join(CACHE, f'{a}-{key}.jpg')
        if not os.path.exists(f):
            files = files or json.loads(get(f'https://api.polyhaven.com/files/{a}'))
            src = next((files[n] for n in names if n in files), None)
            if src is None: print('missing', a, key, list(files)); continue
            open(f, 'wb').write(get(src['1k']['jpg']['url']))
        out[key] = Image.open(f).convert('RGB')
    return a, out
with cf.ThreadPoolExecutor(6) as ex: T = dict(ex.map(fetch, sorted(set([*SURF.values(), *STRIPS]))))
def arr(a, k, size):
    im = T[a].get(k)
    if im is None: return np.tile(np.array([[[255, 210, 0]]], np.float32), (size[1], size[0], 1))
    return np.asarray(im.resize(size, Image.LANCZOS), np.float32)
def detail(x, chroma, contrast=1.0, mean=0.8):
    x = (x / 255) ** 2.2; m = x.mean((0, 1)); l = x.mean(2, keepdims=True); L = l / l.mean()
    c = (x / np.maximum(l, 1e-3)) / (m / m.mean())                      # keep only the variation in hue
    y = np.clip((1 + (L - 1) * contrast) * (1 + (c - 1) * chroma) * mean ** 2.2, 0, 1); return (y ** (1 / 2.2) * 255)
def save(name, a, q=86): Image.fromarray(np.clip(a, 0, 255).astype(np.uint8)).save(os.path.join(OUT, name), quality=q, subsampling=0 if name.endswith('-n.jpg') else 2)
for s, a in SURF.items():
    z = (512, 512); save(f'{s}-d.jpg', detail(arr(a, 'd', z), 0.3, {'ground': 0.75, 'knit': 0.7}.get(s, 0.85))); save(f'{s}-n.jpg', arr(a, 'n', z), 90); save(f'{s}-o.jpg', arr(a, 'o', z))
W, H, h = 1024, 1024, 128; sheets = {k: np.zeros((H, W, 3), np.float32) for k in 'dno'}
for i, a in enumerate(STRIPS):
    y = H - (i + 1) * h                                                    # strip 0 sits at v = 0 (bottom of the image)
    for k in 'dno':
        x = arr(a, k, (W, W))[: W // 2]; x = np.asarray(Image.fromarray(np.clip(x, 0, 255).astype(np.uint8)).resize((W, h), Image.LANCZOS), np.float32)
        if k == 'n': x[..., 1] = 128 + (x[..., 1] - 128) * 0.6
        sheets[k][y:y + h] = detail(x, 0.18, 0.8, 0.82) if k == 'd' else x
for k in 'dno': save(f'trim-{k}.jpg', sheets[k], 90 if k == 'n' else 86)
print(sum(os.path.getsize(os.path.join(OUT, f)) for f in os.listdir(OUT)) // 1024, 'KB in', len(os.listdir(OUT)), 'files')
