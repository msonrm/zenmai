#!/usr/bin/env python3
"""PMD の常駐ドライバ（PMD86.COM / PMD.COM）の末尾を、作者の署名のところで切る。

    python3 pmd_trim.py PMD86.COM PMD.COM           # 切り詰める（切ってあれば何もしない）
    python3 pmd_trim.py --check PMD86.COM PMD.COM   # 署名で終わっているかを見るだけ（検査用）

★PMD は起動時に、自分のファイルの**最後の 16 バイト**が署名 "M.Kajihara(KAJA)" かを見る（PMD の VIRUSCHK.INC）。違うと
  「!警告! プログラムがウイルスに侵されている可能性があります。」と出す。署名のうしろには初期値の無い変数（db ? / dw ?）が
  18 バイトあり、元の作り方（LINK → .COM）ではファイルに入らないが、UASM の `-bin` は 0 で書き出す。それで警告が出ていた
  （2026-12-24・QuuBee で見つかった）。
★切ってよい理由: 18 バイトの変数はどれも、読む前に書かれる（PMD.ASM / VIRUSCHK.INC で確かめた）。0 であることを当てにしていない。
★署名と同じ字の並びは題名の表示にもある（ファイルの途中）。見るのは**最後の**もの。うしろに 0 以外があれば切らずに止まる。
"""
import sys

SIG = b'M.Kajihara(KAJA)'


def tail(data, name):
    """署名のうしろのバイト列"""
    at = data.rfind(SIG)
    if at < 0:
        sys.exit(f'NG  {name}: 署名が無い')
    return data[at + len(SIG):]


def main(args):
    check = args[:1] == ['--check']
    files = args[1:] if check else args
    if not files:
        sys.exit(__doc__)
    bad = 0
    for name in files:
        with open(name, 'rb') as f:
            data = f.read()
        rest = tail(data, name)
        if check:
            if rest:
                print(f'NG  {name}: 署名のうしろに {len(rest)} バイトある（PMD がウイルスの警告を出す・pmd_trim.py で切る）')
                bad = 1
            else:
                print(f'OK  {name}: 末尾が署名で終わっている（PMD の自己検査に通る形）')
        elif rest:
            if any(rest):
                sys.exit(f'NG  {name}: 署名のうしろに 0 でないバイトがある（切らない）')
            with open(name, 'wb') as f:
                f.write(data[:len(data) - len(rest)])
            print(f'{name}: 末尾の 0 を {len(rest)} バイト切った（{len(data)} → {len(data) - len(rest)}）')
    return bad


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
