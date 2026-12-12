#!/usr/bin/env python3
"""يستخرج بيانات «ربط مؤشرات التقويم المدرسي بالوثائق والسجلات والشواهد» من ملفات PDF
(صفحات ويب مطبوعة، نص حقيقي بأشكال حروف عرضية) إلى JSON منظم. أداة تطوير لمرة واحدة؛ لا تُستعمل وقت التشغيل."""
import sys, re, json, unicodedata, hashlib, logging, pdfplumber
logging.getLogger('pdfminer').setLevel(logging.ERROR)
TASHKEEL=re.compile('[ً-ٰٟـ]')
CODE=re.compile(r'^\d-\d-\d-\d$')
MIRROR=str.maketrans('()[]',')(][')
HEAD_TOP,FOOT_TOP=30,565

def norm_char(t):
    return unicodedata.normalize('NFKC',t)

def is_mark(t):
    u=t.strip()
    return bool(u) and all(unicodedata.category(ch)=='Mn' for ch in u)

def join_chars(chars):
    """chars in visual order right→left; digit/latin runs kept LTR; diacritics re-attached after their base letter."""
    bases=[];marks=[]
    for c in chars:
        t=norm_char(c['text'])
        if t=='': continue
        if is_mark(t): marks.append((c,t.strip()))
        else: bases.append((c,t))
    attach={}
    for c,t in marks:
        cx=(c['x0']+c['x1'])/2
        cand=[i for i,(b,bt) in enumerate(bases) if bt.strip() and abs(b['top']-c['top'])<14]
        if not cand: continue
        i=min(cand,key=lambda i:abs((bases[i][0]['x0']+bases[i][0]['x1'])/2-cx))
        attach.setdefault(i,[]).append(t)
    out=[];run=[]
    def flush():
        nonlocal run
        if run: out.append(''.join(reversed(run))); run=[]
    for i,(c,t) in enumerate(bases):
        if all(ch.isdigit() or (ch.isascii() and ch.isalpha()) for ch in t) or (t in '-./' and run):
            run.append(t)
        else:
            flush(); out.append(t)
        if i in attach: flush(); out.append(''.join(attach[i]))
    flush()
    s=''.join(out).translate(MIRROR)
    s=s.replace('\u0640','')
    return re.sub(r'\s+',' ',s).strip()

def lines_of(chars, thr=6):
    cs=sorted(chars,key=lambda c:c['top'])
    lines=[];cur=[]
    for c in cs:
        if cur and c['top']-cur[-1]['top']>thr: lines.append(cur);cur=[]
        cur.append(c)
    if cur: lines.append(cur)
    return [sorted(l,key=lambda c:-c['x1']) for l in lines]

def text_of(chars):
    return ' '.join(t for t in (join_chars(l) for l in lines_of(chars)) if t)

def parse_pdf(path):
    pages=[]
    with pdfplumber.open(path) as pdf:
        for pi,p in enumerate(pdf.pages):
            for c in p.chars:
                if HEAD_TOP<c['top']<FOOT_TOP:
                    pages.append({**c,'y':pi*1000+c['top'],'page':pi+1})
    return pages

def cluster_rows(chars,thr=6):
    cs=sorted(chars,key=lambda c:c['y']); rows=[];cur=[]
    for c in cs:
        if cur and c['y']-cur[-1]['y']>thr: rows.append(cur);cur=[]
        cur.append(c)
    if cur: rows.append(cur)
    return rows

def find_header_rows(chars):
    """a header row: leftmost... contains a code token d-d-d-d as a contiguous run at far right"""
    heads=[]
    for row in cluster_rows(chars):
        rc=sorted(row,key=lambda c:-c['x1'])
        # first (rightmost) run of chars up to a gap>14
        seg=[rc[0]]
        for a,b in zip(rc,rc[1:]):
            if a['x0']-b['x1']>14: break
            seg.append(b)
        t=join_chars(seg)
        if CODE.match(t) and seg[0]['x1']>650: heads.append((row,seg,t))
    return heads

