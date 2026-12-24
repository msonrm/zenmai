#!/usr/bin/env python3
"""コマンド変換の等価性検証コーパスを作る(固定表 + 系統的な組み合わせ)。

    python3 native/make_corpus.py        (WORK=zork2 で作品を替える。既定 zork1)
"""
import json
import os
import random
import re
from pathlib import Path

HERE = Path(__file__).parent
WORK = os.environ.get('WORK', 'zork1')
asset = json.loads((HERE.parent / 'assets' / f'{WORK}-cmd.json').read_text())

cases = []

# 固定表(test/works/<作品>.js = run-cmd.js が流す表)の入力を吸い上げる。★字面から拾うので、表は「行頭の ['…',」の形
spec = HERE.parent / 'test' / 'works' / f'{WORK}.js'
src = spec.read_text() if spec.exists() else ''
for m in re.finditer(r"^\s*\['([^']+)',", src, re.M):
    cases.append(m.group(1))

verbs_ja = [ja for v in asset['verbs'].values() for ja in v['ja']]
objs_ja = [o['ja'][0] for o in asset['objects'].values()]
all_objs_ja = [ja for o in asset['objects'].values() for ja in o['ja']]

rng = random.Random(42)
V = lambda: rng.choice(verbs_ja)
O = lambda: rng.choice(all_objs_ja)

# 系統: 全動詞 × 代表目的語 / 全目的語 × 代表動詞
for v in verbs_ja:
    cases.append(f'{rng.choice(objs_ja)}を{v}')
    cases.append(v)                        # 動詞単独(needsObject / bare)
for o in all_objs_ja:
    cases.append(f'{o}をとる')
    cases.append(o)                        # 名詞のみ

# 型のバリエーション
PATTERNS = ['{o}を{v}', '{o}で{v}', '{o}に{v}', '{o}から{v}', '{o}の中に{p}を{v}',
            '{o}の下を{v}', '{o}の上に{p}をおく', '{p}を{o}で{v}', '{o}と{p}を{v}',
            '{o}いがいをとる', '{o}と{p}いがいをとる', '{o}へいく', '{v}、{o}']
for pat in PATTERNS:
    for _ in range(120):
        cases.append(pat.format(o=O(), v=V(), p=O()))

# ★コマンド不適語（本文に出るが原作の語彙に無い語）。**読みも表記も両方**通す ——
#   ここが黙って別の物に化けていた（`てんじょう` → `じょう` = 錠）ので、
#   JS と C が同じ答えを返すことをコーパスで見張る。
for nc in asset.get('nocmd', []):
    for w in [nc['form']] + list(nc.get('yomi') or []):
        cases.append(f'{w}をみる')
        cases.append(f'{w}をとる')

# 方角・パーサ語・ALL・否定・未知語
cases += ['きた', '北', 'みなみへいく', 'うえにのぼる', 'したへおりる', 'なかにはいる', 'そとへでる',
          'ぜんぶとる', 'ぜんぶをとる', 'すべてをおく', 'もういちど', 'はい', 'いいえ',
          'とびらをあけない', 'たべません', 'やらぬ', 'しなかった',
          'ひるめしをたべる', 'どあをあける', 'xyzzy', 'open mailbox', ' east ',
          'カタカナヲトル', 'ケンヲトル', 'ｹﾞｰﾑをやめる', 'ゆうびんばこを開ける']
# ランダムかな混入
KANAS = 'あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらりるれろわをん'
for _ in range(150):
    w = ''.join(rng.choice(KANAS) for _ in range(rng.randint(2, 6)))
    cases.append(f'{w}を{V()}')
    cases.append(f'{O()}を{w}')

# ★呪文・口に出す語・呼びかけ・数字・物を方角へ押す（2026-12-24）。Zork II・III の表から系統的に作る。
#   ★足すのは後ろだけ（上の乱数の列を動かさない = 前のコーパスと比べられる）
ORDERS = ['とれ', 'きたへいけ', 'きたにいけ', 'きた', 'まて', 'ここにいろ', 'ついてこい', 'はいれ', 'ほげをとれ', 'こおりつけ', '']
for a in asset.get('actors') or []:
    names = [a['form']] + a.get('yomi', []) + a.get('alts', [])
    for nm in names:
        for o in ORDERS:
            cases += [f'{nm}、{o}', f'{nm}よ、{o}', f'{nm}，{o}', f'{nm}{o}']
        cases += [f'{nm}をみる', f'　{nm}、 きたへ いけ']
    for o in objs_ja:                      # 全部の物 × 命令形（渡せ = 話し手に）
        cases += [f'{names[0]}、{o}をとれ', f'{names[0]}、{o}をわたせ', f'{names[0]}、{o}をおせ']
for sp in asset.get('spells') or []:
    for w in [sp['form']] + sp.get('alts', []):
        cases += [w, f'{w}！', f'「{w}」', f'「{w}」と唱える', f'{w}ととなえる', f'{w}という', f'{w}をみる']
for sp in asset.get('speech') or []:
    for w in [sp['form']] + sp.get('yomi', []) + sp.get('alts', []):
        cases += [w, f'「{w}」', f'『{w}』', f'「{w}」と答える', f'{w}とこたえる', f'{w}と言う', f'{w}だ', f'{w}です', f'{w}をみる']
for d in ['4', '４', '776', '９48', '四']:
    cases += [d, f'{d}をとる', f'{d}にまわす']
    for o in objs_ja:
        cases.append(f'{o}を{d}にあわせる')
for o in objs_ja:
    cases += [f'{o}をみなみへおす', f'{o}をきたにうごかす', f'きたへ{o}をなげる']

seen = set()
out = [c for c in cases if not (c in seen or seen.add(c))]
(HERE / 'corpus.txt').write_text('\n'.join(out) + '\n')
print(f'corpus.txt ({WORK}): {len(out)} 件')
