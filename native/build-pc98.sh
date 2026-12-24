#!/bin/sh
# Zenmai PC-98 版 → pc98-out/ZENMAI.EXE（Open Watcom + DOS/4GW）と、
# 同じ芯をホストで建てた pc98-out/zenmai-host（記録を突き合わせる相手）。
#
#   sh build-pc98.sh
#
# 要るもの:
#   - Open Watcom 1.9（WATCOM、既定 ~/development/openwatcom-1.9）と、
#     この機械で動く wcc386 / wlink（OW_BIN、既定 ~/development/ow-bin。開発機は aarch64）
#   - python3・cc
#
# ★`ZM_HOST_ONLY=1` なら PC-98 の EXE は建てず、ホスト版（zenmai-host）と材料だけを作る（Watcom の無い機械 = CI 用・2026-12-24）。
#   `ZM_HOST_CFLAGS` はホスト版に足す旗（CI は ASan / UBSan を足す）
#
# 罠（suika3 の build-pc98.sh で踏んだもの）:
#   - WLINK_LNK が無いと wlink が `system dos4g` を知らず E3002: format not decided
#   - wstub.exe は cwd に要る。無いと DOS スタブが欠ける
set -e
cd "$(dirname "$0")"
WATCOM="${WATCOM:-$HOME/development/openwatcom-1.9}"
OW_BIN="${OW_BIN:-$HOME/development/ow-bin}"
export WATCOM INCLUDE="$WATCOM/h" WLINK_LNK="$WATCOM/binl/wlink.lnk"
export PATH="$OW_BIN:$WATCOM/binl:$WATCOM/binw:$PATH"
OUT=pc98-out
mkdir -p "$OUT"

# 字の表（UTF-16 → テキスト VRAM）。訳・語彙の字が 1 つでも引けなければ止まる
python3 pc98_jis.py
# かな入力の表（ローマ字は Mozc の表から。vendor/mozc/）
python3 gen_kana_input.py
# ふりがなの字形（美咲ゴシック）。★BDF は追跡していないので、あるときだけ焼き直す（vendor/misaki/）
if [ -f "${MISAKI_BDF:-../pc98-mock/misaki_gothic.bdf}" ]; then python3 gen_misaki.py; fi
# 起動画面の曲（Bach の謎カノン）の MML。★`.M` は MC.EXE で作って pc98-music/ に置いてある（node mc98.js）
python3 gen_canon_mml.py

# ★作品は焼き込まない。story（ZORK1.Z3）と、Zenmai の層を持つパック（ZORK1.ZMP）を横に置く。
#   本体は起動時にパックを読み、パックが持つ識別で story を探す（pack.h・2026-09-29）。
#   ★story をパックに入れないのは、story の側だけを分けるため（★TRAN 節は英語の原文を持つので、再配布不可の作品では訳の束も配れない）
cp ../vendor/zork1/zork1.z3 "$OUT/ZORK1.Z3"
# ★訳・語彙・ふりがなの表もパックの節に入れる（本体には焼き込まない・ctab.py / tabload.c・段 8 の B）
python3 gen_translate.py --sec "$OUT/TRAN.SEC" >/dev/null
python3 gen_cmd.py --sec "$OUT/CMDS.SEC" >/dev/null
python3 gen_ruby.py --sec "$OUT/RUBY.SEC" >/dev/null
python3 gen_pack.py "$OUT/ZORK1.Z3" "$OUT/ZORK1.ZMP" \
    --sec "TRAN=$OUT/TRAN.SEC" --sec "CMDS=$OUT/CMDS.SEC" --sec "RUBY=$OUT/RUBY.SEC" \
    "title=Zork I" "story=ZORK1.Z3" \
    "author=Infocom (Marc Blank, Dave Lebling)" \
    "translation=Zenmai (msonrm)" "license=story: MIT (historicalsource/zork1)"
# ★Zork II・III はまだ訳が無いので、題などの情報だけのパック（= 英語だけ。段 8 の C）。story は同じく MIT
cp ../vendor/zork2/zork2.z3 "$OUT/ZORK2.Z3"
python3 gen_pack.py "$OUT/ZORK2.Z3" "$OUT/ZORK2.ZMP" "title=Zork II" "story=ZORK2.Z3" \
    "author=Infocom (Dave Lebling, Marc Blank)" "license=story: MIT (historicalsource/zork2)"
cp ../vendor/zork3/zork3.z3 "$OUT/ZORK3.Z3"
python3 gen_pack.py "$OUT/ZORK3.Z3" "$OUT/ZORK3.ZMP" "title=Zork III" "story=ZORK3.Z3" \
    "author=Infocom (Marc Blank, Dave Lebling)" "license=story: MIT (historicalsource/zork3)"

SRC="main_pc98.c session.c pack.c tabload.c render_pc98.c save_dos.c pc98_text.c pc98_gfx.c pc98_music.c pc98_theme.c pc98_mag.c pc98_jis.c \
     kana_input.c kana_input_data.c jp_text.c ruby_tab.c misaki_data.c \
     translate.c translate_tab.c cmd.c cmd_tab.c"

# ---- PC-98（DOS/4GW）----
if [ -z "$ZM_HOST_ONLY" ]; then
    CFLAGS="-q -za99 -bt=dos -ox -zp4 -fpi87 -i=. $PC98_CFLAGS"   # PC98_CFLAGS: 見本を焼き分けるとき
    OBJS=""
    for s in $SRC; do
        o="$OUT/$(basename "${s%.c}").obj"
        wcc386 $CFLAGS -fo="$o" "$s"
        OBJS="$OBJS file $o"
    done
    cp "$WATCOM/binw/wstub.exe" "$OUT/" 2>/dev/null || true
    ( cd "$OUT" && wlink system dos4g option quiet option stack=65536 name ZENMAI.EXE \
          $(echo "$OBJS" | sed "s| $OUT/| |g") library clib3r )
    cp "$WATCOM/binw/dos4gw.exe" "$OUT/DOS4GW.EXE"
fi
# 本文の左右の縁の絵柄（.MAG・場面ごと）。適当なタイル模様（gen_edge_mag.py）
python3 gen_edge_mag.py "$OUT" >/dev/null
# 起動画面の曲（PMD が鳴らす）と、その常駐ドライバ（README = pc98-music/README.md）
cp pc98-music/*.M pc98-music/*.INI pc98-music/PMD86.COM pc98-music/PMD.COM "$OUT/"

# ---- ホスト（記録の突き合わせ用）----
cc -std=gnu11 -O1 -DPC98_HOST -I. -w $ZM_HOST_CFLAGS $SRC -o "$OUT/zenmai-host"

if [ -n "$ZM_HOST_ONLY" ]; then
    echo "OK: $OUT/zenmai-host（ZM_HOST_ONLY: EXE は建てていない）"
else
    echo "OK: $OUT/ZENMAI.EXE ($(du -h "$OUT/ZENMAI.EXE" | cut -f1)) / $OUT/zenmai-host"
fi
