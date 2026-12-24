/* かな → 英語コマンド(src/command.js toCommand の C 移植)。 */
#include "cmd.h"
#include "cmd_data.h"

typedef unsigned short u16;

enum { IN_MAX = 128, OBJ_MAX = 12, OUT_W = 24 };

/* ---- 小物 ---- */

static int is_ws(u16 c) { return c == ' ' || c == '\t' || c == 0x3000; }

static u16 kana1(u16 c)
{
    if (c >= 0x30A1 && c <= 0x30F6) c = (u16)(c - 0x60);      /* カタカナ→ひらがな */
    else if (c >= 0xFF01 && c <= 0xFF5E) c = (u16)(c - 0xFEE0); /* 全角英数→半角 */
    if (c == 0xFF0D || c == 0x2014) c = 0x30FC;                /* －— → ー */
    if (c >= 'A' && c <= 'Z') c = (u16)(c + 32);
    return c;
}

static int u16_starts(const u16 *s, int n, int at, const u16 *p, int pl)
{
    if (at + pl > n) return 0;
    for (int i = 0; i < pl; i++)
        if (s[at + i] != p[i]) return 0;
    return 1;
}

static int is_small(u16 c)
{
    switch (c) {
    case 0x3041: case 0x3043: case 0x3045: case 0x3047: case 0x3049:
    case 0x3063: case 0x3083: case 0x3085: case 0x3087: case 0x308E:
    case 0x3095: case 0x3096: case 0x30FC:
        return 1;
    }
    return 0;
}

static void put_j(u16 *dst, int *o, int max, const u16 *s, int n)
{
    for (int i = 0; i < n && *o < max; i++)
        dst[(*o)++] = s[i];
}

/* ★数字（「4 に合わせる」）は語彙に無いので、溜めに字が無い。打った列（s）の中の位置を NUM_OFF から上の番地で指し、
   溜めを引く口（jp / ap）がこちらへ振り分ける。入れ子の呼び出しは自分の列を持つ（入口の run が控えて戻す） */
enum { NUM_OFF = 0x40000000 };
static const u16 *num_j;               /* 打った列（かなに揃えたもの。数字は半角） */
static const char *num_a;              /* 同じものの ASCII（数字の所だけ意味がある） */

static const u16 *jp(unsigned int off) { return off >= NUM_OFF ? num_j + (off - NUM_OFF) : cm_jpool + off; }
static const char *ap(unsigned int off) { return off >= NUM_OFF ? num_a + (off - NUM_OFF) : cm_apool + off; }

static void put_pool(u16 *dst, int *o, int max, unsigned int off, int n)
{
    put_j(dst, o, max, jp(off), n);
}

static void put_frag(u16 *dst, int *o, int max, int fi)
{
    put_pool(dst, o, max, cm_frags[fi].off, cm_frags[fi].len);
}

/* ---- 語彙 ---- */

static const CmLex *word_at(const u16 *s, int n, int at)
{
    for (int i = 0; i < CM_LEX_N; i++) {
        const CmLex *e = &cm_lex[i];
        if (!u16_starts(s, n, at, cm_jpool + e->kn, e->knl))
            continue;
        if (at + e->knl < n && is_small(s[at + e->knl]))
            continue;
        return e;
    }
    return 0;
}

/* 数字の並びは 1 語の「物」として、そのまま原作へ渡す（`turn dial to 4`・command.js の numAt・2026-11-15）。
   漢数字は受けない。★戻す語は 1 つを使い回す（呼ぶ側は次を引く前に写す） */
static const CmLex *token_at(const u16 *s, int n, int at)
{
    static CmLex num;
    int l = 0;
    while (at + l < n && s[at + l] >= '0' && s[at + l] <= '9') l++;
    if (!l) return word_at(s, n, at);
    num.knl = num.dpl = num.jl = num.fl = num.wl = (unsigned short)l;
    num.dp = num.jo = num.fo = num.wo = NUM_OFF + (unsigned int)at;
    num.kind = CMK_OBJ;
    num.vidx = -1;
    return &num;
}

static int map_find(const CmMap *tab, int n, const u16 *s, int sn)
{
    for (int i = 0; i < n; i++)
        if (tab[i].kl == sn && u16_starts(s, sn, 0, cm_jpool + tab[i].ko, tab[i].kl))
            return i;
    return -1;
}

static int has_tok(const CmVerb *v, int tok) { return (v->mask & tok) != 0; }

static int role_tok(int role)
{
    switch (role) {
    case CMR_IN: return CMT_IN;
    case CMR_ON: return CMT_ON;
    case CMR_UNDER: return CMT_UNDER;
    case CMR_BEHIND: return CMT_BEHIND;
    case CMR_FROM: return CMT_FROM;
    case CMR_TO: return CMT_TO;
    case CMR_WITH: return CMT_WITH;
    }
    return 0;
}

static int is_spatial(int role)
{
    return role == CMR_IN || role == CMR_ON || role == CMR_UNDER ||
           role == CMR_BEHIND || role == CMR_FROM;
}

/* jpool 部分文字列に needle(u16 1 字)が含まれるか */
static int jhas_char(unsigned int off, int len, u16 c)
{
    for (int i = 0; i < len; i++)
        if (cm_jpool[off + i] == c) return 1;
    return 0;
}

static int jhas_sub(unsigned int off, int len, const u16 *p, int pl)
{
    for (int i = 0; i + pl <= len; i++) {
        int ok = 1;
        for (int t = 0; t < pl && ok; t++)
            ok = cm_jpool[off + i + t] == p[t];
        if (ok) return 1;
    }
    return 0;
}

/* ---- 本体 ---- */

typedef struct {
    int kind, vidx;                    /* CMK_*・動詞の番号（動詞でなければ -1） */
    int role;                          /* CMR_* / CMR_NONE */
    unsigned int jo; int jl;           /* 打った形(ja) */
    unsigned int fo; int fl;           /* 打った形の表示形(form)。{SAID} に差す */
    unsigned int dp; int dpl;          /* 代表形(disp) */
    unsigned int wo; int wl;           /* 英単語 */
    int vehicle, is_all;
    unsigned short ooff, on;
} Tok;

