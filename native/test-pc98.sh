#!/bin/sh
# PC-98 版の検査: 台本を**ホストと QuuBee の両方**で流し、記録（ZENMAI.LOG）が
# 1 バイトも違わないことを確かめる。★Open Watcom + DOS/4GW で建てた芯が、開発機の gcc で
# 建てた同じ芯と同じに動くことの証拠（訳・語彙そのものの正しさは test_translate / cmd_test_host が JS と照合済み）。
#
#   sh test-pc98.sh            # 建ててから流す。画面は pc98-out/<台本>-1x.png に残る
#
# ★QuuBee は**拡張メモリ 2MB**で流す（動かすのに要るものの下限。本体が要るメモリを増やしたらここで気付く）。
# 台本: 通し（../test/walkthrough*.txt に頭書きを足して作る walk-*.txt）と pc98-test/*.txt（かなで打つもの・ローマ字の打鍵で打つもの）。
# ★通しは乱数の種を Web 版の検査（test/run-walkthrough.js）と同じにして流し、**最後の場所と得点まで見る**（2026-12-24）。
#   種を固定していなかったあいだは、Zork I の通しが途中で死んでいても「落ちない・記録が同じ」だけで通っていた
# その前に、かな入力の核（test_kana_input）と本文の組み方（test_render_pc98）をホストで確かめる。
# pc98-test/layout.txt は組み方を画面で見るための台本（#!line）—— 画面は pc98-out/layout-1x.png。
# 要るもの: build-pc98.sh の道具一式・node・QuuBee のリポジトリ（QB_DIR、既定 ~/development/qb）
#
# ★`ZM_HOST_ONLY=1 sh test-pc98.sh` = **ホストの段だけ**（Watcom も QuuBee も node も要らない・CI が流す・2026-12-24）。
#   入る: かな入力・PMD の末尾・組み方・テーマ・story の探し方・台本をホストで流す（落ちない・記録が出る）・セーブの名前・romaji = kana。
#   外れる: EXE・MAG の突き合わせ（QuuBee のデコーダ）・QuuBee との記録の一致・拡張 1MB・起動画面の曲。
#   ★ホストの段は JS と C を突き合わせないので、「C は節目まで遅れてよい」（CLAUDE.md）とぶつからない
set -e
cd "$(dirname "$0")"
sh build-pc98.sh >/dev/null
# かな入力の核（打鍵 → 入力欄の字）
cc -std=c11 -Wall test_kana_input.c kana_input.c kana_input_data.c -o pc98-out/test_kana_input
pc98-out/test_kana_input || exit 1
# 配る常駐ドライバの末尾（余分なバイトがあると、PMD が起動時にウイルスの警告を出す）
python3 pmd_trim.py --check pc98-out/PMD86.COM pc98-out/PMD.COM || exit 1
# 本文の組み方（禁則・ぶら下げ・英字の語・ふりがなの位置）
# 縁の絵柄（.MAG）の復号を QuuBee のデコーダと突き合わせる（★MAG は圧縮のある形で作ってある）
if [ -z "$ZM_HOST_ONLY" ]; then
cc -std=gnu11 -Wall -I. test_mag.c pc98_mag.c -o pc98-out/test_mag
( cd pc98-out && ./test_mag FIELD.MAG WATER.MAG TEMPLE.MAG DEEP.MAG HOUSE.MAG > mag-c.txt && node ../test-mag.js FIELD.MAG WATER.MAG TEMPLE.MAG DEEP.MAG HOUSE.MAG > mag-js.txt \
  && cmp mag-c.txt mag-js.txt && echo "MAG: 5 枚とも QuuBee のデコーダと画素が一致" ) || { echo "NG MAG の復号が QuuBee と違う"; exit 1; }
fi
# 色の設定（INI）の読みと場面の照合
( cd pc98-out && cc -std=gnu11 -Wall -DPC98_HOST -I.. ../test_theme.c ../pc98_theme.c ../pc98_gfx.c -o test_theme && ./test_theme ) || exit 1
cc -std=gnu11 -Wall -DPC98_HOST -I. test_render_pc98.c pc98_text.c pc98_gfx.c pc98_theme.c pc98_mag.c pc98_jis.c misaki_data.c \
    jp_text.c ruby_data.c -o pc98-out/test_render_pc98
