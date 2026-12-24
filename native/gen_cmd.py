#!/usr/bin/env python3
"""<作品>-cmd.json + japanese.json(日本語共通の語の表) → cmd_data.c/h(入力側の語彙)。

createCommander(src/command.js)の語彙構築(lex・owners・ambigDisp・sharedDisp・
others・hypernyms・DIRS・ソート)をビルド時に再現する。挙動の正典は JS。
C 側(cmd.c)は toCommand 本体だけを持つ。

使い方: python3 gen_cmd.py              → cmd_data.{c,h}・cmd_tab.c（ctab.py）
        python3 gen_cmd.py --sec 出力   → パックの節（CMDS）だけ
"""
import json
import re
from pathlib import Path
from ctab import Struct, Table, emit, sec_path, work_name

HERE = Path(__file__).parent
asset = json.loads((HERE.parent / 'assets' / f'{work_name()}-cmd.json').read_text())

# ★Web だけの動詞（レシートに印字 = SCRIPT / UNSCRIPT）は native では動詞にしない（2026-12-24・msonrm の判断）。
#   native には印字の先が無い（MojoZork は記録の流れを扱わない）ので、送ると原作が「記録する」と答えて何も残らない。
#   ★語は消さずに**コマンド不適語 + 案内**へ回す ——「知らない言葉」で突き放さず、この版ではできないと言う。
#   ★gen_ui.py の WEB_ONLY（手引きに出さない）と同じ組。JS（Web）は印字するので、JS ↔ C の照合はこの 2 語で食い違う（わざと）
WEB_ONLY = {
    'SCRIPT': 'この版では印字できない。レシートに印字できるのは Web 版だけ',
    'UNSCRIPT': 'この版では印字していない。レシートに印字できるのは Web 版だけ',
}
for _key, _note in WEB_ONLY.items():
    _v = asset.get('verbs', {}).pop(_key, None)
    if not _v:
        continue
    for _w in _v.get('words', []):
        asset.setdefault('nocmd', []).append({'form': _w['form'], 'yomi': list(_w.get('yomi', []))})
        for _ja in [_w['form']] + list(_w.get('yomi', [])):
            asset.setdefault('guide', {}).setdefault(_ja, _note)

# ---- 日本語共通の語の表 ----
# ★出どころは `assets/japanese.json` の 1 つだけ（`src/command.js` も同じファイルを読む。2026-11-14 に、ここにあった写しをやめた）。
#   名前はそのまま残す —— `gen_data.py`・`gen_ui.py` が `gen_cmd.DIRS` などを import している
common = json.loads((HERE.parent / 'assets' / 'japanese.json').read_text())
# 方角 = 共通（東西南北・上下・中外）+ 作品が受ける語（`land`。`<作品>-cmd.json` の `dirs`）。積む順は共通 → 作品（command.js と同じ）
DIRS = dict(common['dirs'])
for d in asset.get('dirs', []):
    for ja in d['ja']:
        DIRS[ja] = d['word']
ALL_WORDS = common['all']
PARTICLES = common['particles']
PARSER_WORDS = common['parserWords']
YESNO = common['yesno']
ROLE_JA = common['roleJa']
# ★命令形の語尾 → 終止形（「いけ」→「いく」）。方角に余りがあるときの読み直しに使う（command.js の viaImperative・2026-11-14）
IMPERATIVE = common['imperative']
# 「…と唱える」「…と答える」「…だ」の言い回し（呪文・口に出す語。command.js の CAST / ANSWER / ASSERT）
CAST = common['cast']
ANSWER = common['answer']
ASSERT = common['assert']

# UI 断片(cmd.c が合成に使う。gen_data がグリフ収集のため import する)
UI_FRAGS = ['「', '」を「', '」では受けられない', ' —— 移動は方角で言う: 北・東・上・下',
            '」に道具（', 'で）は付けられない', '何の', '何を', 'を', '？',
            '（打ち消しの言い方はまだ扱えない）', '（読み取れなかった）',
            ' は知らない言葉。別の言い方を試してほしい）', '（', '）', '・',
            '　……別の物として試す', 'など、ここには見当たらない。', '　※残: ',
            '、', '」と唱える', '」と答える', '」と言う']


def kana(s):
    out = []
    for c in str(s):
        o = ord(c)
        if 0x30A1 <= o <= 0x30F6:
            c = chr(o - 0x60)
        elif 0xFF01 <= o <= 0xFF5E:
            c = chr(o - 0xFEE0)
        if c in 'ー－—':
            c = 'ー'
        out.append(c.lower())
    return ''.join(out)


HAS_KANJI = re.compile(r'[一-龥]')