static void unknown_push(CmdRes *r, const u16 *s, int n)
{
    if (r->unknown_n >= 8 || n <= 0) return;
    int m = n > 32 ? 32 : n;
    for (int i = 0; i < m; i++)
        r->unknown[r->unknown_n][i] = s[i];
    r->unknown_lens[r->unknown_n] = m;
    r->unknown_n++;
}

static void note_guide(CmdRes *r)
{
    for (int i = 0; i < r->unknown_n; i++) {
        u16 k[32];
        for (int t = 0; t < r->unknown_lens[i]; t++)
            k[t] = kana1(r->unknown[i][t]);
        int g = map_find(cm_guide, CM_GUIDE_N, k, r->unknown_lens[i]);
        if (g >= 0) {
            r->note_len = 0;
            put_pool(r->note, &r->note_len, 160, cm_guide[g].vo, cm_guide[g].vl);
            return;
        }
    }
}

/* ★語の途中を食った切れ端（command.js の `mid`・2026-11-27）。走査の中で覚え、送るものが決まったあとで止める。
   入れ子の呼び出し（命令形の読み直し）は自分の分を持つ（入口の run が控えて戻す） */
static u16 mid_buf[32];
static int mid_len;

static void run(const u16 *in, int inlen, int pending_verb, CmdRes *r, int plain);

/* 次が助詞で始まるか（「らんぷ」+「をつけろ」は語の途中ではない = 助詞の先が読めなかっただけ） */
static int starts_particle(const u16 *s, int n, int at)
{
    for (int q = 0; q < CM_PART_N; q++)
        if (u16_starts(s, n, at, cm_jpool + cm_parts[q].po, cm_parts[q].pl)) return 1;
    return 0;
}

/* 命令形 → 終止形に戻して、きれいに通る（送れる・余りが無い）ものがあれば out に入れて 1（command.js の viaImperative）。
   ★戻した形をもう一度戻さない（plain = 1） */
static int via_imperative(const u16 *raw, int rn, int pending_verb, CmdRes *out)
{
    for (int q = 0; q < (int)CM_IMP_N; q++) {
        const CmImp *im = &cm_imper[q];
        if (im->el > rn || !u16_starts(raw, rn, rn - im->el, cm_jpool + im->eo, im->el)) continue;
        u16 raw2[IN_MAX];
        int n2 = rn - im->el;
        for (int t = 0; t < n2; t++) raw2[t] = raw[t];
        for (int t = 0; t < im->tl && n2 < IN_MAX; t++) raw2[n2++] = cm_jpool[im->to + t];
        run(raw2, n2, pending_verb, out, 1);
        if (out->has_command && !out->unknown_n) return 1;
    }
    return 0;
}

/* strip: 句読点と空白を除く(原文の字種は保つ) */
static int strip(const u16 *in, int inlen, u16 *raw)
{
    int rn = 0;
    for (int i = 0; i < inlen && rn < IN_MAX; i++) {
        u16 c = in[i];
        if (c == 0x3002 || c == 0x3001 || c == 0xFF0E || c == 0xFF0C ||
            c == 0xFF01 || c == 0xFF1F || is_ws(c))
            continue;
        raw[rn++] = c;
    }
    return rn;
}

/* ---- 呪文・口に出す語・呼びかけ（command.js の spellOf / speechOf / actorRe・2026-12-24）----
 * ★呪文は動詞と目的語に分けず、**句まるごと**で引く（「こおり」のような日常語と衝突するので語彙の表に載せない）。
 *   原作は引用符の中の語だけを読むので `say "freeze"` の形で送る。
 * ★口に出す語（なぞなぞの「井戸」）は、裸だと物の名前と区別が付かない。カギカッコ・「と答える／言う」・「だ／です」のどれかが要る。
 * ★呼びかけは**読点つきの呼び名が頭に付く**形だけ（「ろぼっとをみる」は物への命令）。中の命令はふつうの道で英語にする。 */

/* 語尾の表のどれかで終わっていれば、そこを外した長さ。無ければ -1（いちばん長く取る = JS の正規表現の最左） */
static int cut_tail(const u16 *t, int n, const CmStr *tab, int tn, int with_to)
{
    int best = -1;
    for (int i = 0; i < tn; i++) {
        int l = tab[i].len;
        if (l > n || !u16_starts(t, n, n - l, cm_jpool + tab[i].off, l)) continue;
        if (with_to && l < n && t[n - l - 1] == 0x3068) l++;      /* と */
        if (best < 0 || n - l < best) best = n - l;
    }
    return best;
}

/* かなに揃えて引用符を落とす */
static int unquote(const u16 *kraw, int rn, u16 *t)
{
    int n = 0;
    for (int i = 0; i < rn; i++) {
        const u16 c = kraw[i];
        if ((c >= 0x300C && c <= 0x300F) || c == 0x201C || c == 0x201D || c == '"' || c == '\'')
            continue;
        t[n++] = c;
    }
    return n;
}

static const CmSay *say_find(const CmSay *tab, int tn, const u16 *t, int n)
{
    for (int i = 0; i < tn; i++)
        if (tab[i].kl == n && u16_starts(t, n, 0, cm_jpool + tab[i].ko, n))
            return &tab[i];
    return 0;
}

static void put_cmd(CmdRes *r, const char *s, int n)
{
    for (int i = 0; i < n && r->command_len < 159; i++)
        r->command[r->command_len++] = s[i];
    r->command[r->command_len] = 0;
}

/* `動詞 "語"` を送る。復唱 = 「表示形」と唱える など（尾 = UI の文言の番号） */
static void put_say(CmdRes *r, const CmSay *p, int answer, int tail, int trace)
{
    put_cmd(r, answer ? "answer \"" : "say \"", answer ? 8 : 5);
    put_cmd(r, cm_apool + p->wo, p->wl);
    put_cmd(r, "\"", 1);
    r->has_command = 1;
    put_frag(r->echo, &r->echo_len, 96, 0);                       /* 「 */
    put_pool(r->echo, &r->echo_len, 96, p->fo, p->fl);
    put_frag(r->echo, &r->echo_len, 96, tail);
    r->trace = trace;
}