pc98-out/test_render_pc98 || exit 1
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
fail=0
# ★story の探し方（pack.h）: パックは識別だけを持ち、story は横に置く。識別の合わない story は使わない
story_case() {   # 名前 期待（ok = 起動する / それ以外 = 出るはずの文言）[台本（既定 = 英語）]
    ( cd "$TMP/story" && "$OLDPWD/pc98-out/zenmai-host" "$OLDPWD/${3:-pc98-test/english.txt}" >out.txt 2>&1 ) || true
    if [ "$2" = ok ]; then got=$([ -s "$TMP/story/ZENMAI.LOG" ] && echo y)
    else got=$(grep -q "$2" "$TMP/story/out.txt" && echo y); fi
    if [ "$got" = y ]; then
        echo "OK  story: $1"
    else
        echo "NG  story: $1"; cat "$TMP/story/out.txt"; fail=1
    fi
    rm -f "$TMP/story/ZENMAI.LOG"
}
mkdir -p "$TMP/story" && cp pc98-out/ZORK1.ZMP "$TMP/story/"
story_case "story が無い → 置くべき識別を言う" "no story file (release 119 / serial 880429)"
cp pc98-out/ZORK1.Z3 "$TMP/story/GAME.DAT"
story_case "別の名前（.DAT）でも識別で見つける" ok
python3 -c "import sys; b=bytearray(open(sys.argv[1],'rb').read()); b[0x17]^=1; open(sys.argv[2],'wb').write(b)" \
    pc98-out/ZORK1.Z3 "$TMP/story/GAME.DAT"
cp "$TMP/story/GAME.DAT" "$TMP/story/ZORK1.Z3"
story_case "識別の合わない story は使わない" "no story file"
# ★表の要約値（schema）が本体と違うパックは読む前に断る（ctab.py）
cp pc98-out/ZORK1.Z3 "$TMP/story/ZORK1.Z3"
python3 - pc98-out/ZORK1.ZMP "$TMP/story/ZORK1.ZMP" <<'PY'
import struct, sys
b = bytearray(open(sys.argv[1], 'rb').read())
n = struct.unpack_from('<H', b, 6)[0]
for i in range(n):
    sid, off, ln = struct.unpack_from('<4sII', b, 8 + 12 * i)
    if sid == b'TRAN':
        b[off] ^= 1
