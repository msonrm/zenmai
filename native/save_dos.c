/* Zenmai セーブ —— DOS 版（PC-98。card.c / save_file.c の対）。
 * ★置き場はカレントディレクトリの <パックの名前>.SAV（ZORK1.ZMP なら ZORK1.SAV）。作品ごとに分ける
 *   （2026-09-29。それまでは ZENMAI.SAV の 1 つ —— 作品を足すと別の作品のセーブを読んでしまう）。
 *   書式は PS1 / SDL と同じ（session.c が作る）ので、ファイルを持ち運べば版をまたいで続きから遊べる。 */
#include <stdio.h>
#include "card.h"
#include "save_dos.h"

static char SAVE_PATH[13] = "ZENMAI.SAV";
static char TEMP_PATH[13] = "ZENMAI.TMP";   /* ★書きかけの置き場（下の card_save） */

void save_dos_name(const char *base)
{
    snprintf(SAVE_PATH, sizeof SAVE_PATH, "%.8s.SAV", base);
    snprintf(TEMP_PATH, sizeof TEMP_PATH, "%.8s.TMP", base);
}

int card_save(const unsigned char *data, int len)
{
    if (len <= 0 || len > CARD_DATA_MAX)
        return 0;
    /* ★まず別名（<作品>.TMP）に書き、書き切れたときだけ本物と差し替える（2026-12-24）。
     *   以前は本物へ直に書いていたので、途中で失敗する（フロッピーが一杯など）と前のセーブまで消えた。
     *   ★DOS の rename は行き先があると失敗するので、先に消してから移す */
    FILE *f = fopen(TEMP_PATH, "wb");
    if (!f)
        return 0;
    /* ★書けた長さと fclose の両方で判定する（フロッピーが一杯でも「保存できた」と言わない）。
     *   ★fclose は**必ず**呼ぶ（以前は書き切れないと飛ばしていた = DOS の少ないファイルの口が漏れた） */
    const size_t n = fwrite(data, 1, (size_t)len, f);
    const int closed = fclose(f) == 0;
    if (n != (size_t)len || !closed) {
        remove(TEMP_PATH);
        return 0;
    }
    remove(SAVE_PATH);
    return rename(TEMP_PATH, SAVE_PATH) == 0 ? 1 : 0;
}

int card_load(unsigned char *out, int max)
{
    FILE *f = fopen(SAVE_PATH, "rb");
    if (!f)
        return -1;
    const size_t n = fread(out, 1, (size_t)max, f);
    fclose(f);
    return n > 0 ? (int)n : -1;
}

int card_have(void)
{
    FILE *f = fopen(SAVE_PATH, "rb");
    if (!f)
        return 0;
    const int c = fgetc(f);
    fclose(f);
    return c != EOF;
}
