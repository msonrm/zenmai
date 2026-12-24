/* translate.c のホストハーネス: 入力（UTF-8・1 行 = 原文 TAB 打った語 TAB 表示形）→ 訳（1 行・訳せなければ `\\0` の 2 字）。
 *   gcc -std=gnu11 -O1 -o tr_test_host tr_test_host.c translate.c translate_tab.c tabload.c
 *   ./tr_test_host TRAN.SEC < 入力      （節 = gen_translate.py --work 作品 --sec TRAN.SEC）
 * ★表は PC-98 のパックと同じ節から読む = 作品を替えて突き合わせられる（test-translate.sh・2026-12-24） */
#include <stdio.h>
#include <string.h>
#include "translate.h"
#include "tabload.h"

extern const TlTab translate_tabs[];
extern const int translate_tabs_n;
extern const unsigned long translate_schema;

static int dec(const char *str, unsigned short *o)
{
    const unsigned char *s = (const unsigned char *)str;
    int k = 0;
    while (*s) {
        if (*s < 0x80) { o[k++] = *s; s++; }
        else if (*s < 0xE0) { o[k++] = (unsigned short)((s[0] & 31) << 6 | (s[1] & 63)); s += 2; }
        else { o[k++] = (unsigned short)((s[0] & 15) << 12 | (s[1] & 63) << 6 | (s[2] & 63)); s += 3; }
    }
    return k;
}

static void enc(unsigned c)
{
    if (c < 0x80) { putchar((int)c); return; }
    if (c < 0x800) putchar((int)(0xC0 | c >> 6));
    else { putchar((int)(0xE0 | c >> 12)); putchar((int)(0x80 | (c >> 6 & 63))); }
    putchar((int)(0x80 | (c & 63)));
}

int main(int argc, char **argv)
{
    static char line[16384];
    static unsigned short w[4096], ja[4096];
    FILE *sec = argc == 2 ? fopen(argv[1], "rb") : 0;
    if (!sec) {
        fprintf(stderr, "使い方: %s TRAN.SEC < 入力\n", argv[0]);
        return 2;
    }
    fseek(sec, 0, SEEK_END);
    const char *err = tab_load(sec, 0, (uint32_t)ftell(sec), translate_tabs, translate_tabs_n, translate_schema);
    fclose(sec);
    if (err) {
        fprintf(stderr, "%s: %s\n", argv[1], err);
        return 2;
    }
    while (fgets(line, sizeof line, stdin)) {
        line[strcspn(line, "\n")] = 0;
        char *echo = strchr(line, '\t');
        *echo++ = 0;
        char *said = strchr(echo, '\t');
        *said++ = 0;
        int n = dec(echo, w);
        tr_set_echo16(w, n);
        n = dec(said, w);
        tr_set_said16(w, n);
        const int r = tr_line(line, ja, 2048);
        if (r < 0) printf("\\0");
        for (int i = 0; i < r; i++) enc(ja[i]);
        putchar('\n');
    }
    return 0;
}