/* 口に出す語・呪文なら 1 */
static int run_say(const u16 *in, int inlen, const u16 *kraw, int rn, CmdRes *r)
{
    u16 t[IN_MAX];
    if (CM_SPEECH_N) {
        int quoted = 0, answer = 0, said = 0;
        for (int i = 0; i < inlen; i++)
            if (in[i] == 0x300C || in[i] == 0x300E || in[i] == 0x201C || in[i] == '"') quoted = 1;
        int n = unquote(kraw, rn, t);
        int c = cut_tail(t, n, cm_answer, CM_ANSWER_N, 1);
        if (c >= 0) {
            n = c;
            answer = 1;
        } else {
            for (int i = 0; i < 2 && (c = cut_tail(t, n, cm_cast, CM_CAST_N, 1)) >= 0; i++) { n = c; said = 1; }
        }
        if (quoted || answer || said || cut_tail(t, n, cm_assert, CM_ASSERT_N, 0) >= 0) {
            const CmSay *p = say_find(cm_speech, CM_SPEECH_N, t, n);
            if (p) { put_say(r, p, answer, answer ? 21 : 22, CMD_TR_SPEECH); return 1; }
        }
    }
    if (CM_SPELL_N) {
        int n = unquote(kraw, rn, t), c;
        for (int i = 0; i < 2 && (c = cut_tail(t, n, cm_cast, CM_CAST_N, 1)) >= 0; i++) n = c;
        const CmSay *p = say_find(cm_spells, CM_SPELL_N, t, n);
        if (p) { put_say(r, p, 0, 20, CMD_TR_SPELL); return 1; }
    }
    return 0;
}

/* 呼びかけの相手。頭が「呼び名 + よ? + 読点」なら、その後ろの位置を *rest に入れて返す（in は前の空白を落としたもの） */
static const CmSay *actor_of(const u16 *in, int n, int *rest)
{
    for (int i = 0; i < (int)CM_ACTOR_N; i++) {                   /* ★長い名前から並んでいる（gen_cmd.py） */
        const CmSay *a = &cm_actors[i];
        int k = 0;
        while (k < a->kl && k < n && kana1(in[k]) == cm_jpool[a->ko + k]) k++;
        if (k < a->kl) continue;
        if (k < n && kana1(in[k]) == 0x3088) k++;                 /* よ */
        if (k < n && (in[k] == 0x3001 || kana1(in[k]) == ',')) { *rest = k + 1; return a; }
    }
    return 0;
}

/* 呼びかけの中の命令を英語にして、頭に `robot, ` を付ける。★中でもう一度の呼びかけは見ない（in_actor） */
static int in_actor;

static void run_actor(const CmSay *a, const u16 *rest, int rn, int pending_verb, CmdRes *r, int plain)
{
    static CmdRes tmp;
    u16 raw[IN_MAX];
    const int n = strip(rest, rn, raw);
    if (!n) {
        r->trace = CMD_TR_ACTOR_EMPTY;
    } else {
        /* そのままで通らなければ、終止形に戻して当たるものを採る（「とれ」→「とる」）。
           ★逆の順は、命令形らしい語尾の物の名前が動詞に化ける（command.js の注） */
        in_actor = 1;
        run(rest, rn, pending_verb, r, plain);
        if (!(r->has_command && !r->unknown_n) && via_imperative(raw, n, pending_verb, &tmp)) *r = tmp;
        in_actor = 0;
    }
    u16 echo[96];
    int el = 0;
    put_pool(echo, &el, 96, a->fo, a->fl);
    put_frag(echo, &el, 96, 19);                                  /* 、 */
    put_j(echo, &el, 96, r->echo, r->echo_len);
    for (int t = 0; t < el; t++) r->echo[t] = echo[t];
    r->echo_len = el;
    if (r->trace == CMD_TR_SPELL) {
        r->has_command = 0;
        r->command_len = 0;
        r->trace = CMD_TR_ACTOR_SPELL;
    }
    if (!r->has_command) return;
    /* 頭に「相手, 」を付ける。★「渡せ／よこせ」は話し手に渡させること（`give X` だけでは誰に渡すか足りない） */
    char inner[160];
    const int il = r->command_len;
    int give = il > 5, to = 0;
    for (int t = 0; t < 5 && give; t++) give = r->command[t] == "give "[t];
    for (int t = 0; t + 4 <= il; t++)
        to |= r->command[t] == ' ' && r->command[t + 1] == 't' && r->command[t + 2] == 'o' && r->command[t + 3] == ' ';
    for (int t = 0; t < il; t++) inner[t] = r->command[t];
    r->command_len = 0;
    put_cmd(r, cm_apool + a->wo, a->wl);
    put_cmd(r, ", ", 2);
    put_cmd(r, inner, il);
    if (give && !to) put_cmd(r, " to me", 6);
    r->trace = CMD_TR_ACTOR;
}

