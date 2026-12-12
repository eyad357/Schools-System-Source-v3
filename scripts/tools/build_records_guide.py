# -*- coding: utf-8 -*-
"""
يبني بيانات «دليل السجلات» (JSON منظّم) من الملف المحلي «ربط المؤشرات بالسجلات.pdf» فقط.
  python3 scripts/tools/build_records_guide.py "<المصدر.pdf>"
الناتج: server/data/records-guide/records-guide.json  (يُحزَّم مع التطبيق ضمن server/**)

- يبدأ من أول ظهور فعلي للعنوان «خطة المدرسة التشغيلية» (عنوان وثيقة) ويستمر إلى نهاية الملف؛ لا يُخزَّن أي محتوى سابق.
- يفهم بنية الملف: مجموعة ← وثيقة ← سجل ← بنود (نقاط) + أرقام المؤشرات المرتبطة، ويجمع ما يمتد عبر الصفحات في السجل نفسه.
- يصحح عيوب استخراج النص العربي من PDF المطبوع من Chrome (حروف «لأ/لا» المدمجة، مسافات وهمية داخل الكلمات، التنوين).
- يتحقق من النتيجة (أعداد الوثائق والسجلات الفريدة، وانتماء الأرقام لقائمة المؤشرات) ويتوقف بخطأ واضح عند أي تعارض.
- أداة بناء فقط (تحتاج PyMuPDF)، غير مضمَّنة في التطبيق.
"""
import sys, os, re, json, hashlib, unicodedata
import pymupdf

SRC = sys.argv[1]
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..'))
OUT = os.path.join(ROOT, 'server', 'data', 'records-guide', 'records-guide.json')
START_TITLE = 'خطة المدرسة التشغيلية'
AR_MARK = re.compile('[ً-ْ]')
EMOJI_FONT = 'Type3'

def nfkc(s): return unicodedata.normalize('NFKC', s)

MARKS = '\u064B\u064C\u064D\u064E\u064F\u0650\u0651\u0652'

def fix_chars(chars):
    """يصحح تسلسل أحرف مقطع (ترتيبها منطقي داخل الكلمة، وترتيب الكلمات بصري)."""
    cs = [dict(c=c['c'], x0=c['bbox'][0], x1=c['bbox'][2]) for c in chars]
    W = lambda c: c['x1'] - c['x0']
    # 1) مسافة وهمية داخل كلمة (ألف فقدت رمزها): تتبعها حروف تقع على يسارها مباشرة؛ المسافة الحقيقية يليها حرف على يمينها
    for i, c in enumerate(cs[:-1]):
        nx = cs[i + 1]
        if c['c'] == ' ' and W(c) > 0.5 and nx['c'] not in MARKS and nx['x1'] <= c['x1'] + 0.1:
            c['c'] = 'ا'
    # 2) ألف المقدمة المفقودة قبل لام-ألف مدمجة في أول الكلمة (مثل «الاجتماعات»): فجوة بعرض ألف بين آخر الكلمة والمسافة التالية
    words = []; cur = []
    for c in cs:
        if c['c'] == ' ' and W(c) > 0.5:
            words.append(cur); cur = []; words.append([c])
        else:
            cur.append(c)
    words.append(cur)
    out_words = []
    for wi, w in enumerate(words):
        if len(w) == 1 and w[0]['c'] == ' ':
            out_words.append(w); continue
        if len(w) >= 2 and W(w[0]) < 0.05 and w[0]['c'] in 'أإآا' and w[1]['c'] == 'ل' and wi + 1 < len(words) and words[wi + 1] and words[wi + 1][0]['c'] == ' ':
            gap = words[wi + 1][0]['x0'] - max(c['x1'] for c in w)
            if 1.5 < gap < 3.5:
                w = [dict(c='ا', x0=0, x1=0.01 + 1)] + w   # ألف التعريف
        out_words.append(w)
    cs = [c for w in out_words for c in w]
    # 3) لام-ألف مدمجة: (ألف/همزة بعرض صفر) ثم لام -> لام ثم ألف
    out = []; i = 0
    while i < len(cs):
        c = cs[i]
        if i + 1 < len(cs) and W(c) < 0.05 and c['c'] in 'أإآا' and cs[i + 1]['c'] == 'ل':
            out.append('ل'); out.append(c['c']); i += 2; continue
        if W(c) < 0.05 and c['c'] in ' \u200b\u200c\u200d\ufeff':
            i += 1; continue
        out.append(c['c']); i += 1
    return ''.join(out)