def parse_domain(path):
    chars=parse_pdf(path)
    heads=find_header_rows(chars)
    res=[]
    for idx,(row,seg,code) in enumerate(heads):
        hy=min(c['y'] for c in row)
        y0=hy-18
        y1=(min(c['y'] for c in heads[idx+1][0])-18) if idx+1<len(heads) else 1e9
        block=[c for c in chars if y0<=c['y']<y1]
        # --- header row: split rightmost segments by gaps
        rc=sorted(row,key=lambda c:-c['x1']); segs=[[rc[0]]]
        for a,b in zip(rc,rc[1:]):
            if a['x0']-b['x1']>14: segs.append([])
            segs[-1].append(b)
        std_name=join_chars(segs[1]) if len(segs)>1 else ''
        std_x0=min(c['x0'] for c in segs[1]) if len(segs)>1 else 690
        # --- column heads
        colhead_y=None;cols={};item_hdr_n=None
        for r in cluster_rows([c for c in block if c['y']>hy+6]):
            t=join_chars(sorted(r,key=lambda c:-c['x1']))
            if 'الوثائق المرتبطة' in t or 'السجلات المرتبطة' in t:
                colhead_y=min(c['y'] for c in r)-3
                rr=sorted(r,key=lambda c:-c['x1']); sg=[[rr[0]]]
                for a,b in zip(rr,rr[1:]):
                    if a['x0']-b['x1']>25: sg.append([])
                    sg[-1].append(b)
                for s in sg:
                    tt=join_chars(s)
                    if 'الشواهد' in tt:
                        mm=re.search(r'\((\d+)\)',tt); item_hdr_n=int(mm.group(1)) if mm else None
                    if 'الوثائق' in tt: cols['docs']=max(c['x1'] for c in s)
                    elif 'السجلات' in tt: cols['recs']=max(c['x1'] for c in s)
                    elif 'الشواهد' in tt: cols['evid']=max(c['x1'] for c in s)
                break
        # indicator text = header-row wraps (below header line, above colhead) + header seg 2
        text_chars=[c for c in block if (c['y']<(colhead_y if colhead_y else y1)) and c['x1']<=std_x0-6 and c['x0']>112]
        # restrict to header row & wrap lines: exclude chars of code/std segments (x1>ind_right+4 already excluded)
        ind_text=text_of(text_chars)
        item={'code':code,'standard':std_name,'text':ind_text,'page':min(c['page'] for c in row),'docs':[],'records':[],'evidences':[],'_warn':[]}
        if colhead_y is None or len(cols)<3:
            item['_warn'].append('COLUMN_HEADS_NOT_FOUND'); res.append(item); continue
        body=[c for c in block if c['y']>=colhead_y+10]
        # cut the tip row (💡 الشواهد أمثلة مختصرة / الملحق) : find y of 'الشواهد أمثلة'
        tip_y=None
        for r in cluster_rows(body):
            t=join_chars(sorted(r,key=lambda c:-c['x1']))
            if 'أمثلة مختصرة' in t or 'الملحق التفصيلي' in t or '💡' in t:
                tip_y=min(c['y'] for c in r)-4;break
        if tip_y: body=[c for c in body if c['y']<tip_y]
        mk=sorted({round(c['x1']) for c in body if c['text']=='◈'},reverse=True)
        groups=[]
        for x in mk:
            if groups and groups[-1][-1]-x<60: groups[-1].append(x)
            else: groups.append([x])
        if len(groups)==3: R=[max(g) for g in groups]
        else: R=[cols['docs'],cols['recs'],cols['evid']]; item['_warn'].append('MARKER_CLUSTERS_%d'%len(groups))
        B_dr=R[1]+12; B_re=R[2]+12
        colof=lambda c:'docs' if c['x1']>B_dr else ('records' if c['x1']>B_re else 'evidences')
        for name in ('docs','records','evidences'):
            cc=[c for c in body if colof(c)==name]
            markers=sorted([c for c in cc if c['text']=='◈'],key=lambda c:c['y'])
            items=[[] for _ in markers]
            for c in cc:
                if c['text']=='◈': continue
                if not markers: item['_warn'].append(f'ORPHAN_CHARS_{name}'); continue
                k=min(range(len(markers)),key=lambda i:(abs(markers[i]['y']-c['y']),i))
                items[k].append(c)
            out=[]
            for mi,its in enumerate(items):
                t=text_of(its)
                if its:
                    tops=sorted({round(c['y']) for c in its}); ls=[tops[0]]
                    for tt in tops[1:]:
                        if tt-ls[-1]>6: ls.append(tt)
                    # center check: marker should sit near the vertical middle of its own lines
                    mid=sum(ls)/len(ls)
                    if abs(mid-markers[mi]['y'])>7: item['_warn'].append(f'ITEM_ALIGN_{name}_{mi+1}:{round(mid-markers[mi]["y"])}')
                out.append((markers[mi]['y'],t))
            if name=='evidences':
                for n,(y,t) in enumerate(out,1):
                    m=re.match(r'^(\d+)\s*(.*)$',t)
                    if m and m.group(1)==str(n): t=m.group(2)
                    else: item['_warn'].append(f'EVIDENCE_NUMBER_MISMATCH_{n}')
                    item['evidences'].append({'n':n,'text':t})
            else:
                item[name]=[t for y,t in out]
        # page of the first body char (card may span pages)
        item['pages']=sorted({c['page'] for c in block}); item['ev_header_n']=item_hdr_n; item['_cols']=cols
        res.append(item)
    return res

if __name__=='__main__':
    allres={}
    for f in sys.argv[1:]:
        r=parse_domain(f); allres[f]=r
        print(f,len(r),[x['code'] for x in r])
    json.dump(allres,open('/home/claude/guides/parsed_raw.json','w'),ensure_ascii=False,indent=1)
