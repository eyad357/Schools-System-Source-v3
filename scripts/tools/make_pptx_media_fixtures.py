#!/usr/bin/env python3
"""يولّد ملفات PPTX اختبارية صغيرة (صور PNG/TIFF + فيديو WebM/MP4) لاختبار عارض العروض: node scripts/ui-pptx-media-e2e.js
يُشغَّل من الاختبار تلقائيًا إلى مجلد مؤقت (لا يُكتب شيء داخل المشروع). المتطلبات: python-pptx, Pillow, ffmpeg."""
import os, subprocess, sys
from PIL import Image, ImageDraw
from pptx import Presentation
from pptx.util import Inches

out = sys.argv[1]; os.makedirs(out, exist_ok=True)
tmp = os.path.join(out, '_src'); os.makedirs(tmp, exist_ok=True)

def img(name, size=(240, 160), color=(200, 60, 60), mode='RGB', **save):
    im = Image.new(mode, size, color); d = ImageDraw.Draw(im); ink = 255 if mode == 'L' else (255, 255, 255); d.rectangle([10, 10, size[0] - 10, size[1] - 10], outline=ink); d.text((20, 20), name, fill=ink)
    p = os.path.join(tmp, name); im.save(p, **save); return p

png = img('a.png')
tif_raw = img('raw.tif', color=(30, 140, 60))
tif_pack = img('pack.tif', color=(30, 60, 160), compression='packbits')
tif_rgba = img('rgba.tif', color=(220, 180, 20, 128), mode='RGBA')
tif_gray = img('gray.tif', color=128, mode='L')
tif_lzw = img('lzw.tif', color=(120, 40, 160), compression='tiff_lzw')

def ff(dst, *args):
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=duration=1:size=160x120:rate=10', *args, dst], check=True)
webm = os.path.join(tmp, 'ok.webm'); ff(webm, '-c:v', 'libvpx', '-b:v', '200k')                  # VP8: يدعمه Chromium/Electron
mp4bad = os.path.join(tmp, 'bad.mp4'); ff(mp4bad, '-c:v', 'mpeg4', '-pix_fmt', 'yuv420p')       # MPEG-4 Part 2: لا يدعمه Chromium

def deck(path, items):
    prs = Presentation(); prs.slide_width = Inches(10); prs.slide_height = Inches(5.625)
    for title, pics, vids in items:
        s = prs.slides.add_slide(prs.slide_layouts[6])
        tb = s.shapes.add_textbox(Inches(.3), Inches(.2), Inches(9), Inches(.6)); tb.text_frame.text = title
        x = .3
        for p in pics: s.shapes.add_picture(p, Inches(x), Inches(1.0), Inches(2.0), Inches(1.4)); x += 2.2
        x = .3
        for v, mt in vids: s.shapes.add_movie(v, Inches(x), Inches(2.8), Inches(3), Inches(2.2), poster_frame_image=png, mime_type=mt); x += 3.2
    prs.save(os.path.join(out, path))

deck('a_text_images.pptx', [('شريحة نصوص وصور', [png, tif_raw], []), ('شريحة ثانية', [tif_pack, tif_rgba, tif_gray], [])])
deck('b_video_webm.pptx', [('فيديو WebM', [], [(webm, 'video/webm')])])
deck('c_images_video.pptx', [('صور وفيديو', [png, tif_raw], [(webm, 'video/webm')])])
deck('عرض تقديمي اختبار 1.pptx', [('اسم عربي ومسافات', [tif_raw], [(webm, 'video/webm')])])
deck('e_unsupported_video.pptx', [('ترميز غير مدعوم', [png], [(mp4bad, 'video/mp4')])])
deck('f_tiff_lzw.pptx', [('TIFF بضغط غير مدعوم', [tif_lzw, png], [])])
print('OK', sorted(f for f in os.listdir(out) if f.endswith('.pptx')))