TANWEEN_FIX = {}  # يُملأ من ملف التصحيحات: كلمات فقدت ألف/همزة التنوين في الاستخراج

def fix_marks(ch):
    """تُستخرج الحركة قبل حرفها؛ نعيدها بعد الحرف. وتنوين الفتح المنفصل يُعالَج بجدول مراجَع."""
    if ch and ch[0] == '\u064B':
        return ch  # يعالَج لاحقًا بالجدول
    out = []; pend = ''
    for c in ch:
        if c in MARKS and not out and not pend:
            pend = c; continue
        out.append(c)
        if pend and c not in MARKS:
            out.append(pend); pend = ''
    if pend: out.append(pend)
    return ''.join(out)

LTR_TOK = re.compile(r'^[\d٠-٩A-Za-z%\-+/.,·:]+$')
LEAD_MOVE = '،؛:؟!.)]»"'
TRAIL_MOVE = '([«'

def fix_punct(ch):
    """علامات الترقيم تُستخرج معكوسة الحافة: الفاصلة/القوس المغلق في أول المقطع تتبع الكلمة، والقوس المفتوح في آخره يسبقها."""
    if LTR_TOK.match(ch) or not re.search('[\u0600-\u06FF]', ch): return ch
    lead = ''
    while ch and ch[0] in LEAD_MOVE: lead += ch[0]; ch = ch[1:]
    trail = ''
    while ch and ch[-1] in TRAIL_MOVE: trail = ch[-1] + trail; ch = ch[:-1]
    return trail + ch + lead

def line_logical(parts):
    """parts: مقاطع السطر الواحد بترتيب ظهورها (كلمات مرتبة بصريًا يسار→يمين، وحروف كل كلمة بترتيب منطقي)."""
    chunks = []
    for t in parts:
        cs = [c for c in t.split(' ') if c != '']
        if chunks and cs and cs[0][0] in MARKS and cs[0][0] != '\u064B':
            chunks[-1] = chunks[-1] + cs[0]; cs = cs[1:]
        chunks.extend(cs)
    # وحدات: كل مقطع عربي وحدة، وأي تتابع من الأرقام/اللاتيني وحدة واحدة تحفظ ترتيبها الداخلي
    units = []; run = []
    for c in chunks:
        if LTR_TOK.match(c):
            run.append(c)
        else:
            if run: units.append(run); run = []
            units.append([fix_marks(fix_punct(c))])
    if run: units.append(run)
    res = []
    for u in reversed(units):
        res.extend(u)
    return res

def tidy(words):
    s = ' '.join(words)
    return s

# ───────────── قراءة الملف ─────────────
doc = pymupdf.open(SRC)
sha = hashlib.sha256(open(SRC, 'rb').read()).hexdigest()

class Item:  # عنصر نصي على الصفحة
    def __init__(s, **k): s.__dict__.update(k)

def span_kind(s):
    f, sz, col = s['font'], round(s['size'], 1), '%06x' % s['color']
    x1 = s['bbox'][2]
    if f.startswith('Tajawal-Bold') and sz == 9.8 and col == 'ababab': return 'group'
    if f.startswith('Tajawal-Bold') and sz == 9.8: return 'doc'
    if f.startswith('Tajawal-Bold') and sz == 9.0 and col == '333333': return 'record'
    if f.startswith('Tajawal-Regu') and sz == 8.6: return 'bullet'
    if f.startswith('Tajawal-Bold') and sz == 8.2 and x1 < 330: return 'codes'
    return 'other'

