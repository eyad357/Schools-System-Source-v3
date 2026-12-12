#!/usr/bin/env python3
"""يولّد خلفيات «العرض القيادي» (JPEG مضمَّنة) إلى app/js/analysis-export-bg.js.
أداة تطوير فقط (Pillow + numpy)؛ ملف الناتج مُضمَّن في المشروع ولا يحتاج التشغيل عند الاستخدام.
المقاس 1600×900 (16:9). الزخارف في الأطراف فقط، ومنطقة المحتوى هادئة لضمان وضوح النصوص والرسوم."""
import base64, io, sys
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

W, H = 1600, 900
S = 2  # تنعيم الحواف
hexc = lambda h: tuple(int(h[i:i+2], 16) for i in (0, 2, 4))

def grad(c1, c2, angle='v', w=W, h=H):
    a, b = np.array(hexc(c1), float), np.array(hexc(c2), float)
    if angle == 'v': t = np.linspace(0, 1, h)[:, None] * np.ones((1, w))
    elif angle == 'h': t = np.ones((h, 1)) * np.linspace(0, 1, w)[None, :]
    else: t = (np.linspace(0, 1, h)[:, None] + np.linspace(0, 1, w)[None, :]) / 2
    return Image.fromarray((a[None, None] * (1 - t[..., None]) + b[None, None] * t[..., None]).astype('uint8'), 'RGB')

class Canvas:
    def __init__(self, base):
        self.img = base.convert('RGBA')
    def layer(self):
        return Image.new('RGBA', (W * S, H * S), (0, 0, 0, 0))
    def paste(self, lay):
        self.img = Image.alpha_composite(self.img, lay.resize((W, H), Image.LANCZOS))
    def shapes(self, fn):
        lay = self.layer(); d = ImageDraw.Draw(lay); fn(d, lambda v: int(v * S)); self.paste(lay)
    def save(self):
        buf = io.BytesIO(); self.img.convert('RGB').save(buf, 'JPEG', quality=86, optimize=True, progressive=True)
        return buf.getvalue()

def rgba(h, a): return hexc(h) + (int(255 * a),)

def ring_cluster(d, s, cx, cy, color, base_r, n=5, step=95, a0=0.16, width=3):
    for i in range(n):
        r = base_r + i * step
        d.ellipse([s(cx - r), s(cy - r), s(cx + r), s(cy + r)], outline=rgba(color, max(0.03, a0 - i * 0.025)), width=s(width))

def dots(d, s, x0, y0, cols, rows, gap, color, a, r=3.2):
    for i in range(cols):
        for j in range(rows):
            x, y = x0 + i * gap, y0 + j * gap
            d.ellipse([s(x - r), s(y - r), s(x + r), s(y + r)], fill=rgba(color, a))

def hexagon(d, s, cx, cy, r, color, a, fill=False, width=3):
    import math
    pts = [(s(cx + r * math.cos(math.radians(60 * k + 30))), s(cy + r * math.sin(math.radians(60 * k + 30)))) for k in range(6)]
    if fill: d.polygon(pts, fill=rgba(color, a))
    else: d.polygon(pts, outline=rgba(color, a), width=s(width))

def stripes(d, s, x0, y0, w, h, color, a, gap=26, lw=4):
    # خطوط مائلة داخل مستطيل (تُقصّ بالمستطيل)
    lay = Image.new('L', (W * S, H * S), 0); ld = ImageDraw.Draw(lay)
    k = -h
    while k < w + h:
        ld.line([s(x0 + k), s(y0 + h), s(x0 + k + h), s(y0)], fill=int(255 * a), width=s(lw)); k += gap
    mask = Image.new('L', (W * S, H * S), 0); ImageDraw.Draw(mask).rectangle([s(x0), s(y0), s(x0 + w), s(y0 + h)], fill=255)
    arr = np.minimum(np.array(lay), np.array(mask))
    col = Image.new('RGBA', (W * S, H * S), hexc(color) + (255,)); col.putalpha(Image.fromarray(arr.astype('uint8')))
    return col

def light(top, bot, accent, accent2, band, kind, hdr=None):
    """خلفية المحتوى: شريط عنوان داكن متدرج (0 – 1.75 بوصة) بزخارف هندسية، وجسم فاتح بتدرج وأشكال خافتة في الأطراف.
    hdr = (لون بداية الشريط، لون نهايته) — يتغير بتغير نوع الشريحة ويبقى الأسلوب موحدًا."""
    h1, h2 = hdr or ('0B2A4A', '12406E')
    c = Canvas(grad(top, bot, 'v'))
    band_h = int(H * 1.75 / 7.5)
    # أشكال الجسم الخافتة (خلف المحتوى، بشفافية منخفضة)
    def body(d, s):
        ring_cluster(d, s, 40, H - 20, accent, 120, 4, 90, 0.10, 3)
        ring_cluster(d, s, W - 30, band_h + 150, accent2, 90, 3, 80, 0.07, 3)
        dots(d, s, W - 230, H - 100, 7, 3, 26, accent, 0.20)
        d.polygon([(s(W), s(H - 150)), (s(W), s(H)), (s(W - 250), s(H))], fill=rgba(accent, 0.07))
        d.rectangle([s(0), s(band_h), s(8), s(H)], fill=rgba(accent, 0.55))
    c.shapes(body)
    # شريط العنوان: تدرج أفقي من الداكن إلى الأفتح
    bimg = grad(h2, h1, 'h', W, band_h).convert('RGBA'); c.img.alpha_composite(bimg, (0, 0))
    def head(d, s):
        if kind in ('rings', 'hex'): pass
        ring_cluster(d, s, 150, 40, 'FFFFFF', 70, 6, 78, 0.15, 3)
        ring_cluster(d, s, 760, band_h + 40, accent2 if accent2 else 'FFFFFF', 60, 3, 70, 0.0, 3)
        for (x, y, r, a, f) in [(430, 60, 50, 0.16, False), (520, 150, 34, 0.22, True), (330, 160, 24, 0.14, False)]:
            hexagon(d, s, x, y, r, 'FFFFFF', a, fill=f, width=3)
        dots(d, s, 600, 30, 8, 2, 26, 'FFFFFF', 0.20)
        # خط ذهبي أسفل الشريط
        d.rectangle([s(0), s(band_h - 5), s(W), s(band_h)], fill=rgba('FFD54A', 0.90))
        d.rectangle([s(W - 420), s(band_h - 5), s(W), s(band_h)], fill=rgba(accent, 0.95))
    c.shapes(head)
    return c

