# Jana wordmark dan lockup SW2W (WebP, versi cerah/gelap) daripada logo asal. Jalankan dari akar repo: python3 tools/brand-assets.py
from PIL import Image
import numpy as np
src = Image.open('assets/brand/sw2w-logo-original.png').convert('RGBA')
A = np.array(src).astype(np.float64)
a = A[..., 3]
# Buang bayang beralfa rendah dengan tanjakan licin (bukan ambang keras)
t = np.clip((a - 14) / (44 - 14), 0, 1); ramp = t * t * (3 - 2 * t)
A[..., 3] = a * ramp

def recolor(arr, y_split, top_hex, bottom_hex):
    out = arr.copy(); rgb = out[..., :3]
    c = (rgb.max(-1) - rgb.min(-1)) / 255.0
    k = np.clip((c - 0.08) / 0.22, 0, 1)[..., None]   # 1 = ungu (kekal), 0 = neutral (tukar)
    h = lambda s: np.array([int(s[i:i+2], 16) for i in (1, 3, 5)], float)
    tgt = np.empty_like(rgb); tgt[:] = h(top_hex); tgt[y_split:] = h(bottom_hex)
    out[..., :3] = tgt * (1 - k) + rgb * k
    return out

dark = A
light = recolor(A, 520, '#0B1530', '#5D6780')
img = lambda arr: Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), 'RGBA')

def resized(im, size):
    return im.convert('RGBa').resize(size, Image.LANCZOS).convert('RGBA')

WM = (279 - 3, 327 - 3, 1397 + 4, 502 + 4)
LK = (279 - 6, 327 - 6, 1397 + 6, 565 + 6)
for name, arr in (('dark', dark), ('light', light)):
    im = img(arr)
    wm = im.crop(WM); w, h = wm.size
    for hh, sfx in ((32, ''), (64, '@2x')):
        resized(wm, (round(w * hh / h), hh)).save(f'assets/img/sw2w-wordmark-{name}{sfx}.webp', 'WEBP', quality=92, method=6)
    lk = im.crop(LK); w, h = lk.size
    for ww in (480, 960):
        resized(lk, (ww, round(h * ww / w))).save(f'assets/img/sw2w-lockup-{name}-{ww}.webp', 'WEBP', quality=92, method=6)
print('ok')