def read_items(pno, page):
    items = []
    dots = []
    for dr in page.get_drawings():
        r = dr['rect']
        if r.width < 5 and r.height < 5 and dr.get('fill') and r.x0 > 560:
            dots.append((r.y0 + r.y1) / 2)
    for b in page.get_text('rawdict')['blocks']:
        for l in b.get('lines', []):
            spans = l['spans']
            if all((s['font'].startswith('ArialMT') and s['color'] == 0) or s['font'].startswith(EMOJI_FONT) or ''.join(c['c'] for c in s['chars']).strip() == '' for s in spans) \
               and any(s['font'].startswith('ArialMT') and s['color'] == 0 for s in spans):
                continue  # رأس/تذييل المتصفح
            segs = []   # [kind, [spans]]
            emoji = False
            for s in spans:
                if s['font'].startswith(EMOJI_FONT): emoji = True; continue
                txt = ''.join(c['c'] for c in s['chars'])
                if txt.strip() == '': continue
                k = span_kind(s)
                if segs and segs[-1][0] == k and k in ('bullet', 'record', 'doc', 'group', 'other'):
                    segs[-1][1].append(s)
                else:
                    segs.append([k, [s]])
            for k, ss in segs:
                parts = [fix_chars(s['chars']) for s in ss]
                words = line_logical(parts)
                r0 = ss[0]
                items.append(Item(page=pno, x0=min(s['bbox'][0] for s in ss), x1=max(s['bbox'][2] for s in ss),
                                  y0=min(s['bbox'][1] for s in ss), y1=max(s['bbox'][3] for s in ss), size=round(r0['size'], 1),
                                  color='%06x' % r0['color'], font=r0['font'][:12], words=words, emoji=emoji and k in ('doc', 'record', 'group'), k=k))
    return items, sorted(dots)

stream = []
for pno, page in enumerate(doc, 1):
    its, dots = read_items(pno, page)
    for it in its: it.dots = dots
    stream.extend(sorted(its, key=lambda i: (i.y0, -i.x1)))

def kind(it): return it.k

# موضع البداية: أول عنوان وثيقة نصّه «خطة المدرسة التشغيلية»
start_idx = None
for i, it in enumerate(stream):
    if kind(it) == 'doc' and ' '.join(it.words) == START_TITLE:
        start_idx = i; break
if start_idx is None:
    sys.exit('تعذر العثور على بداية «%s» كعنوان وثيقة — لا تخمين.' % START_TITLE)
start_page = stream[start_idx].page
start_y = stream[start_idx].y0
stream = stream[start_idx:]