static void run_core(const u16 *in, int inlen, int pending_verb, CmdRes *r, int plain)
{
    static const u16 NEG1[] = {0x306A, 0x3044};                          /* ない */
    static const u16 NEG2[] = {0x306A, 0x3044, 0x3067};                  /* ないで */
    static const u16 NEG3[] = {0x306C};                                  /* ぬ */
    static const u16 NEG4[] = {0x307E, 0x305B, 0x3093};                  /* ません */
    static const u16 NEG5[] = {0x306A, 0x304B, 0x3063, 0x305F};          /* なかった */

    for (int i = 0; i < (int)sizeof(*r) / 4; i++)
        ((int *)r)[i] = 0;
    r->verb_idx = -1;

    u16 raw[IN_MAX];
    int rn = strip(in, inlen, raw);
    if (rn == 0) { r->trace = CMD_TR_EMPTY; return; }

    /* 英語のまま(trim して全部 ASCII 印字) */
    {
        int a = 0, b = inlen;
        while (a < b && is_ws(in[a])) a++;
        while (b > a && is_ws(in[b - 1])) b--;
        int all_ascii = b > a;
        for (int i = a; i < b && all_ascii; i++)
            all_ascii = in[i] >= 0x20 && in[i] <= 0x7E;
        if (all_ascii) {
            for (int i = a; i < b && r->command_len < 159; i++)
                r->command[r->command_len++] = (char)in[i];
            r->command[r->command_len] = 0;
            r->has_command = 1;
            put_j(r->echo, &r->echo_len, 96, in + a, b - a);
            r->trace = CMD_TR_ENGLISH;
            return;
        }
    }

    u16 kraw[IN_MAX];
    for (int i = 0; i < rn; i++)
        kraw[i] = kana1(raw[i]);

    /* パーサの語 / はい・いいえ(raw か kana(raw) の完全一致) */
    {
        int m = map_find(cm_pwords, CM_PW_N, raw, rn);
        if (m < 0) m = map_find(cm_pwords, CM_PW_N, kraw, rn);
        if (m >= 0) {
            for (int i = 0; i < cm_pwords[m].vl && r->command_len < 159; i++)
                r->command[r->command_len++] = cm_apool[cm_pwords[m].vo + i];
            r->command[r->command_len] = 0;
            r->has_command = 1;
            put_j(r->echo, &r->echo_len, 96, raw, rn);
            r->trace = CMD_TR_PARSER;
            return;
        }
        m = map_find(cm_yesno, CM_YN_N, raw, rn);
        if (m < 0) m = map_find(cm_yesno, CM_YN_N, kraw, rn);
        if (m >= 0) {
            for (int i = 0; i < cm_yesno[m].vl && r->command_len < 159; i++)
                r->command[r->command_len++] = cm_apool[cm_yesno[m].vo + i];
            r->command[r->command_len] = 0;
            r->has_command = 1;
            put_j(r->echo, &r->echo_len, 96, raw, rn);
            r->trace = CMD_TR_YESNO;
            return;
        }
    }

    /* 呼びかけ → 口に出す語 → 呪文 → 否定（command.js と同じ順。★「こげるな」のような呪文を否定より先に見る） */
    if (!in_actor) {
        int a = 0, rest = 0;
        while (a < inlen && is_ws(in[a])) a++;
        const CmSay *who = actor_of(in + a, inlen - a, &rest);
        if (who) {
            run_actor(who, in + a + rest, inlen - a - rest, pending_verb, r, plain);
            return;
        }
    }
    if (run_say(in, inlen, kraw, rn, r)) return;

    /* 否定は扱えない */
    {
        int neg = (rn >= 2 && u16_starts(raw, rn, rn - 2, NEG1, 2)) ||
                  (rn >= 3 && u16_starts(raw, rn, rn - 3, NEG2, 3)) ||
                  (rn >= 1 && u16_starts(raw, rn, rn - 1, NEG3, 1)) ||
                  (rn >= 3 && u16_starts(raw, rn, rn - 3, NEG4, 3)) ||
                  (rn >= 4 && u16_starts(raw, rn, rn - 4, NEG5, 4));
        /* ★語彙の語がその語尾を含んでいるなら否定ではない（「いぬ」「あんない」。command.js の endsWithWord と同じ） */
        for (int i = 0; neg && i < (int)CM_LEX_N; i++) {
            const int kl = cm_lex[i].knl;
            if (kl <= rn && u16_starts(kraw, rn, rn - kl, cm_jpool + cm_lex[i].kn, kl))
                neg = 0;
        }
        if (neg) {
            put_j(r->echo, &r->echo_len, 96, raw, rn);
            r->trace = CMD_TR_NEG;
            return;
        }
    }

    const u16 *s = kraw;
    char digits[IN_MAX];                                          /* 数字の ASCII（NUM_OFF の注） */
    for (int t = 0; t < rn; t++) digits[t] = kraw[t] < 0x80 ? (char)kraw[t] : ' ';
    num_j = kraw;
    num_a = digits;
    int n = rn;
    Tok found[24];
    int nf = 0;
    int hard_stop = 0;
    int i = 0;
    int prev_start = -1, prev_end = -1, prev_role = CMR_NONE;   /* 直前に当たった語（語の途中を食ったかを見る） */
    while (i < n) {
        const CmLex *hit = token_at(s, n, i);
        /* ★コマンドにならない語（原簿の「コマンド不適語」）。ここで止めて「知らない」と言う。
           ★**黙って読み飛ばしてはいけない** —— 飛ばすと読みの中の短い語が拾われ、
           「てんじょうをみる」が `look at grate`（錠）になる。打った本人には何が
           起きたか分からないまま、別の命令が実行される（打てないより悪い）。
           ★これは原作と同じ答え（原作に `look at ceiling` と打つと
           「`ceiling` という言葉は知らない」と返る）。 */
        if (hit && hit->kind == CMK_NOCMD) {
            unknown_push(r, cm_jpool + hit->dp, hit->dpl);
            put_pool(r->echo, &r->echo_len, 96, hit->dp, hit->dpl);
            note_guide(r);
            r->trace = CMD_TR_NOCMD;   /* ★断片ではなく「宣言された語」。1 字でも名指しする */
            return;
        }
        CmLex hv;                        /* ★数字の語は使い回しなので、次を引く前に写す（token_at） */
        if (hit) {
            hv = *hit;
            hit = &hv;
            prev_start = i;
            i += hit->knl;
            prev_end = i;
            put_pool(r->echo, &r->echo_len, 96, hit->dp, hit->dpl);
            int role = CMR_NONE;
            for (int p = 0; p < CM_PART_N; p++) {
                const CmPart *pt = &cm_parts[p];
                if (!u16_starts(s, n, i, cm_jpool + pt->po, pt->pl))
                    continue;
                int next = i + pt->pl;
                int goes = next >= n || token_at(s, n, next);
                for (int q = 0; q < CM_PART_N && !goes; q++)
                    goes = u16_starts(s, n, next, cm_jpool + cm_parts[q].po, cm_parts[q].pl);
                if (!goes)
                    continue;
                role = pt->role;
                prev_role = role;
                i = next;
                put_pool(r->echo, &r->echo_len, 96, pt->dp, pt->dpl);
                if (is_spatial(role) && i < n && (s[i] == 0x306B || s[i] == 0x3078)) {
                    put_j(r->echo, &r->echo_len, 96, s + i, 1);
                    i++;
                }
                break;
            }
            if (role == CMR_NONE) prev_role = CMR_NONE;
            if (nf < 24) {
                Tok *t = &found[nf++];
                t->kind = hit->kind; t->vidx = hit->vidx;
                t->role = role;
                t->jo = hit->jo; t->jl = hit->jl;
                t->fo = hit->fo; t->fl = hit->fl;
                t->dp = hit->dp; t->dpl = hit->dpl;
                t->wo = hit->wo; t->wl = hit->wl;
                t->vehicle = hit->vehicle;
                t->is_all = hit->is_all;
                t->ooff = hit->ooff;
                t->on = hit->on_;
            }
            continue;
        }
        int j = i + 1;
        while (j < n && !token_at(s, n, j)) j++;
        /* ★**語の直後に、助詞をはさまず知らない切れ端が続く** = その語は打った語の途中を食っている（プレイ日記・2026-11-27）。
           「きりかえをまわす」→ 木 + 絵画 で `turn painting`、「したろす」→ 方角の「下」で `down`。ここでは覚えるだけ（入口の run が止める）。
           食われた語はひと続きで見せる。右へは、続けて当たる 1 モーラの語（巣・絵・木）も含める */
        if (!mid_len && prev_end == i && prev_role == CMR_NONE && !starts_particle(s, n, i)) {
            int k = j;
            for (const CmLex *h = token_at(s, n, k); h && h->knl == 1; h = token_at(s, n, k)) k += h->knl;
            for (int t = prev_start; t < k && mid_len < 32; t++) mid_buf[mid_len++] = s[t];
        }
        /* 未知語。を/は/が を背負っていたら「物のつもり」= 送らない */
        int cut = -1;
        for (int t = i; t < j && cut < 0; t++)
            if (s[t] == 0x3092 || s[t] == 0x306F || s[t] == 0x304C) cut = t;
        if (cut < 0) {
            if (j > i) unknown_push(r, s + i, j - i);
        } else {
            if (cut > i) { unknown_push(r, s + i, cut - i); hard_stop = 1; }
            if (cut + 1 < j) unknown_push(r, s + cut + 1, j - cut - 1);
        }
        put_j(r->echo, &r->echo_len, 96, s + i, j - i);
        i = j;
        prev_end = -1;
    }

    if (hard_stop) {
        note_guide(r);
        r->trace = CMD_TR_UNKNOWN;
        return;
    }

    /* 動詞・方角・物 */
    Tok *verb = 0;
    Tok pverb;
    for (int t = 0; t < nf && !verb; t++)
        if (found[t].kind == CMK_VERB) verb = &found[t];
    if (!verb && pending_verb >= 0 && pending_verb < CM_VERB_N) {
        const CmVerb *v = &cm_verbs[pending_verb];
        pverb.kind = CMK_VERB; pverb.vidx = pending_verb;
        pverb.role = CMR_NONE;
        pverb.jo = v->jo; pverb.jl = v->jl;
        pverb.fo = 0; pverb.fl = 0;        /* 動詞は物ではないので {SAID} には出さない */
        pverb.dp = v->jo; pverb.dpl = v->jl;
        pverb.wo = v->ko; pverb.wl = v->kl;
        pverb.vehicle = 0; pverb.is_all = 0; pverb.ooff = 0; pverb.on = 0;
        verb = &pverb;
    }
    int vidx = verb ? verb->vidx : -1;
    const CmVerb *vv = vidx >= 0 ? &cm_verbs[vidx] : 0;

    Tok *dirs[8];
    int nd = 0;
    Tok *objs[OBJ_MAX];
    int no = 0;
    for (int t = 0; t < nf; t++) {
        if (found[t].kind == CMK_DIR && nd < 8) dirs[nd++] = &found[t];
        if (found[t].kind == CMK_OBJ && no < OBJ_MAX) objs[no++] = &found[t];
    }

    /* 方角だけ(WALK / 物なしの CLIMB・DISEMBARK も) */
    if (nd && (!verb || vidx == VK_WALK ||
               ((vidx == VK_CLIMB || vidx == VK_DISEMBARK) && !no))) {
        /* ★方角だけを送るのに余り（使わない物・知らない言葉）があるなら、命令形かもしれない（「きたへいけ」）。
           終止形に戻してきれいに通るなら、そちらを採る（command.js の viaImperative・2026-11-14）。★戻した形は 2 度戻さない */
        if ((no || r->unknown_n) && !plain) {
            static CmdRes tmp;              /* ★大きいので静的に（戻した形は 2 度戻さないので入れ子は 1 段だけ） */
            if (via_imperative(raw, rn, pending_verb, &tmp)) { *r = tmp; return; }
        }
        for (int t = 0; t < dirs[0]->wl && r->command_len < 159; t++)
            r->command[r->command_len++] = cm_apool[dirs[0]->wo + t];
        r->command[r->command_len] = 0;
        r->has_command = 1;
        r->trace = CMD_TR_DIR;
        return;
    }
    /* 中/外は ENTER/EXIT/LEAVE の動詞に含まれる */
    Tok *bare_dirs[8];
    int nbd = 0;
    for (int t = 0; t < nd; t++) {
        int inout = dirs[t]->wl == 2
            ? cm_apool[dirs[t]->wo] == 'i' && cm_apool[dirs[t]->wo + 1] == 'n'
            : dirs[t]->wl == 3 && cm_apool[dirs[t]->wo] == 'o';
        if (verb && (vidx == VK_ENTER || vidx == VK_EXIT || vidx == VK_LEAVE) && inout)
            continue;
        bare_dirs[nbd++] = dirs[t];
    }

    if (!verb) {
        if (r->unknown_n) {
            note_guide(r);
            r->trace = CMD_TR_UNKNOWN;
            return;
        }
        if (no) {
            for (int t = 0; t < objs[0]->wl && r->command_len < 159; t++)
                r->command[r->command_len++] = ap(objs[0]->wo)[t];
            r->command[r->command_len] = 0;
            r->has_command = 1;
            r->trace = CMD_TR_NOUN;
            for (int a = 0; a < objs[0]->on && r->alts_n < 4; a++) {
                const CmStr *w = &cm_others[objs[0]->ooff + a];
                for (int t = 0; t < w->len && t < 95; t++)
                    r->alts[r->alts_n][t] = cm_apool[w->off + t];
                r->alts_lens[r->alts_n] = w->len < 95 ? w->len : 95;
                r->alts_n++;
            }
            put_pool(r->obj_disp, &r->obj_disp_len, 24, objs[0]->dp, objs[0]->dpl);
            put_pool(r->said, &r->said_len, 24, objs[0]->fo, objs[0]->fl);
            return;
        }
        r->trace = CMD_TR_NOVERB;
        return;
    }

    /* 「家の扉」の家は修飾語(後ろに名詞が続くときだけ外す) */
    {
        int w = 0;
        for (int t = 0; t < no; t++)
            if (!(objs[t]->role == CMR_MOD && t + 1 < no))
                objs[w++] = objs[t];
        no = w;
    }

    Tok *prso = 0;
    for (int t = 0; t < no && !prso; t++) if (objs[t]->role == CMR_O) prso = objs[t];
    for (int t = 0; t < no && !prso; t++) if (objs[t]->role == CMR_NONE) prso = objs[t];
    for (int t = 0; t < no && !prso; t++) if (objs[t]->role == CMR_MOD) prso = objs[t];
    Tok *tool = 0;
    for (int t = 0; t < no && !tool; t++) if (objs[t]->role == CMR_WITH) tool = objs[t];
    Tok *dest = 0;
    for (int t = 0; t < no && !dest; t++) {
        int ro = objs[t]->role;
        if (ro == CMR_TO || ro == CMR_IN || ro == CMR_ON || ro == CMR_UNDER ||
            ro == CMR_BEHIND || ro == CMR_FROM)
            dest = objs[t];
    }
    if (!prso && dest && no == 1) prso = dest;

    /* 「〜と〜以外」は連鎖して除く側へ */
    for (int t = no - 1; t > 0; t--)
        if (objs[t]->role == CMR_EXCEPT && objs[t - 1]->role == CMR_AND)
            objs[t - 1]->role = CMR_EXCEPT;
    Tok *ands[OBJ_MAX];
    int na = 0;
    Tok *excepts[OBJ_MAX];
    int ne = 0;
    for (int t = 0; t < no; t++) {
        if (objs[t]->role == CMR_AND && objs[t] != prso && na < OBJ_MAX) ands[na++] = objs[t];
        if (objs[t]->role == CMR_EXCEPT && ne < OBJ_MAX) excepts[ne++] = objs[t];
    }
    Tok all_tok;
    if (!prso && ne) {
        /* 「◯◯以外をとる」= 残り全部 */
        const CmLex *alx = &cm_lex[CM_ALL_LEX];   /* ぜんぶ(ALL_WORDS[0]) */
        all_tok.kind = CMK_OBJ; all_tok.vidx = -1;
        all_tok.role = CMR_NONE;
        all_tok.jo = alx->jo; all_tok.jl = alx->jl;
        all_tok.fo = alx->fo; all_tok.fl = alx->fl;
        all_tok.dp = alx->dp; all_tok.dpl = alx->dpl;
        all_tok.wo = alx->wo; all_tok.wl = alx->wl;
        all_tok.vehicle = 0; all_tok.is_all = 1; all_tok.ooff = 0; all_tok.on = 0;
        prso = &all_tok;
    }

    /* 降りる: 乗り物でなければ climb down */
    /* 「〜から出る／降りる／去る」の「から」は起点 = 離れる物そのもの = 原作の目的語（command.js の motionVerb と同じ） */
    const int motion_verb = vidx == VK_ENTER || vidx == VK_EXIT || vidx == VK_DISEMBARK || vidx == VK_LEAVE;
    int fixed_down = 0;
    if (vidx == VK_DISEMBARK && prso && !prso->vehicle) {
        vidx = VK_CLIMB;
        vv = &cm_verbs[vidx];
        fixed_down = 1;
    }

    /* out の組み立て(単語列) */
    const char *ow[16];
    int owl[16], now_ = 0;
    static char wordbuf[16][OUT_W];
    #define PUSH_W(off, len) do { \
        int L = (len) < OUT_W - 1 ? (len) : OUT_W - 1; \
        for (int _t = 0; _t < L; _t++) wordbuf[now_][_t] = ap(off)[_t]; \
        ow[now_] = wordbuf[now_]; owl[now_] = L; now_++; } while (0)
    #define PUSH_S(lit) do { ow[now_] = (lit); owl[now_] = (int)sizeof(lit) - 1; now_++; } while (0)

    PUSH_W(vv->ko, vv->kl);
    if (fixed_down && has_tok(vv, CMT_DOWN)) PUSH_S("down");

    /* 動詞が取れない空間の役 → 断る */
    for (int t = 0; t < no; t++) {
        Tok *o = objs[t];
        if (!is_spatial(o->role) || has_tok(vv, role_tok(o->role)))
            continue;
        if (o->role == CMR_FROM && motion_verb && has_tok(vv, CMT_OBJ))
            continue;
        r->note_len = 0;
        put_frag(r->note, &r->note_len, 160, 0);              /* 「 */
        put_pool(r->note, &r->note_len, 160, o->dp, o->dpl);
        put_pool(r->note, &r->note_len, 160, cm_role_ja[o->role].off, cm_role_ja[o->role].len);
        put_frag(r->note, &r->note_len, 160, 1);              /* 」を「 */
        put_pool(r->note, &r->note_len, 160, verb->dp, verb->dpl);
        put_frag(r->note, &r->note_len, 160, 2);              /* 」では受けられない */
        if (vidx == VK_WALK || vidx == VK_ENTER || vidx == VK_EXIT)
            put_frag(r->note, &r->note_len, 160, 3);          /* 移動は方角で */
        r->trace = CMD_TR_NOSHAPE;
        return;
    }
    if (tool && !has_tok(vv, CMT_WITH)) {
        r->note_len = 0;
        put_frag(r->note, &r->note_len, 160, 0);              /* 「 */
        put_pool(r->note, &r->note_len, 160, verb->dp, verb->dpl);
        put_frag(r->note, &r->note_len, 160, 4);              /* 」に道具（ */
        put_pool(r->note, &r->note_len, 160, tool->dp, tool->dpl);
        put_frag(r->note, &r->note_len, 160, 5);              /* で）は付けられない */
        r->trace = CMD_TR_NOSHAPE;
        return;
    }

    int prso_at = -1, tool_at = -1, dest_at = -1;
    static const u16 NAKA[] = {0x4E2D};
    static const u16 NAKA2[] = {0x306A, 0x304B};
    static const u16 NOZO[] = {0x306E, 0x305E};
    if (prso && !(dest == prso && has_tok(vv, role_tok(dest->role)))) {
        if (!vv->bare_ok) {
            int wants_in = jhas_sub(verb->jo, verb->jl, NAKA, 1) ||
                           jhas_sub(verb->jo, verb->jl, NAKA2, 2) ||
                           jhas_sub(verb->jo, verb->jl, NOZO, 2);
            static const int W1[] = {CMT_IN, CMT_AT, 0};
            static const int W2[] = {CMT_AT, CMT_IN, CMT_ON, CMT_UNDER, CMT_TO, 0};
            static const char *const WN1[] = {"in", "at"};
            static const char *const WN2[] = {"at", "in", "on", "under", "to"};
            const int *wl_ = wants_in ? W1 : W2;
            const char *const *wn = wants_in ? WN1 : WN2;
            for (int t = 0; wl_[t]; t++)
                if (has_tok(vv, wl_[t])) {
                    ow[now_] = wn[t];
                    owl[now_] = 0;
                    while (wn[t][owl[now_]]) owl[now_]++;
                    now_++;
                    break;
                }
        }
        for (int t = 0; t < na; t++) {
            PUSH_W(ands[t]->wo, ands[t]->wl);
            PUSH_S("and");
        }
        prso_at = now_;
        PUSH_W(prso->wo, prso->wl);
    }
    if (tool) {
        PUSH_S("with");
        tool_at = now_;
        PUSH_W(tool->wo, tool->wl);
    }
    if (dest && dest != prso) {
        if (has_tok(vv, role_tok(dest->role))) {
            switch (dest->role) {
            case CMR_TO: PUSH_S("to"); break;
            case CMR_IN: PUSH_S("in"); break;
            case CMR_ON: PUSH_S("on"); break;
            case CMR_UNDER: PUSH_S("under"); break;
            case CMR_BEHIND: PUSH_S("behind"); break;
            default: PUSH_S("from"); break;
            }
        } else {
            /* ★「に」(CMR_TO) を持たない動詞では、同じ「に」が指しうる役から選ぶ。
               AT が先（`throw bag at troll`。in だと原作が「場所がない。」と断る） */
            if (has_tok(vv, CMT_AT)) PUSH_S("at");
            else if (has_tok(vv, CMT_IN)) PUSH_S("in");
            else if (has_tok(vv, CMT_ON)) PUSH_S("on");
            else PUSH_S("to");
        }
        dest_at = now_;
        PUSH_W(dest->wo, dest->wl);
    } else if (dest && dest == prso && has_tok(vv, role_tok(dest->role))) {
        now_ = 1;                        /* 動詞だけ残して作り直し */
        switch (dest->role) {
        case CMR_TO: PUSH_S("to"); break;
        case CMR_IN: PUSH_S("in"); break;
        case CMR_ON: PUSH_S("on"); break;
        case CMR_UNDER: PUSH_S("under"); break;
        case CMR_BEHIND: PUSH_S("behind"); break;
        default: PUSH_S("from"); break;
        }
        prso_at = now_;
        PUSH_W(dest->wo, dest->wl);
    }
    if (!prso && !tool && !dest && nbd)
        PUSH_W(bare_dirs[0]->wo, bare_dirs[0]->wl);
    /* ★物を方角へ動かす（「機械を南へ押す」= `push machine south`）。動詞が `OBJ OBJ` の形を持つときだけ（command.js・2026-11-15） */
    else if (prso && !tool && !dest && nbd && has_tok(vv, CMT_OBJ_OBJ))
        PUSH_W(bare_dirs[0]->wo, bare_dirs[0]->wl);
    if (ne) {
        PUSH_S("except");
        for (int t = 0; t < ne; t++) {
            if (t) PUSH_S("and");
            PUSH_W(excepts[t]->wo, excepts[t]->wl);
        }
    }

    /* 別案(others を同じ位置に差し替え) */
    Tok *alt_src = 0;
    int alt_at = -1;
    if (prso_at >= 0 && prso->on) { alt_src = prso; alt_at = prso_at; }
    else if (tool_at >= 0 && tool && tool->on) { alt_src = tool; alt_at = tool_at; }
    else if (dest_at >= 0 && dest && dest->on) { alt_src = dest; alt_at = dest_at; }
    if (alt_src) {
        /* ★同じ英語になる候補は 1 つにし、送る命令と同じものは外す（command.js・2026-11-15） */
        char cur[160];
        int cl = 0;
        for (int t = 0; t < now_; t++) {
            if (t && cl < 159) cur[cl++] = ' ';
            for (int q = 0; q < owl[t] && cl < 159; q++) cur[cl++] = ow[t][q];
        }
        for (int a = 0; a < alt_src->on && r->alts_n < 4; a++) {
            const CmStr *w = &cm_others[alt_src->ooff + a];
            int o = 0;
            for (int t = 0; t < now_; t++) {
                if (t) r->alts[r->alts_n][o++] = ' ';
                if (t == alt_at) {
                    for (int q = 0; q < w->len && o < 95; q++)
                        r->alts[r->alts_n][o++] = cm_apool[w->off + q];
                } else {
                    for (int q = 0; q < owl[t] && o < 95; q++)
                        r->alts[r->alts_n][o++] = ow[t][q];
                }
            }
            int dup = o == cl;
            for (int q = 0; dup && q < o; q++) dup = r->alts[r->alts_n][q] == cur[q];
            for (int b = 0; !dup && b < r->alts_n; b++) {
                dup = r->alts_lens[b] == o;
                for (int q = 0; dup && q < o; q++) dup = r->alts[b][q] == r->alts[r->alts_n][q];
            }
            if (dup) continue;
            r->alts_lens[r->alts_n] = o;
            r->alts_n++;
        }
        put_pool(r->obj_disp, &r->obj_disp_len, 24, alt_src->dp, alt_src->dpl);
    }

    int needs = !vv->bare_ok2 && !prso && !tool && !dest && !nbd;
    if (needs && r->unknown_n) {
        note_guide(r);
        r->trace = CMD_TR_UNKNOWN;
        return;
    }
    if (needs) {
        /* 聞き返し: 「何の◯を◯？」or「何を◯？」 */
        int cut = -1;
        for (int t = 1; t + 1 < verb->jl; t++)
            if (cm_jpool[verb->jo + t] == 0x3092) { cut = t; break; }
        r->ask_len = 0;
        if (cut > 0) {
            put_frag(r->ask, &r->ask_len, 64, 6);              /* 何の */
            put_pool(r->ask, &r->ask_len, 64, verb->jo, cut);
            put_frag(r->ask, &r->ask_len, 64, 8);              /* を */
            put_pool(r->ask, &r->ask_len, 64, verb->jo + cut + 1, verb->jl - cut - 1);
            put_frag(r->ask, &r->ask_len, 64, 9);              /* ？ */
        } else {
            put_frag(r->ask, &r->ask_len, 64, 7);              /* 何を */
            int dcut = -1;
            for (int t = 0; t < verb->dpl; t++)
                if (cm_jpool[verb->dp + t] == 0x3092) dcut = t;
            if (dcut >= 0)
                put_pool(r->ask, &r->ask_len, 64, verb->dp + dcut + 1, verb->dpl - dcut - 1);
            else
                put_pool(r->ask, &r->ask_len, 64, verb->dp, verb->dpl);
            put_frag(r->ask, &r->ask_len, 64, 9);              /* ？ */
        }
        r->needs_object = 1;
        r->verb_idx = vidx;
        /* JS は needsObject でも command を作って返すが、ホストは送らない。
         * 比較のため command も作る */
    }

    for (int t = 0; t < now_; t++) {
        if (t && r->command_len < 159) r->command[r->command_len++] = ' ';
        for (int q = 0; q < owl[t] && r->command_len < 159; q++)
            r->command[r->command_len++] = ow[t][q];
    }
    r->command[r->command_len] = 0;
    /* ★「およぐ」だけは目的語を添えて送る（JS の command.js と同じ手当て）。
       原作の V-SWIM は目的語なしのとき空の物に D ,PRSO を呼び、**文字化けを印字する**。
       水の無い場所では外れるので、素の swim を別案に添える。 */
    if (vidx == VK_SWIM && !prso && !tool && !dest && !nbd) {
        for (int t = 0; t < r->command_len && t < 95; t++)
            r->alts[r->alts_n][t] = r->command[t];
        r->alts_lens[r->alts_n] = r->command_len < 95 ? r->command_len : 95;
        r->alts_n++;
        static const char tail[] = " in water";
        for (int t = 0; tail[t] && r->command_len < 159; t++)
            r->command[r->command_len++] = tail[t];
        r->command[r->command_len] = 0;
    }
    r->has_command = 1;
    r->trace = CMD_TR_OK;

    /* 轟音の部屋: 打った呼び名 */
    if (prso && prso->jl)
        put_pool(r->echo_word, &r->echo_word_len, 24, prso->jo, prso->jl);
    else
        put_pool(r->echo_word, &r->echo_word_len, 24, verb->jo, verb->jl);
    /* ★{SAID}: 打った物の表示形。物を打っていないなら空のままにして、訳語辞書へ落とす */
    if (prso && prso->fl)
        put_pool(r->said, &r->said_len, 24, prso->fo, prso->fl);
    r->verb_idx = vidx;
}

