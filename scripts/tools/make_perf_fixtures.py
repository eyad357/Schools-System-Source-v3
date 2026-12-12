#!/usr/bin/env python3
"""ملفات اختبار أداء اصطناعية آمنة (PDF نصي/ممسوح/كبير + صورة كبيرة) — تُنشأ في مجلد مؤقت فقط.
المتطلبات: reportlab, Pillow. الاستخدام: python3 make_perf_fixtures.py <out_dir> [text_pages] [big_pages]"""
import os, sys, random
from PIL import Image, ImageDraw
from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas

out = sys.argv[1]; os.makedirs(out, exist_ok=True)
tp = int(sys.argv[2]) if len(sys.argv) > 2 else 40
bp = int(sys.argv[3]) if len(sys.argv) > 3 else 200
random.seed(7)

def text_pdf(path, pages, marker):
    c = canvas.Canvas(path, pagesize=A4)
    for p in range(1, pages + 1):
        c.setFont('Helvetica-Bold', 18); c.drawString(60, 790, f'{marker} - page {p}')
        c.setFont('Helvetica', 10)
        for i in range(55): c.drawString(60, 760 - i * 13, f'{marker} line {i} ' + ' '.join(random.choice(['alpha', 'beta', 'gamma', 'delta', 'omega', 'school', 'evidence', 'indicator']) for _ in range(12)))
        c.showPage()
    c.save()

text_pdf(os.path.join(out, 'text-A.pdf'), tp, 'DOC-A')
text_pdf(os.path.join(out, 'text-B.pdf'), 12, 'DOC-B')
text_pdf(os.path.join(out, 'big.pdf'), bp, 'BIG')

# ممسوح ضوئيًا: صور فقط (لا طبقة نص)
pages = []
for p in range(10):
    im = Image.new('L', (1240, 1754), 245); d = ImageDraw.Draw(im)
    for i in range(60): d.text((80, 80 + i * 26), 'scan page %d line %d ' % (p, i) + 'x' * random.randint(20, 80), fill=random.randint(0, 80))
    for _ in range(3000): d.point((random.randint(0, 1239), random.randint(0, 1753)), fill=random.randint(150, 230))
    pages.append(im.convert('RGB'))
pages[0].save(os.path.join(out, 'scan.pdf'), save_all=True, append_images=pages[1:], resolution=150)

# صورة كبيرة (6000×4000 مع ضوضاء ⇒ حجم ملف كبير نسبيًا)
import numpy as np
arr = (np.random.RandomState(3).randint(0, 255, (4000, 6000, 3), dtype='uint8') // 2 + 64).astype('uint8')
Image.fromarray(arr).save(os.path.join(out, 'big-image.jpg'), quality=88)
print('OK', sorted(os.listdir(out)))
