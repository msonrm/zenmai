#!/bin/sh
# コマンド変換（かな → 英語）の JS ↔ C の照合を 3 作品ぶん流す。★挙動の正典は JS（src/command.js）。
#
#   sh test-cmd.sh              # 全部（数秒）
#   sh test-cmd.sh zork2        # 作品を選ぶ
#
# 入力 = make_corpus.py（語彙から系統的に作る）+ 日本語の通し（../test/walkthrough-<作品>-ja.txt）。
# C の側の表は、PC-98 のパックと同じ節（gen_cmd.py --sec）から読む。要るもの: python3・cc・node。
# ★CI には入れない —— 訳・語彙は JS で先に進め、C は節目で追う約束（CLAUDE.md の「守ること」）。C を触ったとき・パックを出すときに流す
set -e
cd "$(dirname "$0")"
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
fail=0
cc -std=gnu11 -O1 -Wall -Wextra -Wno-sign-compare $ZM_HOST_CFLAGS cmd_test_host.c cmd.c cmd_tab.c tabload.c -o "$TMP/cmd_test_host"
for w in ${*:-zork1 zork2 zork3}; do
    python3 gen_cmd.py --work "$w" --sec "$TMP/$w.sec" >/dev/null
    WORK=$w python3 make_corpus.py >/dev/null
    grep -v -e '^//' -e '^#' "../test/walkthrough-$w-ja.txt" >> corpus.txt
    WORK=$w node cmd_ref.js corpus.txt "$TMP/ref.jsonl" >/dev/null
    "$TMP/cmd_test_host" "$TMP/$w.sec" < corpus.txt > "$TMP/c.jsonl"
    WORK=$w python3 cmp_cmd.py corpus.txt "$TMP/ref.jsonl" "$TMP/c.jsonl" || fail=1
done
exit $fail
