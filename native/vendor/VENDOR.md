MojoZork f94c3104 (https://github.com/icculus/mojozork, zlib license)
2026-08-19 vendoring。埋め込みは multizorkd 方式(#include + opcode 表差し替え)。

パッチ(2026-08-19): 非アラインの uint16 ロード 2 箇所を memcpy 化(opcode_call の
ローカル既定値読み・opcode_loadw)。ARM/x86 では動くが、MIPS(PS1)では例外/誤読になる
移植性バグ。挙動は同一(生バイトコピー)。upstream への報告価値あり。

パッチ(2026-08-20): print_zscii のスタックバッファ 512→2048(Zork I の最長文字列
約 1.3KB が malloc 経路に落ちてフリーズしていた —— PS1 側の malloc は当初スタブだった。
lib.c に LIFO アリーナ malloc も実装済みで二重に安全)。

パッチ(2026-12-24): 入力の切り分け(tokenizeUserInput)を Z-machine 標準 13.6 に合わせた。
① 区切りの字(`.` `,` `"`)が語にならず、後ろに空白が続くと残りの入力ごと捨てていた
(`master, stay` → `master` だけ。`take all, drop leaflet` の後ろ半分も消えた)。
空白が 2 つ続いたときに残りを捨てていたのも同じ所。
② 記号の語を辞書で引くときの A2 への切り替えが 3(版 1・2 の値)だった。版 3 以降は 5。
この 2 つで `robot, go south`・`say "float"`・`master, stay` が通り、Zork III が最後まで解ける。
パッチ(2026-12-24): calculateStatusBar の得点を符号つきに(-20 点が `65516` と出ていた)。
パッチ(2026-12-24): 同じ関数の zchars[12] に、英字 11 字 + 数字の語で 1 つはみ出して書いていた。残り 1 つで止める。
どれも upstream への報告価値あり。
