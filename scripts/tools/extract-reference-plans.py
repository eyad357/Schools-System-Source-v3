#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
أداة تطوير (لا تُشحن): تستخرج خطط التحسين من ملفات Word المرجعية الأربعة وتقارنها بنسخ PDF المقابلة،
وتكتب fixtures ثابتة تُبنى منها مكتبة الخطط (scripts/tools/build-improvement-plans-data.js) وتعتمد عليها الاختبارات.

الاستعمال:
  python3 -I scripts/tools/extract-reference-plans.py <outDir> \
      gov-pm=<docx>:<pdf>  priv-pm=<docx>:<pdf>  gov-sec=<docx>:<pdf>  priv-sec=<docx>:<pdf>

المتطلبات: python-docx و pdftotext/pdfinfo (poppler). لا يُنفَّذ وقت التشغيل ولا يلزم لتشغيل الاختبارات
(الاختبارات تقرأ الـ fixtures الناتجة). الملفات المرجعية الأصلية ليست داخل المشروع.

ما تفعله الأداة (ولا تخمّن شيئًا):
  1) تقرأ كل بطاقة خطة من Word: (الرمز، النص الرسمي، المعيار، التوصية، الفريق، المبادرة، البرامج، الشواهد،
     فريق المتابعة، الفترة، مؤشر القياس، الاحتياجات، جدول قياس النواتج). لا تقرأ «الحالي/المستهدف» الموجودة في
     الملفات المرجعية لأنها درجات عيّنة لا تخص أي مدرسة (لا تُحفظ في الـ fixtures إطلاقًا).
  2) تقرأ جدول المؤشرات الملخّص في كل ملف (قائمة المؤشرات المعلنة).
  3) تقارن كل خطة في Word بصفحات PDF: النص العربي المستخرج من PDF المرجعي يفقد الياء الأخيرة وبعض الروابط
     (عيب في خط PDF المصدر)، لذلك تُقارَن «هياكل الكلمات» (الحروف عدا ا ل ي ى ن ر مرتبةً) لا النص الحرفي.
  4) تكتب audit: عدد الخطط في Word وPDF، الخطط الموجودة في أحدهما فقط، وعيوب المصدر المكتشفة (رموز مشوّهة…).
