#!/usr/bin/env python3
"""أداة تطوير (تُشغَّل مرة واحدة، ليست جزءًا من التطبيق وقت التشغيل):
تقرأ ملفات PDF الأربعة «ربط مؤشرات التقويم المدرسي بالوثائق والسجلات والشواهد»
وتكتب server/data/evidence-guide.json وتنسخ الملفات إلى server/data/evidence-guide/.

الاستعمال:  python3 scripts/tools/build_evidence_guide.py <pdf> <pdf> <pdf> <pdf>
المتطلبات (للتطوير فقط): pdfplumber
"""
import sys, os, json, shutil, hashlib, datetime, pdfplumber, logging
sys.path.insert(0, os.path.dirname(__file__))
import parse_evidence_guide as P
logging.getLogger('pdfminer').setLevel(logging.ERROR)
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
OUT_JSON = os.path.join(ROOT, 'server', 'data', 'evidence-guide.json')
OUT_DIR = os.path.join(ROOT, 'server', 'data', 'evidence-guide')

def main(pdfs):
    os.makedirs(OUT_DIR, exist_ok=True)
    indicators = {}; files = {}
    for f in pdfs:
        items = P.parse_domain(f)
        doms = {it['code'].split('-')[0] for it in items}
        assert len(doms) == 1, f'{f}: أكثر من مجال {doms}'
        d = doms.pop()
        assert d not in files, f'المجال {d} مكرر'
        for it in items:
            assert it['code'] not in indicators, 'رمز مكرر ' + it['code']
            warn = [w for w in it['_warn'] if not w.startswith('ITEM_ALIGN')]
            assert not warn, (it['code'], warn)
            assert it['ev_header_n'] == len(it['evidences']), (it['code'], it['ev_header_n'], len(it['evidences']))
            assert it['text'] and it['docs'] and it['records'], it['code']
            pg = it['pages']
            indicators[it['code']] = {
                'code': it['code'], 'domain': d, 'standard': it['standard'], 'text': it['text'],
                'documents': it['docs'], 'records': it['records'],
                'evidences': [{'n': e['n'], 'text': e['text']} for e in it['evidences']],
                'source': {'file': f'guide-d{d}.pdf', 'page': it['page'], 'pageEnd': pg[-1] if pg else it['page']},
            }
        name = f'guide-d{d}.pdf'
        shutil.copyfile(f, os.path.join(OUT_DIR, name))
        sha = hashlib.sha256(open(f, 'rb').read()).hexdigest()
        with pdfplumber.open(f) as pdf: n = len(pdf.pages)
        files[d] = {'file': name, 'pages': n, 'sha256': sha, 'indicatorCount': sum(1 for v in indicators.values() if v['domain'] == d)}
    data = {
        'version': 1,
        'generatedAt': datetime.date.today().isoformat(),
        'meta': {
            'title': 'ربط مؤشرات التقويم المدرسي بالوثائق والسجلات والشواهد',
            'producer': 'إدارة التعليم بمحافظة الأحساء — إدارة أداء التعليم — الفريق التنفيذي للممارسات الإشرافية',
            'author': 'فكرة وإعداد وتصميم وتطوير الأداة: أ. فاطمة بنت محمد الحسين',
            'scope': '49 مؤشرًا للتعليم العام (الحكومي)',
            'sources': 'أداة تحليل الوثائق (هيئة تقويم التعليم والتدريب، سبتمبر 2023م) · الدليل الإجرائي للتقويم المدرسي الذاتي — الإصدار الثالث (1448هـ / 2026م)',
        },
        'files': files,
        'indicators': dict(sorted(indicators.items())),
    }
    json.dump(data, open(OUT_JSON, 'w', encoding='utf8'), ensure_ascii=False, indent=1)
    print('indicators:', len(indicators), 'files:', {k: v['indicatorCount'] for k, v in files.items()})

if __name__ == '__main__':
    main(sys.argv[1:])