# ───────────── بناء البنية ─────────────
groups = []  # [{title, documents:[{title,color,records:[...]}]}]
cur_group = {'title': None, 'documents': []}; groups.append(cur_group)
cur_doc = None; cur_rec = None
last_dot_y = None; cur_bullet = None
footer = []
pending_title_cont = None
prev = None; last_rec_item = None
for it in stream:
    k = kind(it)
    text = ' '.join(it.words)
    if k == 'group':
        # آخر ما في الملف (تذييل الاعتماد) يظهر بالخط نفسه بعد آخر سجل
        if cur_rec is not None and it.page == doc.page_count and it.y0 > 250 and not it.emoji:
            footer.append((it.y0, text)); cur_rec = None; cur_doc = None; continue
        cur_group = {'title': text, 'documents': []}; groups.append(cur_group); cur_doc = None; cur_rec = None; cur_bullet = None; continue
    if k == 'doc':
        cur_doc = {'title': text, 'color': '#' + it.color, 'records': []}; cur_group['documents'].append(cur_doc); cur_rec = None; cur_bullet = None; continue
    if k == 'record':
        # عنوان سجل من سطرين: السطر الثاني مباشرة تحت الأول بالخط نفسه ولا رمز فيه
        if cur_rec is not None and not it.emoji and last_rec_item is not None and it.page == last_rec_item.page and 0 < it.y0 - last_rec_item.y0 < 16:
            cur_rec['name'] += ' ' + text; last_rec_item = it; continue
        cur_rec = {'name': text, 'bullets': [], 'codes': [], '_code_lines': []}; cur_doc['records'].append(cur_rec); cur_bullet = None; last_rec_item = it; prev = it; continue
    if k == 'bullet':
        cy = (it.y0 + it.y1) / 2
        above = [d for d in it.dots if d <= cy + 3]
        has_dot_here = any(abs(d - cy) <= 6 for d in it.dots)
        if has_dot_here and not (cur_bullet is not None and cur_bullet['dot'] == next(d for d in it.dots if abs(d - cy) <= 6) and cur_bullet['page'] == it.page):
            d = next(d for d in it.dots if abs(d - cy) <= 6)
            cur_bullet = {'dot': d, 'page': it.page, 'text': text}
            cur_rec['bullets'].append(cur_bullet)
        else:
            if cur_bullet is None: sys.exit('سطر بند بلا نقطة قبله في الصفحة %d: %s' % (it.page, text))
            cur_bullet['text'] += ' ' + text
        prev = it; continue
    if k == 'codes':
        cur_rec['_code_lines'].append(it); prev = it; continue
    if it.page == doc.page_count and it.y0 > 250:
        footer.append((it.y0, text)); prev = it; continue
    sys.exit('عنصر غير مصنَّف في الصفحة %d: %s' % (it.page, text))

# أرقام المؤشرات: كل سطر رموزه بترتيب بصري RTL؛ نعيد ترتيبها منطقيًا ونصل المقطوع عند الشرطة
def parse_codes(lines):
    toks = []
    for ln in sorted(lines, key=lambda i: (i.page, i.y0)):
        parts = [t for t in re.split(r'\s*·\s*', ' '.join(reversed(ln.words)).strip()) if t]
        # words محفوظة منطقيًا (معكوسة بالفعل)، لذا نعيد جمعها بالترتيب البصري ثم نعكس
        toks.append(parts)
    return toks

for g in groups:
    for d in g['documents']:
        for r in d['records']:
            lines = sorted(r.pop('_code_lines'), key=lambda i: (i.page, i.y0))
            seq = []
            for ln in lines:
                vis = ' '.join(ln.words)                    # ترتيب بصري (يسار→يمين) لأن الرموز تُحفظ بترتيبها
                parts = [p.strip() for p in vis.split('·') if p.strip()]
                seq.append(list(reversed(parts)))           # منطقي: من اليمين
            codes = []; carry = ''
            for parts in seq:
                for j, p in enumerate(parts):
                    p = p.replace(' ', '')
                    if carry:
                        p = carry + p; carry = ''
                    if p.endswith('-'):
                        carry = p; continue
                    codes.append(p)
            if carry: sys.exit('رقم مؤشر مقطوع بلا تتمة في السجل: ' + r['name'])
            r['codes'] = codes
            r['bullets'] = [re.sub(r'\s+', ' ', b['text']).strip() for b in r['bullets']]
            r['name'] = re.sub(r'\s+', ' ', r['name']).strip()

_f = []
for y, t in footer:
    if _f and abs(_f[-1][0] - y) < 4: _f[-1] = (_f[-1][0], _f[-1][1] + ' ' + t)
    else: _f.append((y, t))
footer = [t for _, t in _f]

# ───────────── تصحيحات مُراجَعة بصريًا (أخطاء استخراج معروفة) ─────────────
OVERRIDES_PATH = os.path.join(HERE, 'records_guide_overrides.json')
overrides = json.load(open(OVERRIDES_PATH, encoding='utf8')) if os.path.exists(OVERRIDES_PATH) else {}
used = set()
def apply_over(s):
    for bad, good in overrides.get('replace', {}).items():
        if bad in s:
            s = s.replace(bad, good); used.add(bad)
    return s