open(sys.argv[2], 'wb').write(b)
PY
story_case "表の版が本体と違うパックは断る" "the tables are for another version of Zenmai" pc98-test/kana.txt
story_case "英語で遊ぶなら表は読まない（版が違っても起動する）" ok
# ★パックの無い story は英語だけの作品として並ぶ（題はファイル名・セーブもその名前）
rm -f "$TMP/story/"*
cp pc98-out/ZORK2.Z3 "$TMP/story/"
story_case "パックの無い story（ZORK2.Z3）を英語で遊ぶ" ok pc98-test/zork2.txt
[ -s "$TMP/story/ZORK2.SAV" ] && echo "OK  story: パックの無い story のセーブは ZORK2.SAV" || { echo "NG  story: ZORK2.SAV が無い"; fail=1; }
rm -f "$TMP/story/"*
story_case "作品が 1 つも無い → 置くものを言う" "no game here"
# 通しの台本を作る（`#` の行 = JS の検査用の指示は、台本では注釈として飛ぶ）
walk() {   # 名前 作品 手の列 [頭に足す行]
    { [ -z "$4" ] || echo "$4"; echo "#!work $2"; echo "#!seed 0x5EED5EED"; grep -v '^//' "../test/$3"; } > "$TMP/$1.txt"
}
walk walk-zork1 ZORK1 walkthrough.txt '#!english'
walk walk-zork1-ja ZORK1 walkthrough-zork1-ja.txt
walk walk-zork2 ZORK2 walkthrough-zork2.txt '#!english'
walk walk-zork2-astray ZORK2 walkthrough-zork2-astray.txt '#!english'
walk walk-zork3 ZORK3 walkthrough-zork3.txt '#!english'
walk walk-zork2-ja ZORK2 walkthrough-zork2-ja.txt
walk walk-zork3-ja ZORK3 walkthrough-zork3-ja.txt
# ★ボートに乗ったまま読む・食べる（Zork I・session.c の zm_insert_obj）。通しの手でボートに乗るまで（「ふねにのる」）進めてから試す
walk boat-all ZORK1 walkthrough-zork1-ja.txt
sed '/^ふねにのる$/q' "$TMP/boat-all.txt" > "$TMP/walk-boat.txt"; rm -f "$TMP/boat-all.txt"
printf '%s\n' ボートをよむ ボートをたべる みる >> "$TMP/walk-boat.txt"
# ★QuuBee は 1 本ずつ独立なので、4 本ずつ同時に流しておく（結果は下の周回で順に見る・2026-12-31）
if [ -z "$ZM_HOST_ONLY" ]; then
    ls "$TMP"/walk-*.txt pc98-test/*.txt | TMP=$TMP xargs -P 4 -I{} sh -c \
        'n=$(basename "$1" .txt); mkdir -p "$TMP/$n"; PC98_EXTMEM=2 node pc98_run.js "$1" "$TMP/$n/qb" >"$TMP/$n/run.txt" 2>&1 || touch "$TMP/$n/run.ng"' sh {}
fi
for s in "$TMP"/walk-*.txt pc98-test/*.txt; do
    name=$(basename "$s" .txt)
    case "$s" in /*) src=$s;; *) src=$PWD/$s;; esac
    mkdir -p "$TMP/$name/host"
    cp pc98-out/*.ZMP pc98-out/*.Z3 pc98-out/*.INI "$TMP/$name/host/"     # ★作品 = パック + story（pack.h）。全部置く
    ( cd "$TMP/$name/host" && "$OLDPWD/pc98-out/zenmai-host" "$src" ) >"$TMP/$name/host.txt" 2>&1 \
        || { echo "NG  $name: ホスト版が落ちた"; cat "$TMP/$name/host.txt"; fail=1; continue; }
    if [ -n "$ZM_HOST_ONLY" ]; then
        if [ -s "$TMP/$name/host/ZENMAI.LOG" ]; then echo "OK  $name: ホストで $(wc -l < "$TMP/$name/host/ZENMAI.LOG") 行"
        else echo "NG  $name: 記録が空"; fail=1; fi
        continue
    fi
    [ ! -e "$TMP/$name/run.ng" ] || { cat "$TMP/$name/run.txt"; fail=1; continue; }
    cp "$TMP/$name/qb/screen-1x.png" "pc98-out/$name-1x.png"
    if cmp -s "$TMP/$name/host/ZENMAI.LOG" "$TMP/$name/qb/ZENMAI.LOG"; then
        echo "OK  $name: $(wc -l < "$TMP/$name/host/ZENMAI.LOG") 行一致（$(head -1 "$TMP/$name/run.txt")）"
    else
        echo "NG  $name: 記録が違う"
        diff "$TMP/$name/host/ZENMAI.LOG" "$TMP/$name/qb/ZENMAI.LOG" | head -20
        fail=1
    fi
done
# ★通しが着いた所（最後の状態行 = 部屋と「得点/手数」）。VM が食い違うと途中で死ぬか、結末に着かない
walk_end() {   # 名前 部屋 得点/手数
    got=$(grep -e '^# ' "$TMP/$1/host/ZENMAI.LOG" | grep -v -e '^# theme' -e '^# music' -e '^# picture' | tail -2 | tr '\n' ' ')
    if [ "$got" = "# $2 # Score: $3 " ]; then echo "OK  $1: $2・$3"; else echo "NG  $1: 期待 $2・$3 / 実際 $got"; fail=1; fi
}
walk_end walk-zork1 "Stone Barrow" 350/362
walk_end walk-zork1-ja 石塚 350/362
walk_end walk-zork2 "Landing" 400/402
walk_end walk-zork2-ja 踊り場 400/402
walk_end walk-zork2-astray "Room of Blue Mist" -20/269   # 解法から外れて死ぬ列（前の通し）。得点が負の表示（-20 が 65516 と出ていた）を見る
walk_end walk-zork3-ja ゾークの宝物庫 7/266
walk_end walk-zork3 "Treasury of Zork" 7/266       # 結末。`master, stay` が通らないと着かない
# ★原作の story の不具合の手当て（2026-12-31）: 固まらずに最後の手まで着き、まともな返事をする
walk_end walk-boat ダムの下 319/319
walk_end yuks 果てしない階段 0/5
walk_end restart 果てしない階段 0/3         # やりなおした後の 3 手だけが数えられる
if [ "$(grep -A1 -e '^＞かいだんをとる' -e '^＞ランタンにはいる' "$TMP/yuks/host/ZENMAI.LOG" | grep -c -e '勇敢な試みだ' -e '本気ではあるまい' -e '興味深い考えだ' -e 'なんという着想')" = 5 ]; then
    echo "OK  yuks: 断りの返事が 5 回とも読める"
else
    echo "NG  yuks: 断りの返事"; cat "$TMP/yuks/host/ZENMAI.LOG"; fail=1
fi
# ★区切りの字（. , "）と、続いた空白（pc98-test/separators.txt）
sep_case() {   # 打った行 返事に出るはずの文
    if grep -F -x -A3 -e "＞$1" "$TMP/separators/host/ZENMAI.LOG" | grep -q -F -e "$2"; then echo "OK  区切り: $1"; else echo "NG  区切り: $1 → $2 が出ない"; fail=1; fi
}
sep_case 'open mailbox. take leaflet' 'Taken.'
sep_case 'drop leaflet, mailbox' "You don't have the small mailbox."
sep_case 'drop leaflet' 'Dropped.'
sep_case 'take   leaflet' 'Taken.'
sep_case 'say "hello"' 'Hello.'
sep_case 'abcdefghijk1' "I don't know the word"
# 参考: 拡張 1MB でも日本語の台本が通るか（★1MB は目標ではないので落とさない。届かなくなったら気付くための表示。
#   確保の順番を変えると届かなくなる —— 大きなもの（story・表）を先に、本文の環の塊を後に・段 8）
if [ -z "$ZM_HOST_ONLY" ] && PC98_EXTMEM=1 node pc98_run.js pc98-test/kana.txt "$TMP/kana/qb1" >/dev/null 2>&1 \
    && cmp -s "$TMP/kana/host/ZENMAI.LOG" "$TMP/kana/qb1/ZENMAI.LOG"; then
    echo "参考 拡張 1MB: kana が通る"
elif [ -z "$ZM_HOST_ONLY" ]; then
    echo "参考 拡張 1MB: ★kana が通らない（要件の 2MB では動く）"
fi
# ★セーブは作品ごとの名前（ZORK1.ZMP → ZORK1.SAV）。kana.txt はセーブの往復をする
if [ -s "$TMP/kana/host/ZORK1.SAV" ] && [ ! -e "$TMP/kana/host/ZENMAI.SAV" ] && [ ! -e "$TMP/kana/host/ZORK1.TMP" ]; then
    echo "OK  セーブは ZORK1.SAV"
else
    echo "NG  セーブの名前"; ls "$TMP/kana/host"; fail=1
fi
# ★入力欄の幅（62 桁 = 全角 31 字・main_pc98.c の IN_COLS）。40 字ぶん打っても 31 字で止まる。
#   拗音（打鍵 1 つで 2 字増える）は越える手前で止まり、組み立て途中の ky が欄に残る（ちょうど 62 桁）
if grep -qx '＞あいうえおあいうえおあいうえおあいうえおあいうえおあいうえおあ' "$TMP/long/host/ZENMAI.LOG" \
    && grep -qx '＞きゃきゃきゃきゃきゃきゃきゃきゃきゃきゃきゃきゃきゃきゃきゃky' "$TMP/long/host/ZENMAI.LOG"; then
    echo "OK  入力欄の幅: 全角 31 字で止まる"
else
    echo "NG  入力欄の幅"; grep '^＞' "$TMP/long/host/ZENMAI.LOG"; fail=1
fi
# ★ローマ字の台本は kana.txt と同じコマンドを打鍵で打つので、記録も同じでなければならない
if cmp -s "$TMP/kana/host/ZENMAI.LOG" "$TMP/romaji/host/ZENMAI.LOG"; then
    echo "OK  romaji = kana: 打鍵で打っても記録が同じ"
else
    echo "NG  romaji と kana の記録が違う"
    diff "$TMP/kana/host/ZENMAI.LOG" "$TMP/romaji/host/ZENMAI.LOG" | head -20
    fail=1
fi
# ★起動画面の曲（PMD86 / PMD.COM で鳴る・PMD が無くても起動する・RETURN で消える）
[ -n "$ZM_HOST_ONLY" ] || node test-pc98-music.js || fail=1
exit $fail