def dark(c1, c2, c3, accent, gold, kind):
    c = Canvas(grad(c1, c2, 'd'))
    glow = Image.new('RGBA', (W, H), (0, 0, 0, 0)); gd = ImageDraw.Draw(glow)
    gd.ellipse([int(W * 0.45), int(H * 0.15), int(W * 1.25), int(H * 1.35)], fill=hexc(c3) + (150,))
    c.img.alpha_composite(glow.filter(ImageFilter.GaussianBlur(120)))
    def deco(d, s):
        if kind == 'cover':
            ring_cluster(d, s, 1380, 760, 'FFFFFF', 110, 7, 95, 0.16, 3)
            for (x, y, r, a, f) in [(215, 200, 120, 0.10, True), (95, 420, 70, 0.14, False), (310, 640, 95, 0.12, False), (150, 780, 48, 0.22, True)]:
                hexagon(d, s, x, y, r, 'FFFFFF' if not f else accent, a, fill=f, width=3)
            dots(d, s, 120, 60, 9, 2, 28, 'FFFFFF', 0.22)
            d.rectangle([s(0), s(0), s(30), s(H)], fill=rgba(accent, 0.95))
            d.rectangle([s(30), s(0), s(36), s(H)], fill=rgba(gold, 0.85))
        else:
            ring_cluster(d, s, 1500, 110, 'FFFFFF', 90, 6, 85, 0.15, 3)
            ring_cluster(d, s, 90, 860, accent, 70, 5, 70, 0.22, 3)
            dots(d, s, 160, 70, 8, 2, 28, 'FFFFFF', 0.20)
            d.rectangle([s(0), s(0), s(W), s(10)], fill=rgba(accent, 0.95))
            d.rectangle([s(W - 280), s(0), s(W), s(10)], fill=rgba(gold, 0.9))
    c.shapes(deco)
    return c

SPECS = {
    # اسم: (دالة، وسائط)
    'cover':    lambda: dark('0B2A4A', '12406E', '0D9488', '0D9488', 'FFD54A', 'cover'),
    'close':    lambda: dark('0B2A4A', '0F3A66', '0A6E75', '0D9488', 'FFD54A', 'close'),
    'exec':     lambda: light('F5F9FE', 'E4EDF8', '12406E', '0D9488', 'D3E3F6', 'rings', ('0B2A4A', '16508F')),
    'overview': lambda: light('F4F8FB', 'E3EEF5', '0D9488', '12406E', 'CFE8E8', 'grid', ('0B2A4A', '0A6E75')),
    'domain':   lambda: light('F6F9FD', 'E8EFF8', '1570EF', '12406E', 'D8E6FA', 'hex', ('0F3A66', '1D63B8')),
    'strength': lambda: light('F3FAF6', 'E1F2E9', '079455', '0D9488', 'CDEBD9', 'wave', ('053F30', '0A8A52')),
    'gap':      lambda: light('FFF9F1', 'FCEBD6', 'DC6803', 'B54708', 'FBDDB5', 'tri', ('6B2A0B', 'C45A05')),
    'plan':     lambda: light('F7F6FD', 'E8E6F7', '5B2A86', '1570EF', 'DDD6F3', 'hex', ('351A57', '6A35A0')),
    'evidence': lambda: light('F2FAFA', 'DDF0F0', '0D9488', '0A6E75', 'C6E8E8', 'rings', ('083F46', '0E8E89')),
    'board':    lambda: light('F5F7FA', 'E3E9F1', '12406E', '5D6B7E', 'D2DCE9', 'grid', ('1B2B3F', '3B5578')),
    'appendix': lambda: light('FAFBFC', 'EEF1F5', '5D6B7E', '12406E', 'E3E8EF', 'tri', ('2B3A4F', '56657A')),
}

def main(out):
    items = []
    for k, f in SPECS.items():
        data = f().save(); items.append((k, data)); print(k, len(data) // 1024, 'KB', file=sys.stderr)
    js = ['/* مُولَّد آليًا بواسطة scripts/tools/build_deck_backgrounds.py — خلفيات «العرض القيادي» (JPEG 1600×900). لا تُعدَّل يدويًا. */',
          '(function (root, factory) {', "  if (typeof module === 'object' && module.exports) module.exports = factory();", '  else root.AnalysisExportBg = factory();',
          "})(typeof self !== 'undefined' ? self : this, function () {", "  'use strict';", '  return {']
    for k, d in items: js.append(f"    {k}: 'image/jpeg;base64,{base64.b64encode(d).decode()}',")
    js += ['  };', '});', '']
    open(out, 'w', encoding='utf8').write('\n'.join(js))
    # معاينة للفحص البصري
    for k, d in items: open(f'/tmp/claude-0/-home-claude/cbd75894-3e8e-5c2a-86b2-f5f2180e6e77/scratchpad/bg_{k}.jpg', 'wb').write(d)

main(sys.argv[1] if len(sys.argv) > 1 else 'app/js/analysis-export-bg.js')