if __name__ == '__main__':
    lex = []
    verbs = asset.get('verbs', {})
    vkeys = list(verbs.keys())
    for key, v in verbs.items():
        for ja in v['ja']:
            lex.append({'ja': ja, 'disp': v['ja'][0], 'kana': kana(ja), 'kind': 'verb',
                        'key': key, 'rank': 0})

    objOf = asset.get('objects', {})
    owners = {}
    for key, o in objOf.items():
        for ja in o['ja']:
            # ★同じ物を 2 度数えない（command.js と同じ・2026-11-15）。カタカナだけの名前は表記と読みが同じかなになり、
            #   2 度積むと「2 つの物が名乗る言い方」に見えて形容詞が落ちる
            lst = owners.setdefault(kana(ja), [])
            if key not in lst:
                lst.append(key)
    nounUse = {}
    for o in objOf.values():
        n = (o['nouns'][0] if o['nouns'] else '').lower()
        nounUse[n] = nounUse.get(n, 0) + 1
    # ★別名まで数えた使用数（command.js の nounAny・2026-11-27）。使うのは**修飾語の付いた名前**を打ったときだけ
    #   （黒い書物 → `large book`。案内書が `book` を別名に持つ）。短い呼び名は裸のまま（Zork III の湖の「光る物」）
    nounAny = {}
    for o in objOf.values():
        for n in {x.lower() for x in o['nouns']}:
            nounAny[n] = nounAny.get(n, 0) + 1
    MODIFIED = re.compile(r'[いのなた](?=[一-龥ァ-ヶ])')

    def common_adj(own):
        """名乗る物すべてが持つ形容詞（最初の物の形容詞の順で、最初に共通するもの）。command.js の commonAdj"""
        lists = [[a.lower() for a in objOf[x].get('adjs', [])] for x in own]
        for a in (lists[0] if lists else []):
            if all(a in l for l in lists):
                return a
        return ''
    seen = set()
    ambigDisp = {}
    for key, o in objOf.items():
        noun0 = (o['nouns'][0] if o['nouns'] else '').lower()
        for ja in o['ja']:
            own = owners.get(kana(ja), [key])
            if len(own) < 2 or all((objOf[x]['nouns'][0] if objOf[x]['nouns'] else '').lower() == noun0 for x in own):
                continue
            sig = '|'.join(sorted(own))
            if not HAS_KANJI.search(ja):
                continue
            if sig not in ambigDisp or len(ja) < len(ambigDisp[sig]):
                ambigDisp[sig] = ja
    sharedDisp = {}
    for key, o in objOf.items():
        noun = (o['nouns'][0] if o['nouns'] else '').lower()
        for ja in o['ja']:
            own = owners.get(kana(ja), [])
            if len(own) < 2 or not all((objOf[x]['nouns'][0] if objOf[x]['nouns'] else '').lower() == noun for x in own):
                continue
            if not HAS_KANJI.search(ja):
                continue
            if noun not in sharedDisp or len(ja) < len(sharedDisp[noun]):
                sharedDisp[noun] = ja

    def word_of(t):
        o = objOf[t]
        n = (o['nouns'][0] if o['nouns'] else '').lower()
        a = (o['adjs'][0] if o.get('adjs') else '').lower()
        return a + ' ' + n if nounUse.get(n, 0) > 1 and a else n

    for key, o in objOf.items():
        noun = (o['nouns'][0] if o['nouns'] else '').lower()
        adj = (o['adjs'][0] if o.get('adjs') else '').lower()
        # ★打った語そのものの表示形(べん → 弁)。ja は form と yomi を並べた互換配列なので
        #   words から引き直す。disp は「何と呼ぶか」、form は「何と打ったか」で別物
        formOf = {}
        for w in o.get('words', []):
            formOf[w['form']] = w['form']
            for y in w.get('yomi', []):
                formOf[y] = w['form']
        for rank, ja in enumerate(o['ja']):
            k = kana(ja)
            own = owners.get(k, [key])
            shared = len(own) > 1 and all((objOf[x]['nouns'][0] if objOf[x]['nouns'] else '').lower() == noun for x in own)
            if shared and k in seen:
                continue
            if shared:
                seen.add(k)
            if shared:
                disp = sharedDisp.get(noun, ja)
            elif len(own) > 1:
                disp = ambigDisp.get('|'.join(sorted(own)), ja)
            else:
                disp = o['ja'][0]
            if shared:
                # ★共有された言い方でも、名乗る物どうしに共通の形容詞があり、その名詞をほかの物も使うなら添える（`wood door`・2026-11-15）
                ca = common_adj(own)
                word = ca + ' ' + noun if ca and nounUse.get(noun, 0) > len(own) else noun
            else:
                use = nounAny if MODIFIED.search(formOf.get(ja, ja)) else nounUse
                word = adj + ' ' + noun if use.get(noun, 0) > 1 and adj else noun
            vehicle = any(objOf[x].get('vehicle') for x in own) if shared else bool(o.get('vehicle'))
            others = [word_of(x) for x in own
                      if x != key and (objOf[x]['nouns'][0] if objOf[x]['nouns'] else '').lower() != noun]
            lex.append({'ja': ja, 'form': formOf.get(ja, ja), 'disp': disp, 'kana': k,
                        'kind': 'obj', 'key': key,
                        'rank': rank, 'word': word, 'vehicle': vehicle, 'others': others})

    for ja in ALL_WORDS:
        lex.append({'ja': ja, 'form': ALL_WORDS[0], 'disp': ALL_WORDS[0], 'kana': kana(ja), 'kind': 'obj', 'key': '*ALL*',
                    'word': 'all', 'rank': 0, 'others': [], 'vehicle': False})

    for h in asset.get('hypernyms', []):
        targets = [t for t in h.get('targets', []) if t in objOf]
        # ★対象を持たない上位語 = 原作の部屋付きの仮の物（PSEUDO。鎖・滝・霧）の名詞。語だけ渡す（command.js と同じ・2026-11-15）
        if not targets and not h.get('noun'):
            continue
        vehicle = any(objOf[t].get('vehicle') for t in targets)
        word = h['noun'].lower() if h.get('noun') else word_of(targets[0])
        others = [] if h.get('noun') else [word_of(t) for t in targets[1:]]
        for ja in [h['form']] + h.get('yomi', []):
            lex.append({'ja': ja, 'form': h['form'], 'disp': h['form'], 'kana': kana(ja), 'kind': 'obj', 'key': '*H*',
                        'rank': 0, 'word': word, 'others': others, 'vehicle': vehicle})

    # ★本文に出るが原作の語彙に無い語（原簿の `## コマンド不適語`）。
    #   ★**同じ表に載せる**のが要点 —— lex は読みの長い順なので `てんじょう` が
    #   位置 0 で先に当たり、中の `じょう`（錠）には届かない。
    for nc in asset.get('nocmd', []):
        for ja in [nc['form']] + nc.get('yomi', []):
            lex.append({'ja': ja, 'form': nc['form'], 'disp': nc['form'], 'kana': kana(ja),
                        'kind': 'nocmd', 'rank': 0, 'word': '', 'others': [], 'vehicle': False})

    for ja, en in DIRS.items():
        lex.append({'ja': ja, 'disp': ja, 'kana': kana(ja), 'kind': 'dir', 'word': en, 'rank': 0})

    lex.sort(key=lambda e: (-len(e['kana']), e.get('rank', 0)))

    # ---- C 出力 ----
    jpool = []      # u16
    apool = bytearray()

    def jput(s):
        off = len(jpool)
        jpool.extend(ord(c) for c in s)
        return off, len(s)

    def aput(s):
        b = s.encode('ascii')
        off = len(apool)
        apool.extend(b)
        return off, len(b)

    # 動詞表: key 名 + shapes ビット + 形フラグ
    TOKENS = ['IN', 'ON', 'AT', 'TO', 'UNDER', 'BEHIND', 'FROM', 'WITH', 'DOWN', 'OBJ']
    vrows = []
    for key in vkeys:
        shapes = verbs[key].get('shapes', [])
        mask = 0
        for sh in shapes:
            for tok in sh.split(' '):
                if tok in TOKENS:
                    mask |= 1 << TOKENS.index(tok)
        if 'OBJ OBJ' in shapes:          # 物を方角へ押す（`push machine south`）形を持つか
            mask |= 1 << len(TOKENS)
        bare_ok = any(sh == 'OBJ' or sh.startswith('OBJ ') for sh in shapes)
        bare_ok2 = any(sh == '' for sh in shapes)
        ko, kl = aput(key.lower())
        d = verbs[key]['ja'][0]
        do_, dl = jput(d)
        vrows.append((ko, kl, do_, dl, mask, 1 if bare_ok else 0, 1 if bare_ok2 else 0))

    KIND = {'verb': 0, 'obj': 1, 'dir': 2, 'nocmd': 3}
    lrows = []
    others_pool = []    # (off,len) 列。lex は others の先頭 index + 個数
    for e in lex:
        kn, knl = jput(e['kana'])
        dp, dpl = jput(e['disp'])
        jo, jl = jput(e['ja'])
        fo, fl = jput(e.get('form', e['ja']))
        if e['kind'] == 'verb':
            wo, wl = 0, 0
            vidx = vkeys.index(e['key'])
        else:
            wo, wl = aput(e['word'])
            vidx = -1
        ooff = len(others_pool)
        for w in e.get('others', []):
            others_pool.append(aput(w))
        lrows.append((kn, knl, dp, dpl, jo, jl, wo, wl, KIND[e['kind']], vidx,
                      1 if e.get('vehicle') else 0, ooff, len(e.get('others', [])),
                      1 if e.get('key') == '*ALL*' else 0, fo, fl))

    prows = []
    ROLES = ['O', 'WITH', 'TO', 'IN', 'ON', 'UNDER', 'BEHIND', 'FROM', 'AND', 'EXCEPT', 'MOD']
    for p, r in PARTICLES:
        po, pl = jput(kana(p))
        do_, dl = jput(p)
        prows.append((po, pl, do_, dl, ROLES.index(r)))

    def simple_map(d, out):
        rows = []
        for k, v in d.items():
            ko, kl = jput(kana(k))
            vo, vl = aput(v)
            rows.append((ko, kl, vo, vl))
        return rows

    pw_rows = simple_map(PARSER_WORDS, None)
    yn_rows = simple_map(YESNO, None)

    guide = asset.get('guide', {})
    grows = []
    for k, v in guide.items():
        ko, kl = jput(kana(k))
        vo, vl = jput(v)
        grows.append((ko, kl, vo, vl))

    frows = [jput(s) for s in UI_FRAGS]
    # 命令形の表: 語尾と戻す形の組を**試す順**に平らに並べる（同じ語尾が続く）
    irows = []
    for end, tos in IMPERATIVE:
        for to in tos:
            eo, el = jput(end)
            to_, tl = jput(to)
            irows.append((eo, el, to_, tl))
    # ★呪文・口に出す語・呼びかけの相手（command.js の spells / speech / actorNames・2026-12-24）。どれも「言い方（かな）→ 表示形・英語」。
    #   無い作品（Zork I）は空の表。★同じ言い方は後の宣言が勝つ（JS の Map と同じ）。相手だけは長い名前から当てる
    def say_rows(items):
        d = {}
        for it in items:
            for ja in [it['form']] + it.get('yomi', []) + it.get('alts', []):
                d[kana(ja)] = it
        return d

    def say_put(d):
        return [(*jput(k), *jput(it['form']), *aput(it['word'])) for k, it in d]

    spell_rows = say_put(say_rows(asset.get('spells') or []).items())
    speech_rows = say_put(say_rows(asset.get('speech') or []).items())
    actor_rows = say_put(sorted(say_rows(asset.get('actors') or []).items(), key=lambda kv: -len(kv[0])))
    cast_rows = [jput(w) for w in CAST]
    answer_rows = [jput(w) for w in ANSWER]
    assert_rows = [jput(w) for w in ASSERT]
    role_ja_rows = [jput(ROLE_JA.get(r, '')) for r in ROLES]

    CmLex = Struct('CmLex', [
        ('unsigned int', 'kn'), ('unsigned short', 'knl'), ('unsigned int', 'dp'), ('unsigned short', 'dpl'),
        ('unsigned int', 'jo'), ('unsigned short', 'jl'), ('unsigned int', 'fo'), ('unsigned short', 'fl'),
        ('unsigned int', 'wo'), ('unsigned short', 'wl'),
        ('unsigned char', 'kind'), ('unsigned char', 'vehicle'), ('unsigned char', 'is_all'),
        ('unsigned short', 'ooff'), ('unsigned short', 'on_'), ('short', 'vidx')])
    CmVerb = Struct('CmVerb', [('unsigned int', 'ko'), ('unsigned short', 'kl'), ('unsigned int', 'jo'), ('unsigned short', 'jl'),
                               ('unsigned short', 'mask'), ('unsigned char', 'bare_ok'), ('unsigned char', 'bare_ok2')])
    CmPart = Struct('CmPart', [('unsigned int', 'po'), ('unsigned short', 'pl'), ('unsigned int', 'dp'), ('unsigned short', 'dpl'),
                               ('unsigned char', 'role')])
    CmMap = Struct('CmMap', [('unsigned int', 'ko'), ('unsigned short', 'kl'), ('unsigned int', 'vo'), ('unsigned short', 'vl')])
    CmStr = Struct('CmStr', [('unsigned int', 'off'), ('unsigned short', 'len')])
    CmImp = Struct('CmImp', [('unsigned int', 'eo'), ('unsigned short', 'el'), ('unsigned int', 'to'), ('unsigned short', 'tl')])
    CmSay = Struct('CmSay', [('unsigned int', 'ko'), ('unsigned short', 'kl'), ('unsigned int', 'fo'), ('unsigned short', 'fl'),
                             ('unsigned int', 'wo'), ('unsigned short', 'wl')])
    # ★作品に依る定数（語彙の表の中の番号）。昔は enum で焼き込んでいた —— パックへ出すので表 cm_k に入れ、
    #   昔の名前はマクロで cm_k を指す（cmd.c は変わらない）
    all_idx = next(i for i, e in enumerate(lex) if e.get('key') == '*ALL*' and e['ja'] == ALL_WORDS[0])
    consts = [('CM_ALL_LEX', all_idx)]
    for k in ['VK_WALK', 'VK_CLIMB', 'VK_DISEMBARK', 'VK_ENTER', 'VK_EXIT', 'VK_LEAVE', 'VK_SWIM']:
        consts.append((k, vkeys.index(k[3:]) if k[3:] in vkeys else -1))
    head = ('enum { CMK_VERB, CMK_OBJ, CMK_DIR, CMK_NOCMD };\n'
            'enum { CMR_O, CMR_WITH, CMR_TO, CMR_IN, CMR_ON, CMR_UNDER, CMR_BEHIND, CMR_FROM,'
            ' CMR_AND, CMR_EXCEPT, CMR_MOD, CMR_NONE };\n'
            'enum { CMT_IN = 1, CMT_ON = 2, CMT_AT = 4, CMT_TO = 8, CMT_UNDER = 16,'
            ' CMT_BEHIND = 32, CMT_FROM = 64, CMT_WITH = 128, CMT_DOWN = 256, CMT_OBJ = 512, CMT_OBJ_OBJ = 1024 };\n'
            + ''.join(f'#define {k} (cm_k[{i}])\n' for i, (k, _) in enumerate(consts)))
    # 並び: kn,knl,dp,dpl,jo,jl,fo,fl,wo,wl,kind,vehicle,is_all,ooff,on_,vidx
    lex_rows = [(r[0], r[1], r[2], r[3], r[4], r[5], r[14], r[15], r[6], r[7], r[8], r[10], r[13],
                 r[11], r[12], r[9]) for r in lrows]
    emit('cmd', 'CM', 'gen_cmd.py', [CmLex, CmVerb, CmPart, CmMap, CmStr, CmImp, CmSay], [
        Table('cm_jpool', 'unsigned short', jpool),
        Table('cm_apool', 'char', apool),
        Table('cm_k', 'short', [v for _, v in consts], doc='作品に依る定数: ' + ' / '.join(k for k, _ in consts)),
        Table('cm_lex', CmLex, lex_rows, 'CM_LEX_N'),
        Table('cm_verbs', CmVerb, vrows, 'CM_VERB_N'),
        Table('cm_parts', CmPart, prows, 'CM_PART_N'),
        Table('cm_pwords', CmMap, pw_rows, 'CM_PW_N'),
        Table('cm_yesno', CmMap, yn_rows, 'CM_YN_N'),
        Table('cm_guide', CmMap, grows, 'CM_GUIDE_N'),
        Table('cm_frags', CmStr, frows, 'CM_FRAG_N'),
        Table('cm_others', CmStr, others_pool),
        Table('cm_role_ja', CmStr, role_ja_rows, 'CM_ROLE_N'),
        Table('cm_imper', CmImp, irows, 'CM_IMP_N'),
        Table('cm_spells', CmSay, spell_rows, 'CM_SPELL_N'),
        Table('cm_speech', CmSay, speech_rows, 'CM_SPEECH_N'),
        Table('cm_actors', CmSay, actor_rows, 'CM_ACTOR_N'),
        Table('cm_cast', CmStr, cast_rows, 'CM_CAST_N'),
        Table('cm_answer', CmStr, answer_rows, 'CM_ANSWER_N'),
        Table('cm_assert', CmStr, assert_rows, 'CM_ASSERT_N'),
    ], head_extra=head,
       # ★本体が番号で指すもの（UI の文言・役割の並び・定数の名前）も要約値に入れる —— 変われば古いパックを断る
       schema_extra=repr((UI_FRAGS, ROLES, [k for k, _ in consts])),
       sec_path=sec_path(), here=HERE)

    print(f'cmd_data: lex {len(lrows)} / verbs {len(vrows)} / parts {len(prows)} '
          f'/ guide {len(grows)} / jpool {len(jpool) * 2}B / apool {len(apool)}B')
