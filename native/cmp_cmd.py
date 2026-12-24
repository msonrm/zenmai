#!/usr/bin/env python3
"""JS と C のコマンド変換の記録を突き合わせる（test-cmd.sh が使う）。

  WORK=zork2 python3 cmp_cmd.py 入力.txt ref.jsonl c.jsonl

★印字（SCRIPT / UNSCRIPT）は native ではわざと受けない（gen_cmd.py の WEB_ONLY）。その言葉を含む入力の食い違いだけは
  数えて見せ、失敗にしない。ほかが 1 件でも違えば赤。
"""
import json
import os
import sys
from pathlib import Path

HERE = Path(__file__).parent
WORK = os.environ.get('WORK', 'zork1')
sys.argv, argv = sys.argv[:1], sys.argv[1:]      # gen_cmd / ctab が引数を読むので隠す
from gen_cmd import WEB_ONLY, kana               # noqa: E402

verbs = json.loads((HERE.parent / 'assets' / f'{WORK}-cmd.json').read_text())['verbs']
web_only = [kana(ja) for k in WEB_ONLY for ja in verbs.get(k, {}).get('ja', [])]

lines = [x for x in Path(argv[0]).read_text().split('\n') if x]
ref, c = ([json.loads(x) for x in Path(p).read_text().split('\n') if x] for p in argv[1:3])
if not len(lines) == len(ref) == len(c):
    sys.exit(f'NG  {WORK}: 件数が違う（入力 {len(lines)} / JS {len(ref)} / C {len(c)}）')
diff = [(i, a, b) for i, a, b in zip(lines, ref, c) if a != b]
bad = [d for d in diff if not any(w in kana(d[0]) for w in web_only)]
for i, a, b in bad[:20]:
    print(f'  「{i}」')
    for k in a:
        if a[k] != b.get(k):
            print(f'      {k}: JS {a[k]!r} / C {b.get(k)!r}')
print(f'{"NG" if bad else "OK"}  {WORK}: {len(lines)} 件 / 食い違い {len(bad)} 件（ほかに印字 {len(diff) - len(bad)} 件 = わざと）')
sys.exit(1 if bad else 0)