/* 入口。★語の途中を食った切れ端を抱えたまま命令が決まったら、送らずに食われた語を「知らない言葉」と言う（command.js の toCommand と同じ形） */
static void run(const u16 *in, int inlen, int pending_verb, CmdRes *r, int plain)
{
    u16 saved[32];
    int saved_len = mid_len;
    const u16 *saved_j = num_j;
    const char *saved_a = num_a;
    for (int t = 0; t < saved_len; t++) saved[t] = mid_buf[t];
    mid_len = 0;
    run_core(in, inlen, pending_verb, r, plain);
    if (mid_len && r->has_command && r->unknown_n) {
        int el = r->echo_len;
        u16 echo[96];
        for (int t = 0; t < el; t++) echo[t] = r->echo[t];
        for (int t = 0; t < (int)sizeof(*r) / 4; t++) ((int *)r)[t] = 0;
        for (int t = 0; t < el; t++) r->echo[t] = echo[t];
        r->echo_len = el;
        r->verb_idx = -1;
        unknown_push(r, mid_buf, mid_len);
        note_guide(r);
        r->trace = CMD_TR_UNKNOWN;
    }
    num_j = saved_j;
    num_a = saved_a;
    mid_len = saved_len;
    for (int t = 0; t < saved_len; t++) mid_buf[t] = saved[t];
}

void cmd_run(const u16 *in, int inlen, int pending_verb, CmdRes *r)
{
    run(in, inlen, pending_verb, r, 0);
}
