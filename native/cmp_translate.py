#!/usr/bin/env python3
"""訳の参照出力（tr_ref.js）を C のハーネスに流して突き合わせる（test-translate.sh が使う）。

  python3 cmp_translate.py 作品 ref.jsonl tr_test_host TRAN.SEC
"""
import json
import subprocess
import sys
from pathlib import Path

work, ref, host, sec = sys.argv[1:5]
rows = list(dict.fromkeys(Path(ref).read_text().split('\n')))
rows = [json.loads(x) for x in rows if x]
p = subprocess.run([host, sec], input=''.join('\t'.join(r[:3]) + '\n' for r in rows), capture_output=True, encoding='utf-8', errors='replace')
out = p.stdout.split('\n')[:-1]
if p.returncode or p.stderr or len(out) != len(rows):
    sys.exit(f'NG  {work}: C の側が止まった（{len(out)} / {len(rows)} 行）\n{p.stderr[:2000]}')
bad = [(r, c) for r, c in zip(rows, out) if (r[3] if r[3] is not None else '\\0') != c]
for r, c in bad[:12]:
    print(f'  {r[0]!r}（ECHO {r[1]!r} / SAID {r[2]!r}）\n      JS {r[3]!r}\n      C  {c!r}')
print(f'{"NG" if bad else "OK"}  {work}: {len(rows)} 行 / 食い違い {len(bad)} 行')
sys.exit(1 if bad else 0)
