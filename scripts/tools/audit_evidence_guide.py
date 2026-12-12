#!/usr/bin/env python3
"""تدقيق مستقل لاكتمال استخراج دليل الشاهد من ملفات PDF الأربعة (أداة تطوير: تحتاج pdfplumber).

يتحقق، لكل ملف، من أن:
  1) عدد علامات ◈ في الـPDF (وهي بداية كل شاهد/سجل/وثيقة) = مجموع العناصر المستخرجة في JSON  (لا شيء مفقود).
  2) كل حرف عربي في JSON موجود في صفحات الـPDF (لا شيء مُختلَق).
  3) رمز كل مؤشر موجود فعلًا في الصفحة المسجَّلة كمصدر له (صحة مرجع الصفحة).
يطبع تقريرًا ويخرج برمز 1 عند أي فرق.
usage: audit_evidence_guide.py <evidence-guide.json> <dir-with-guide-d1..d4.pdf>
"""
import json, re, sys, unicodedata
from collections import Counter
import pdfplumber

def norm(s):
    s = unicodedata.normalize('NFKC', s)
    return re.sub(r'[\sً-ٰٟـ‎‏‪-‮]', '', s)

def main(jpath, pdir):
    D = json.load(open(jpath, encoding='utf8'))
    bad = 0
    for d in '1234':
        ents = [e for e in D['indicators'].values() if e['domain'] == d]
        with pdfplumber.open(f'{pdir}/guide-d{d}.pdf') as pdf:
            markers = sum(1 for p in pdf.pages for c in p.chars if c['text'] == '◈')
            allc = Counter(); pagetxt = {}
            for i, p in enumerate(pdf.pages, 1):
                t = ''.join(c['text'] for c in p.chars); allc.update(norm(t)); pagetxt[i] = norm(t)
        items = sum(len(e['evidences']) + len(e['records']) + len(e['documents']) for e in ents)
        jc = Counter()
        for e in ents:
            for t in [e['code'], e['standard'], e['text']] + e['documents'] + e['records'] + [x['text'] for x in e['evidences']]:
                jc.update(norm(t))
        invented = ''.join(k * v for k, v in (jc - allc).items())
        wrongpage = [e['code'] for e in ents if not any(norm(e['code']) in pagetxt.get(pg, '') or norm(e['code'])[::-1] in pagetxt.get(pg, '')
                                                          for pg in range(e['source']['page'], e['source']['pageEnd'] + 1))]
        ok = markers == items and not invented and not wrongpage
        bad += 0 if ok else 1
        print(f'domain {d}: indicators={len(ents)} markers_in_pdf={markers} items_extracted={items} '
              f'chars_not_in_pdf={len(invented)} wrong_source_page={wrongpage} -> {"OK" if ok else "MISMATCH"}')
    sys.exit(1 if bad else 0)

main(sys.argv[1], sys.argv[2])
