#!/bin/sh
# 訳（英語の 1 行 → 日本語）の JS ↔ C の照合を 3 作品ぶん流す。★挙動の正典は JS（src/translate.js）。
#
#   sh test-translate.sh            # 全部（数秒）
#   sh test-translate.sh zork3      # 作品を選ぶ
#
# 入力 = 作品の JSON から系統的に作った行 + 英語と日本語の通しで出た行（どちらも tr_ref.js）。
# C の側の表は、PC-98 のパックと同じ節（gen_translate.py --sec）から読む。要るもの: python3・cc・node（npm ci 済み）。
# ★CI には入れない理由は test-cmd.sh と同じ（C は節目で追う約束）。`test_translate.c` は打った語の差し込みなどの固定表
set -e
cd "$(dirname "$0")"
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
fail=0
cc -std=gnu11 -O1 -Wall -Wextra -Wno-sign-compare $ZM_HOST_CFLAGS tr_test_host.c translate.c translate_tab.c tabload.c -o "$TMP/tr_test_host"
for w in ${*:-zork1 zork2 zork3}; do
    en=../test/walkthrough-$w.txt
    [ -f "$en" ] || en=../test/walkthrough.txt
    python3 gen_translate.py --work "$w" --sec "$TMP/$w.sec" >/dev/null
    WORK=$w node tr_ref.js > "$TMP/$w.ref"
    # 通しの検査そのものの合否は npm test が見る。ここは訳した行を採るだけ
    CAP=$TMP/$w.ref WORK=$w node -r ./tr_ref.js ../test/run-walkthrough.js "$en" >/dev/null || true
    CAP=$TMP/$w.ref WORK=$w node -r ./tr_ref.js ../test/run-walkthrough-ja.js "../test/walkthrough-$w-ja.txt" >/dev/null || true
    python3 cmp_translate.py "$w" "$TMP/$w.ref" "$TMP/tr_test_host" "$TMP/$w.sec" || fail=1
done
exit $fail