"""
import sys, os, re, json, hashlib, subprocess, unicodedata, collections

try:
    import docx
    from docx.table import Table
    from docx.text.paragraph import Paragraph
except Exception as e:  # pragma: no cover
    sys.exit('python-docx غير متوفر: ' + str(e))

CODE_LOOSE = re.compile(r'^[\d-]+$')
CODE_OK = re.compile(r'^\d-\d-\d-\d+$')
DROP = set('ايىنرل')


def sha256(p):
    h = hashlib.sha256()
    with open(p, 'rb') as f:
        for b in iter(lambda: f.read(1 << 20), b''):
            h.update(b)
    return h.hexdigest()


def blocks(d):
    for el in d.element.body.iterchildren():
        if el.tag.endswith('}p'):
            yield Paragraph(el, d)
        elif el.tag.endswith('}tbl'):
            yield Table(el, d)


def rows(t):
    out = []
    for r in t.rows:
        cells, prev = [], None
        for c in r.cells:
            if c._tc is prev:
                continue
            prev = c._tc
            cells.append(c.text.strip())
        out.append(cells)
    return out


def bullets(s):
    return [x.strip().lstrip('•').strip() for x in s.split('\n') if x.strip()]


def clean_rec(s):
    # عيب مصدر: عنوان «التوصيات» مكرر داخل الفقرة (التوصياتالتوصيات)
    return re.sub(r'\s+', ' ', (s or '').replace('التوصيات', '')).strip(' /\n') or None


def extract_docx(path):
    d = docx.Document(path)
    bs = [b for b in blocks(d) if not (isinstance(b, Paragraph) and not b.text.strip())]
    plans, summary, rec, i = [], [], None, 0
    while i < len(bs):
        b = bs[i]
        if isinstance(b, Paragraph):
            t = b.text.strip()
            if t and t.replace('التوصيات', '') == '':
                nxt = bs[i + 1]
                rec = clean_rec(nxt.text) if isinstance(nxt, Paragraph) else None
                i += 2
                continue
            i += 1
            continue
        R = rows(b)
        # جدول المؤشرات الملخّص
        if len(R) > 2 and any(r and r[0] == 'الرمز' for r in R[:3]):
            for r in R:
                if r and len(r) >= 2 and CODE_LOOSE.match(r[0]) and len(r[1]) > 8:
                    summary.append({'codeInSource': r[0], 'text': re.sub(r'\s+', ' ', r[1]).strip()})
        if len(R) == 1 and len(R[0]) == 1 and R[0][0].startswith('التوصيات'):
            rec = clean_rec(R[0][0]); i += 1; continue
        hdr, rec_tbl = None, None
        if len(R) == 2 and len(R[1]) >= 3 and CODE_LOOSE.match(R[1][0]) and R[0] and R[0][0].startswith('التوصيات') and R[1][2].startswith('الحالي'):
            rec_tbl, hdr = R[0][0], R[1]
        elif len(R) == 1 and len(R[0]) >= 4 and CODE_LOOSE.match(R[0][0]) and R[0][2].startswith('الحالي'):
            hdr = R[0]
        if hdr:
            txt, _, std = hdr[1].partition('\n')
            cur = {'codeInSource': hdr[0], 'text': re.sub(r'\s+', ' ', txt).strip(), 'std': std.replace('·', '').strip(),
                   'rec': clean_rec(rec_tbl) if rec_tbl else rec}
            rec = None
            j = i + 1
            tr = rows(bs[j]); cur['team'] = [c for c in tr[0][1:] if c]; j += 1
            pr = rows(bs[j]); assert pr[0][0] == 'المبادرات', (cur['codeInSource'], pr[0])
            cur['init'] = pr[1][0]; cur['prog'] = bullets(pr[1][1]); cur['evid'] = bullets(pr[1][2]); j += 1
            fr = rows(bs[j]); assert fr[0][0].startswith('الفريق المكلف بالمتابعة'), (cur['codeInSource'], fr[0])
            cur['ftm'] = fr[1][0]; cur['per'] = fr[1][1]; cur['kpi'] = fr[1][2]; cur['need'] = fr[1][3] if len(fr[1]) > 3 else ''
            if len(fr) > 2:
                cur['meas'] = [x[0] for x in fr[4:]] if len(fr) > 4 else []
            else:
                j += 1; mr = rows(bs[j]); cur['meas'] = [x[0] for x in mr[2:]]
            plans.append(cur); i = j + 1
            continue
        i += 1
    return plans, summary


# ── مقارنة PDF بالهيكل الحرفي للكلمات ─────────────────────────────
def norm(t):
    t = unicodedata.normalize('NFKC', t)
    t = re.sub('[ً-ٰٟـ]', '', t)
    t = t.replace('ی', 'ي').replace('ې', 'ي').replace('ے', 'ي').replace('ک', 'ك')
    return (t.replace('أ', 'ا').replace('إ', 'ا').replace('آ', 'ا').replace('ى', 'ي')
             .replace('ة', 'ه').replace('ؤ', 'و').replace('ئ', 'ي'))


def words(t):
    out = collections.Counter()
    for w in re.findall('[ء-ي]{3,}', norm(t)):
        k = ''.join(sorted(ch for ch in w if ch not in DROP))
        if len(k) >= 2:
            out[k] += 1
    return out


def pdf_pages(path):
    info = subprocess.run(['pdfinfo', path], capture_output=True, text=True).stdout
    n = int(re.search(r'Pages:\s+(\d+)', info).group(1))
    pg = []
    for i in range(1, n + 1):
        pg.append(subprocess.run(['pdftotext', '-f', str(i), '-l', str(i), path, '-'], capture_output=True, text=True).stdout)
    return n, pg


def plan_words(p):
    flat = lambda v: ' '.join(v) if isinstance(v, list) else (v or '')
    return words(' '.join(flat(p.get(k)) for k in ('text', 'rec', 'init', 'prog', 'evid', 'kpi')))


def missing_ratio(p, pagewords):
    W = plan_words(p); tot = sum(W.values()) or 1
    best = 1.0
    for i, pg in enumerate(pagewords):
        for c in ([pg] + ([pg + pagewords[i + 1]] if i + 1 < len(pagewords) else [])):
            best = min(best, sum(max(0, v - c.get(k, 0)) for k, v in W.items()) / tot)
    return round(best, 3)


def main():
    out = sys.argv[1]
    specs = {}
    for a in sys.argv[2:]:
        k, v = a.split('=', 1); d, p = v.split(':', 1); specs[k] = (d, p)
    meta = {'gov-pm': ('الابتدائي ـ متوسط ـ حكومي', 'gov', 'pm'), 'priv-pm': ('الابتدائي ـ متوسط ـ أهلي', 'private', 'pm'),
            'gov-sec': ('ثانوي ـ حكومي', 'gov', 'sec'), 'priv-sec': ('ثانوي ـ أهلي', 'private', 'sec')}
    os.makedirs(out, exist_ok=True)
    allplans, audit = {}, {'cases': {}, 'defects': [], 'note': 'الدرجات في الملفات المرجعية عيّنة؛ لم تُنقل إلى الـ fixtures.'}
    pagew = {}
    for case, (dp, pp) in specs.items():
        plans, summary = extract_docx(dp)
        n, pages = pdf_pages(pp)
        pagew[case] = [words(t) for t in pages]
        blocks_n = sum(len(re.findall('بالمتابعة', t)) for t in pages)
        for p in plans:
            code = p['codeInSource']
            p['code'] = code if CODE_OK.match(code) else None   # الرمز المشوَّه يُصحَّح لاحقًا بهوية النص في المُنشئ (لا هنا)
        allplans[case] = (plans, summary, dp, pp, n, blocks_n)
    for case, (plans, summary, dp, pp, n, blocks_n) in allplans.items():
        label, typ, stg = meta[case]
        fx = {'case': case, 'label': label, 'schoolType': typ, 'stage': stg,
              'sources': {'docx': {'sha256': sha256(dp), 'bytes': os.path.getsize(dp)}, 'pdf': {'sha256': sha256(pp), 'bytes': os.path.getsize(pp), 'pages': n}},
              'summaryIndicators': summary, 'plans': plans}
        json.dump(fx, open(os.path.join(out, case + '.json'), 'w', encoding='utf8'), ensure_ascii=False, indent=1)
        # حضور كل خطة Word في PDF المقابل، وكل خطة من الحالات الأخرى (لاكتشاف ما يوجد في PDF فقط)
        own = [{'code': p['codeInSource'], 'text': p['text'], 'missingWordRatio': missing_ratio(p, pagew[case])} for p in plans]
        seen = {re.sub(r'\s+', ' ', p['text']) for p in plans}
        extra = []
        for oc, (oplans, *_r) in allplans.items():
            if oc == case: continue
            for p in oplans:
                t = re.sub(r'\s+', ' ', p['text'])
                if t in seen: continue
                r = missing_ratio(p, pagew[case])
                if r <= 0.12:  # عتبة ضوضاء الاستخراج (أكبر قيمة لخطة مطابقة فعلًا 0.10)
                    extra.append({'text': p['text'], 'codeInOtherSource': p['codeInSource'], 'foundInCase': oc, 'missingWordRatio': r})
                    seen.add(t)
        audit['cases'][case] = {'label': label, 'docxPlans': len(plans), 'pdfPlanBlocks': blocks_n, 'pdfPages': n,
                                'summaryIndicatorRows': len(summary), 'summaryDistinctCodes': len({s['codeInSource'] for s in summary}),
                                'docxPlansMaxMissingRatioInOwnPdf': max(x['missingWordRatio'] for x in own),
                                'docxPlansNotFoundInOwnPdf': [x for x in own if x['missingWordRatio'] > 0.12],
                                'pdfOnlyPlans': extra}
        for p in plans:
            if p['code'] is None:
                audit['defects'].append({'case': case, 'kind': 'BAD_CODE_IN_HEADER', 'codeInSource': p['codeInSource'], 'text': p['text']})
    json.dump(audit, open(os.path.join(out, 'reference-audit.json'), 'w', encoding='utf8'), ensure_ascii=False, indent=1)
    print(json.dumps({c: {k: v for k, v in a.items() if k in ('docxPlans', 'pdfPlanBlocks', 'pdfOnlyPlans')} for c, a in audit['cases'].items()}, ensure_ascii=False, indent=1)[:3000])


if __name__ == '__main__':
    main()