for g in groups:
    if g['title']: g['title'] = apply_over(g['title'])
    for d in g['documents']:
        d['title'] = apply_over(d['title'])
        for r in d['records']:
            r['name'] = apply_over(r['name']); r['bullets'] = [apply_over(b) for b in r['bullets']]
# أجزاء التذييل على السطر البصري نفسه تُدمج في سطر واحد
footer = [apply_over(f) for f in footer]
unused = set(overrides.get('replace', {})) - used
if unused: sys.exit('تصحيحات غير مستخدمة (راجعها): %s' % sorted(unused))
# سطور النسبة والمصادر في أسفل آخر صفحة (جهة الإعداد/مُعدّ الأداة/المصادر) لا تُعرض في «دليل السجلات» ولا تُخزَّن في بياناته.
FOOTER_DROPPED = footer
footer = []

# ───────────── التحقق ─────────────
docs_n = sum(len(g['documents']) for g in groups)
recs_n = sum(len(d['records']) for g in groups for d in g['documents'])
uniq = len({r['name'] for g in groups for d in g['documents'] for r in d['records']})
manifest = json.load(open(os.path.join(ROOT, 'server', 'data', 'evidence-manifest.json'), encoding='utf8'))
def collect_codes(o, acc):
    if isinstance(o, dict):
        for k, v in o.items():
            if re.fullmatch(r'\d-\d-\d-\d', k): acc.add(k)
            collect_codes(v, acc)
    elif isinstance(o, list):
        for v in o: collect_codes(v, acc)
    elif isinstance(o, str) and re.fullmatch(r'\d-\d-\d-\d', o): acc.add(o)
known = set(); collect_codes(manifest, known)
bad = sorted({c for g in groups for d in g['documents'] for r in d['records'] for c in r['codes'] if not re.fullmatch(r'\d-\d-\d-\d', c) or (known and c not in known)})
print('مجموعات:', len(groups), '| وثائق:', docs_n, '| سجلات (مواضع):', recs_n, '| سجلات فريدة:', uniq, '| رموز المؤشرات المعروفة في البرنامج:', len(known))
if bad: sys.exit('أرقام مؤشرات غير صالحة/غير معروفة: %s' % bad)
empty = [r['name'] for g in groups for d in g['documents'] for r in d['records'] if not r['bullets'] or not r['codes']]
if empty: sys.exit('سجلات بلا بنود أو بلا أرقام: %s' % empty)
# كل نقطة (bullet) مرسومة في الملف بعد البداية يجب أن تقابل بندًا واحدًا
dots_after = 0
for pno, page in enumerate(doc, 1):
    if pno < start_page: continue
    for dr in page.get_drawings():
        r = dr['rect']
        if r.width < 5 and r.height < 5 and dr.get('fill') and r.x0 > 560:
            if pno == start_page and r.y1 < start_y: continue
            dots_after += 1
bul_n = sum(len(r['bullets']) for g in groups for d in g['documents'] for r in d['records'])
if dots_after != bul_n: sys.exit('عدد النقاط المرسومة (%d) لا يطابق عدد البنود المستخرجة (%d)' % (dots_after, bul_n))
print('بنود:', bul_n, '(مطابقة لعدد النقاط المرسومة في الملف)')
meta = {'source': os.path.basename(SRC), 'sourceSha256': sha, 'sourcePages': doc.page_count, 'startPage': start_page,
        'startTitle': START_TITLE, 'documents': docs_n, 'bullets': bul_n, 'recordPlacements': recs_n, 'uniqueRecords': uniq}
os.makedirs(os.path.dirname(OUT), exist_ok=True)
json.dump({'meta': meta, 'groups': groups, 'footer': footer}, open(OUT, 'w', encoding='utf8'), ensure_ascii=False, indent=1)
print('OK ->', OUT)
