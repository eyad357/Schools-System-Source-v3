#!/usr/bin/env python3
"""ملفات اختبار ثابتة (بذرة عشوائية ثابتة) للمرحلة 4 — تُنشأ في مجلد مؤقت فقط: PDF 40/200 + ممسوح + صورة كبيرة،
Word طويل، Excel متعدد الأوراق، PowerPoint بفيديو، فيديو وصوت مستقلان. الاستخدام: python3 make_phase4_fixtures.py <out_dir>
المتطلبات: reportlab, Pillow, numpy, python-docx, openpyxl, python-pptx, ffmpeg."""
import os, sys, random, subprocess
here = os.path.dirname(os.path.abspath(__file__)); out = sys.argv[1]; os.makedirs(out, exist_ok=True)
subprocess.run([sys.executable, os.path.join(here, 'make_perf_fixtures.py'), out, '40', '200'], check=True, stdout=subprocess.DEVNULL)
random.seed(11)
W = ['مدرسة', 'شاهد', 'مؤشر', 'تقويم', 'اعتماد', 'خطة', 'تحسين', 'نتائج', 'معيار', 'تعلم', 'قيادة', 'بيئة', 'school', 'evidence']
# Word طويل: ~150 صفحة تقريبًا (عناوين + فقرات + جداول)
from docx import Document
d = Document()
for i in range(1, 121):
    d.add_heading(f'القسم {i}', level=1 if i % 10 == 1 else 2)
    for _ in range(8): d.add_paragraph(' '.join(random.choice(W) for _ in range(random.randint(60, 110))))
    if i % 6 == 0:
        t = d.add_table(rows=8, cols=5); t.style = 'Table Grid'
        for r in t.rows:
            for c in r.cells: c.text = ' '.join(random.choice(W) for _ in range(3))
d.save(os.path.join(out, 'long.docx'))
# Excel: 6 أوراق × 3000 صف × 14 عمودًا
from openpyxl import Workbook
wb = Workbook(); wb.remove(wb.active)
for s in range(6):
    ws = wb.create_sheet(f'جدول {s + 1}'); ws.append([f'عمود {c}' for c in range(14)])
    for r in range(3000): ws.append([random.choice(W) if c % 3 == 0 else round(random.random() * 1000, 2) for c in range(14)])
wb.save(os.path.join(out, 'multi.xlsx'))
# فيديو وصوت مستقلان (بضع ثوانٍ، حجم صغير)
def ff(dst, src, *a): subprocess.run(['ffmpeg', '-v', 'error', '-y', *src, *a, dst], check=True)
ff(os.path.join(out, 'clip.webm'), ['-f', 'lavfi', '-i', 'testsrc=duration=20:size=640x360:rate=15', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=20'], '-c:v', 'libvpx', '-b:v', '300k', '-c:a', 'libvorbis', '-shortest')
ff(os.path.join(out, 'sound.ogg'), ['-f', 'lavfi', '-i', 'sine=frequency=330:duration=30'], '-c:a', 'libvorbis')
# PowerPoint بفيديو (مولّد المرحلة PPTX الموجود)
pp = os.path.join(out, '_pp'); subprocess.run([sys.executable, os.path.join(here, 'make_pptx_media_fixtures.py'), pp], check=True, stdout=subprocess.DEVNULL)
import shutil; shutil.copy(os.path.join(pp, 'c_images_video.pptx'), os.path.join(out, 'video-deck.pptx'))
print('OK', sorted(f for f in os.listdir(out) if not f.startswith('_')))
