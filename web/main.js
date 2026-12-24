'use strict'
/**
 * ブラウザ側のホスト。自前 Glk シムに DOM を繋ぐだけ。
 * 翻訳は src/translate.js（node の検証と同じコード）を共有している。
 */
;(async () => {
  const $ = (id) => document.getElementById(id)
  // ★触る画面で盤を閉じているときは**入力欄に焦点を当てない** ——
  //   毎手 focus していたので、OS のキーボードが勝手に出てきた（実機の指摘）
  const touchDevice = () => typeof navigator !== 'undefined' && (navigator.maxTouchPoints || 0) > 0
  const refocus = () => {
    // ★手引き・案内を開いているあいだは焦点を奪わない
    //   （チェックを押した先から取り返してしまう／触る画面では OS のキーボードが出る）
    const p = $('panel')
    if (p && !p.hidden) return
    const i = $('intro')
    if (i && !i.hidden) return
    const h = $('pad-help')
    if (h && !h.hidden) return
    if (touchDevice() && !document.body.classList.contains('flick-open')) return
    $('input').focus()
  }
  // ★localStorage は**触るだけで投げる**ことがある（保存を切ったブラウザ・容量超過）。覚えられなくても遊べるように、
  //   読み書きは必ずここを通す（以前はメニューだけ包んでいて、ゲームの側は素で触っていた・2026-11-13）
  const store = {
    get(k) { try { return localStorage.getItem(k) } catch (e) { return null } },
    set(k, v) { try { localStorage.setItem(k, v); return true } catch (e) { return false } },
    del(k) { try { localStorage.removeItem(k) } catch (e) { /* 消せなくても遊べる */ } },
  }
  const screen = $('screen')
  const { Translator } = window.ZenmaiTranslate
  const { createGlk } = window.GlkShim
  const { createCommander } = window.ZenmaiCommand
  const { createRubifier } = window.ZenmaiRuby

  // ★アセットは差し替わる。ブラウザのキャッシュが残ると、訳文と語彙の版がずれて
  //   「画面には新しい名前が出るのに、その名前で打てない」という混乱が起きる（実プレイで発生）
  const load = async (p) => (await fetch(p, { cache: 'no-store' })).json()
  // ★作品は `?work=zork2` か、入口で選んだもの（覚えている）。既定 zork1。訳・語彙・story をその作品のものに
  //   差し替えるだけで、層（translate.js / command.js / ruby.js）は同じ。
  //   ★公開する作品は `works.json`（build.mjs が ZENMAI_WORKS に絞って書く）が決める。読めなければ Zork I だけ
  const DEFAULT_WORKS = [{ id: 'zork1', title: 'Zork I', examples: ['ゆうびんばこをあける', '郵便箱を開ける', 'open mailbox'] }]
  const worksList = await (async () => {
    try {
      const j = await load('works.json')
      return Array.isArray(j.works) && j.works.length ? j.works : DEFAULT_WORKS
    } catch (e) { return DEFAULT_WORKS }
  })()
  // ★トップページ（`?work=` が無い・知らない作品）は**作品を選ぶメニューだけ**。ゲームも訳も読まない。
  //   「はじめる」で作品ごとの URL（`?work=zork2`）へ移り、そこは案内なしですぐ始まる
  const qs = new URLSearchParams(typeof location !== 'undefined' ? location.search : '')
  const WORK_CFG = worksList.find((w) => w.id === qs.get('work')) || null
  const label = (w) => (w.beta ? `${w.title}（β）` : w.title)
  if (!WORK_CFG) { renderMenu(); return }
  const WORK = WORK_CFG.id
  const asset = await load(`../assets/${WORK}-ja.json`)
  const tr = new Translator(asset)
  const rb = createRubifier(asset.ruby)

  // ★ふりがなの入切。切っても組み直さないよう、CSS で隠すだけにする
  if (store.get('zenmai-ruby') === 'off') document.body.classList.add('no-ruby')
  // ★デバッグ表示（渡した英語コマンドの行）。物語ではなく機械の側。
  //   ★既定は**切**。遊ぶ人には要らないものなので、出すのは点検するときだけ
  if (store.get('zenmai-debug') !== 'on') document.body.classList.add('no-debug')
  const cmdAsset = await load(`../assets/${WORK}-cmd.json`)
  // ★日本語共通の語の表（方角・助詞・「もういちど」…）。作品の語彙とは別のファイル（手書き・`assets/japanese.json`）
  const jaCommon = await load('../assets/japanese.json')
  const cm = createCommander(cmdAsset, jaCommon)

  // ================= 本文の言語 =================
  // ★英語版は「訳を足したもの」ではなく**訳すのをやめたもの** —— 原作がそのまま出る。
  //   だから *guess the verb* の問題もそのまま戻ってくる（そこも含めて原作の姿）。
  //   既定はブラウザの言語。入口の案内と設定から変えられる
  const browserJa = String((typeof navigator !== 'undefined' && navigator.language) || 'ja')
    .toLowerCase().startsWith('ja')
  let bodyLang = store.get('zenmai-body-lang')
  if (bodyLang !== 'english' && bodyLang !== 'japanese') bodyLang = browserJa ? 'japanese' : 'english'
  // ★コントローラの言語は**本文と同じで始まり**、盤の札で切り替える。
  //   設定に置くのはやめた（盤で選べるものを 2 か所に置くと、どちらが正か分からなくなる）。
  //   覚えさせないので、開き直せばまた本文に揃う
  let padLang = bodyLang
  // ★英語には漢字が無いので、ふりがなは掛けない
  const ruby = (s) => (bodyLang === 'english' ? rb.esc(s) : rb.rubify(s))
  const applyBodyLang = () => {
    tr.setPassthrough(bodyLang === 'english')
    document.body.classList.toggle('body-en', bodyLang === 'english')
    // ★本文を選んだら、コントローラもそれで始める
    setPadLangEffective(bodyLang)
  }
  const setBodyLang = (lang) => {
    bodyLang = lang === 'english' ? 'english' : 'japanese'
    store.set('zenmai-body-lang', bodyLang)
    applyBodyLang()
  }

  // ================= 設定と手引き（ヘッダの歯車）=================
  const panel = $('panel')
  const bindChk = (id, cls, key) => {
    const el = $(id)
    if (!el) return
    el.checked = !document.body.classList.contains(cls)
    el.addEventListener('change', () => {
      document.body.classList.toggle(cls, !el.checked)
      store.set(key, el.checked ? 'on' : 'off')
    })
  }
  bindChk('ruby-chk', 'no-ruby', 'zenmai-ruby')
  bindChk('debug-chk', 'no-debug', 'zenmai-debug')

  // ★言い方は**アセットと command.js から引く** —— 画面に書き写すと、語彙を足し引きした
  //   ときに手引きだけ古くなり、★「打てない言葉を案内する」状態になる（実際に一度やった）
  const SYS = [
    ['得点を見る', 'SCORE'], ['保存する', 'SAVE'], ['続きから', 'RESTORE'],
    ['最初からやり直す', 'RESTART'], ['終わる', 'QUIT'], ['バージョン表示', 'VERSION'],
    ['体の具合を見る', 'DIAGNOSE'], ['描写を詳しく', 'VERBOSE'], ['描写を簡潔に', 'BRIEF'],
    ['描写をごく簡潔に', 'SUPER'], ['直前をもう一度', '@again'],
    ['レシートに印字', 'SCRIPT'], ['印字をやめる', 'UNSCRIPT'],
    // ★「はい / いいえ」は入れない —— 問いを出すときに画面が
    //   「（はい / いいえ）」と明記するので、手引きに書くと**同じことを 2 度言う**
  ]
  // ★出すのは**かなの形**。打鍵はかなだけなので、漢字の形を並べても打てない
  //   （カタカナしか無い語は kana() がひらがなに落とすので、そのまま出してよい）
  const pickKana = (list, n) => {
    const hira = list.filter((w) => /^[ぁ-んー]+$/.test(w))
    const kata = list.filter((w) => /^[ァ-ヶー]+$/.test(w))
    return (hira.length ? hira : kata).slice(0, n)
  }
  function renderSys() {
    const t = $('sys-list')
    if (!t || t._filled) return
    const PARSER_WORDS = jaCommon.parserWords   // ★手引きは入力と**同じ表**を見る（書き写すと手引きだけ古くなる）
    for (const [label, key] of SYS) {
      const words = key === '@again' ? pickKana(Object.keys(PARSER_WORDS), 2)
        : pickKana(((cmdAsset.verbs || {})[key] || {}).ja || [], 2)
      if (!words.length) continue
      const tr2 = document.createElement('tr')
      const k = document.createElement('td'); k.className = 'k'; k.textContent = label
      const v = document.createElement('td'); v.className = 'v'; v.textContent = words.join(' / ')
      tr2.appendChild(k); tr2.appendChild(v); t.appendChild(tr2)
    }
    t._filled = true
  }
  // ★ライセンスの全文は**実ファイルを読む** —— 画面に書き写すと、LICENSE を直したときに
  //   ここだけ古くなる（言い方の表と同じ理由）。
  //   ★MIT が求めているのは「複製物に著作権表示と許諾文を含めること」であって画面表示ではない。
  //   本体は配布物にファイルが在ること（build.mjs）で、ここは**そこへ辿り着く道**を作っている
  const LICENSES = [
    ['この Zenmai（自作部分）', '../LICENSE'],
    ['Z-machine 実装 — ifvms.js (ZVM)', '../vendor/LICENSE.ifvms'],
    ['レシートの QR — qrcode-generator', '../vendor/LICENSE.qrcode-generator'],
    [`作品のソース — historicalsource（2025 年公開・${WORK_CFG.title}）`, `../vendor/${WORK}/LICENSE`],
  ]
  async function renderLicense() {
    const box = $('license')
    if (!box || box._filled) return
    box._filled = true
    for (const [label, url] of LICENSES) {
      const d = document.createElement('details')
      const s = document.createElement('summary'); s.textContent = label
      const pre = document.createElement('pre'); pre.textContent = '…'
      d.appendChild(s); d.appendChild(pre); box.appendChild(d)
      // ★Cloudflare Pages は**無いパスにも index.html を 200 で返す**ので `ok` では足りない。
      //   中身を見て弾く（怠ると HTML が全文の顔で並ぶ）
      let text = null
      try {
        const res = await fetch(url, { cache: 'no-store' })
        const body = res.ok ? await res.text() : ''
        if (body && !/^\s*<!doctype/i.test(body)) text = body
      } catch (e) { /* 下で断る */ }
      pre.textContent = text || `（${url} を読めなかった。リポジトリの同名ファイルが正）`
    }
  }
  const showPanel = (on) => {
    if (!panel) return
    if (on) { renderSys(); renderLicense() }
    panel.hidden = !on
    if (!on) refocus()
  }
  if ($('menu-btn')) $('menu-btn').addEventListener('click', () => showPanel(panel.hidden))
  if ($('panel-close')) $('panel-close').addEventListener('click', () => showPanel(false))
  if (panel) panel.addEventListener('click', (e) => { if (e.target === panel) showPanel(false) })
  if (document.addEventListener) {
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && panel && !panel.hidden) showPanel(false)
    })
  }

  // story file を読む。★**中身を確かめてから使う** ——
  //   Cloudflare Pages は**存在しないパスにも index.html を 200 で返す**ので、
  //   `r.ok` は「そのファイルがあった」ことを意味しない（公開して初めて出た。
  //   `[エラー] This is not a Z-Code file` の正体が HTML を食わせていたこと）。
  //   Z-code は先頭バイトが版（1〜8）なので、そこで見分ける
  const looksLikeStory = (b) => b && b.length > 1024 && b[0] >= 1 && b[0] <= 8
  let story = null
  for (const url of [`vendor/${WORK}/${WORK}.z3`, `../vendor/${WORK}/${WORK}.z3`, `${WORK}.z3`]) {
    try {
      const r = await fetch(url, { cache: 'no-store' })
      if (!r.ok) continue
      const b = new Uint8Array(await r.arrayBuffer())
      if (looksLikeStory(b)) { story = b; break }
    } catch (e) { /* 次を試す */ }
  }
  if (!story) {
    show(`story file が読めなかった（\`vendor/${WORK}/${WORK}.z3\`）。`, 'raw')
    return
  }

  // 行頭・行末に単独で立つ `>` を落とす（ゲームのプロンプト）
  const strip = (t) => t.replace(/^[ \t]*>+[ \t]*$/gm, '').replace(/(^|\n)[ \t]*>+[ \t]*$/g, '$1')

  let para = null
  let pendingVerb = null  // 原作が聞き返している最中の動詞
  let place = ''          // ★いまの場所名。本文の中の「場所名だけの行」を見分けるのに使う
  const fresh = []        // 直前の入力要求から後に足した段落
  function show(text, cls) {
    // 空行で段落を切る。段落の中の改行は活かす（pre-wrap）
    for (const chunk of text.split(/\n{2,}/)) {
      const t = chunk.replace(/^\n+|\n+$/g, '')
      if (!t) { para = null; continue }
      if (!para || cls) {
        para = document.createElement('p')
        if (cls) para.className = cls
        para._raw = ''
        screen.appendChild(para)
        fresh.push(para)
      }
      const p = para
      // 追記のときは行の境目を落とさない。★末尾の改行は残さない（余った空行になる）
      if (p._raw && !p._raw.endsWith('\n')) p._raw += '\n'
      p._raw += t
      // ★英語のまま出す行（未訳・種明かし）にふりがなは要らない
      // ★形を保って出す行（等幅の図・Zork III の王家の難題）は、**その行だけ等幅で描く**（2026-11-15）。
      //   本文は明朝体（幅が字ごとに違う）なので、そのままでは図の列がずれる。日本語の字は等幅の書体でも
      //   半角 2 つ分とは限らないので、1 字を幅 2ch の箱に入れる。★図の行が無い段落は今までどおり（描き方を変えない）
      const lines = p._raw.split('\n')
      if (!cls && tr.fixed && lines.some((l) => tr.fixed.has(l.replace(/\s+$/, '')))) {
        p.innerHTML = lines.map((l) => (tr.fixed.has(l.replace(/\s+$/, ''))
          ? `<span class="fixed">${rb.esc(l).replace(/[^\x00-\x7f]/g, (c) => `<span class="w2">${c}</span>`)}</span>`
          : ruby(l))).join('\n')
      } else p.innerHTML = cls === 'raw' || cls === 'sent' ? rb.esc(p._raw) : ruby(p._raw)
      if (cls) para = null
    }
    screen.scrollTop = screen.scrollHeight
  }

  // ★同じ日本語が別の英単語の物を指すことがある（箱 = mailbox / case / chest / trunk）。
  //   原作は 1 語しか受けないので、**順に試す**。
  //   `You can't see any X here!` は**手数を消費しない**ので、試しても盤面は動かない。
  let trial = null        // { alts: [...], buf: '' }
  let rawSince = ''       // 送ってからの英語（判定はここでする。訳文で判定しない）
  const NOT_HERE = /can't see any .* here!/i

  const sink = (t) => { if (trial) trial.buf += t; else show(t) }

  const Glk = createGlk({
    cols: 64,
    rows: 24,
    // ★枠は作品ごと（Zork I は従来の名前のまま = 公開済みの利用者のセーブを失わない）
    slot: WORK === 'zork1' ? undefined : `zenmai-save-${WORK}`,
    // ★セーブの置き場。localStorage に base64 で 1 枠だけ持つ
    //   （枠を選ばせる画面を出すとコントローラだけでは操作できない）
    files: {
      read(name) {
        const b64 = store.get(name)
        if (!b64) return null
        try {
          const bin = atob(b64)
          const out = new Uint8Array(bin.length)
          for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
          return out
        } catch (e) { return null }   // 壊れた枠は「無い」と同じ（原作が「失敗した」と答える）
      },
      write(name, bytes) {
        let bin = ''
        for (const b of bytes) bin += String.fromCharCode(b)
        // ★書けなかったら**言う**。Glk の口には失敗を返す道が無く、原作は「よし。」と答えてしまう ——
        //   黙っていると、保存したつもりで閉じて失う（2026-11-13）
        if (!store.set(name, btoa(bin))) {
          show('（★保存できなかった —— ブラウザが保存先を使わせてくれない。このあとの「よし。」は当てにならない）', 'raw')
        }
      },
    },
    write(text) {
      rawSince += text
      const out = tr.feed(text)
      if (out) sink(strip(out))
    },
    // ★原作が終わった（「やめる」→「はい」）。黙って止まらず、終わったと言う。続きの記録も消す（次は最初から）
    exit() {
      store.del(AUTO)
      ended = true
      // ★印字の途中で終えたら締める（原作は記録の旗を下ろさずに終わる）
      if (printing) { flushTurn(true) }
    },
    status(line) {
      // v3 のステータス行は「部屋名 ……… 得点/手数」。部屋名だけ引く
      const m = line.match(/^(.*?)\s{2,}(.*)$/)
      place = m ? tr.word(m[1]) : tr.word(line)
      $('place').innerHTML = ruby(place)
      // ★右側の `Score: 0  Turns: 2` は**原作ではなくインタプリタが書いている**
      //   （v3 の状態行は仕様上インタプリタが描く。Infocom の実機は `Moves` だった）。
      //   つまりここは訳してよい —— というより、ここだけ英語なのは筋が通らない
      $('score').textContent = jaStatus(m ? m[2] : '')
    },
    update() {
      restoring = false      // ★ここまで来たら復帰は済んだ（失敗なら ZVM はその前に記録を消している）
      // ★ゲーム自身が入力待ちの前に `>` を印字する。こちらは入力欄に自前の
      //   プロンプトを持っているので、二重に出さないよう落とす
      const rest = strip(tr.flush())
      if (rest.trim()) sink(rest)
      if (trial) {
        if (NOT_HERE.test(rawSince) && trial.alts.length) {
          const next = trial.alts.shift()
          // ★全部外れたときは**最初の返事**を見せる（打っていない名前を出さないため）
          if (trial.first === null) trial.first = trial.buf
          trial.buf = ''
          sent(next, '　……別の物として試す')
          return setTimeout(() => submit(next), 0)
        }
        // ★どれも無かった。**打った言葉**で断る（第一候補の名前を出さない）
        const t = NOT_HERE.test(rawSince) && trial.first !== null
          ? `${trial.disp}など、ここには見当たらない。\n` : trial.buf
        trial = null
        if (t.trim()) show(t)
      }
      // ★場所名の行を段落の頭として切り出す。**状態行は入力要求のときに来る**ので、
      //   書いた時点ではまだ場所が分からない。ここまで待ってから切る
      for (const p of fresh.splice(0)) {
        if (p.className || !place || !p._raw) continue
        if (p._raw !== place && !p._raw.startsWith(place + '\n')) continue
        // ★版権表示と本文の境目に線を引く（最初の場所名の前だけ）
        if (!screen.querySelector('hr')) screen.insertBefore(document.createElement('hr'), p)
        const head = document.createElement('p')
        head.className = 'room'; head._raw = place; head.innerHTML = ruby(place)
        screen.insertBefore(head, p)
        p._raw = p._raw.slice(place.length).replace(/^\n+/, '')
        if (p._raw) p.innerHTML = ruby(p._raw)
        else p.remove()
      }
      // ★成績は手引きの中に置く（遊んでいる画面には出さない）
      $('stat').textContent = `引けた ${tr.stats.hit} 行 / 未訳 ${tr.stats.miss} 行`
        + ` / 訳さない ${tr.stats.notrans} 行`
      const note = $('stat-note')
      if (note) {
        note.textContent = tr.stats.miss
          ? '未訳の行は英語のまま、左に罫を付けて出る。ここに出たものは埋められる。'
          : 'ここまでに出た行は、版権表示をのぞいてすべて日本語になっている。'
      }
      if (ended) {
        show('（ゲームを終えた。Enter で最初から遊ぶ）', 'raw')
        $('input').disabled = false
        $('input').placeholder = 'Enter で最初から'
        return refocus()
      }
      // ★入力を待つたびに**続きを覚える**（前回の続きから・2026-11-27）。聞き返しの候補を試している最中は覚えない
      if (Glk.waitingFor() === 'line' && !trial) autosave()
      // ★1 手ぶんをレシートへ（印字する = 原作の SCRIPT のあいだだけ）
      if (Glk.waitingFor() && !trial) flushTurn()
      // ★文字を待っているときも欄は使える（Enter で進む = send が submitChar に回す）。v3 の原作は文字を待たないが、表示と揃える
      $('input').disabled = !Glk.waitingFor()
      $('input').placeholder = Glk.waitingFor() === 'char' ? '何かキーを（Enter で進む）' : hint()
      refocus()
    },
  })

  $('input').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return
    // ★変換中の Enter は**漢字の確定**であって送信ではない（2026-12-24）。Chrome / Firefox は isComposing が立ち、
    //   Safari は確定の後に keyCode 229 の Enter が来る（isComposing は立たない）—— どちらも読み捨てる。
    //   以前は確定の Enter で欄の中身が送られていた（漢字まじりで打つ人だけが踏む）
    if (e.isComposing || e.keyCode === 229) return
    send($('input').value)
  })

  // ★1 行を送る道は 1 本にする（キーボードもゲームパッドもここを通る）
  function send(text) {
    if (ended) { location.reload(); return }
    if (Glk.waitingFor() === 'char') { $('input').value = ''; Glk.submitChar(32); return }
    // ★原作が行を待っていない（立ち上がる途中・ファイルを開く問い合わせの最中）なら**受け付けない**。打った言葉は欄に残す
    //   （以前は送ったつもりで黙って消えていた。CI の遅い機械で、続きから立ち上がる前の「やめる」が落ちて見つかった・2026-11-27）
    if (Glk.waitingFor() !== 'line') return
    // ★空は送らない。R🕹↓ を握っていると送信が連発し、空コマンドが並んでいた
    if (!String(text).trim()) { $('input').value = ''; return }
    $('input').value = ''
    // ★日本語で打たれたら英語コマンドへ翻訳する。英語ならそのまま通す
    // ★原作が「何を◯◯？」と聞き返している最中は、動詞がこちらの手元にある
    const r = cm.toCommand(text, { verb: pendingVerb })
    show(text || ' ', 'cmd')
    if (!r.command) {
      // ★1 字の断片は名指ししない（走査で余った「ゅう」のような雑音）。ただし
      //   **原簿が宣言した語（コマンド不適語）は 1 字でも名指しする** ——
      //   `滝` を落として「（読み取れなかった）」になっていた（実機の指摘）。
      const decl = r.trace === 'コマンド不適語'
      const w = r.unknown.filter((x) => decl || x.length > 1).map((x) => '「' + x + '」').join('・')
      show(r.note ? `（${r.note}）`
        : r.trace === '否定は扱えない' ? '（打ち消しの言い方はまだ扱えない）'
        : w ? `（${w} は知らない言葉。別の言い方を試してほしい）`
        : '（読み取れなかった）', 'raw')
      return
    }
    // ★目的語が要る動詞なのに無いときは、原作に聞き返させずこちらで訊く
    if (r.needsObject) {
      pendingVerb = r.verbKey
      show(r.ask, 'raw')
      return
    }
    // ★轟音の部屋は**打った語を返す**部屋。原作へ渡すのは英語だが、返すべきは
    //   こちらのプレイヤーが打った呼び名なので、訳す側に教えておく
    tr.setEcho(r.echoWord || text)
    tr.setSaid(r.said || '')
    if (r.trace !== '英語のまま') sent(r.command, r.unknown.length ? '　※残: ' + r.unknown.join(' ') : '')
    trial = r.alts && r.alts.length ? { alts: r.alts.slice(), buf: '', first: null, disp: r.objDisp } : null
    // 送ったのが**動詞だけ**なら、次の入力は聞き返しへの答えとみなす
    pendingVerb = null
    submit(r.command)
  }

  // ★前回の続き（2026-11-27・プレイ日記で、保存し忘れて 2 度進みを失っていた）。枠は作品ごと、手動の「保存する」とは別
  const AUTO = `zenmai-auto-${WORK}`
  let theVm = null
  let ended = false
  function autosave() {
    if (!theVm || ended) return
    try { theVm.do_autosave() } catch (e) { /* 覚えられなくても遊べる */ }
  }
  // 画面の段落は**終わりの 60 個**だけ覚える（描いたままの HTML。ふりがなの入切は CSS なので、そのまま戻せる）
  function snapScreen() {
    return Array.from(screen.children).slice(-60).map((el) => ({ t: el.tagName, c: el.className, h: el.innerHTML }))
  }
  let restoring = false   // 本文を描き戻し、VM の復帰がまだ済んでいない（最初の update で済む）
  function unrestoreScreen() {
    screen.textContent = ''
    para = null
    fresh.length = 0
  }
  function restoreScreen(list) {
    for (const d of list) {
      const el = document.createElement(d.t === 'HR' ? 'hr' : 'p')
      if (d.c) el.className = d.c
      el.innerHTML = d.h
      screen.appendChild(el)
    }
    show('（前回の続きから。最初からにするときは「やりなおす」と打つ）', 'raw')
  }

  // ★本文を写すとき、ふりがなを外す（プレイ日記に「潜もぐんでいた」と読みが混ざって写っていた・2026-11-27）
  screen.addEventListener('copy', (e) => {
    const sel = typeof getSelection === 'function' ? getSelection() : null
    if (!sel || !sel.rangeCount || !e.clipboardData) return
    const box = document.createElement('div')
    for (let i = 0; i < sel.rangeCount; i++) box.appendChild(sel.getRangeAt(i).cloneContents())
    for (const r of box.querySelectorAll('rt, rp')) r.remove()
    // 段落の境目は改行にする（innerText は DOM に載っていない要素では使えないので、段落ごとに拾う）
    const paras = box.querySelectorAll('p')
    const text = paras.length ? Array.from(paras).map((p) => p.textContent).join('\n\n') : box.textContent
    e.clipboardData.setData('text/plain', text)
    e.preventDefault()
  })

  // ================= レシートに印字（2026-11-27）=================
  // ★記録の始まりと終わりは**原作の見出しの旗**（0x11 の bit 0 = transcript）で見る。SCRIPT が立て、UNSCRIPT が下ろす。
  //   原作の記録の流れ（英語）は glk-shim.js が捨てる —— 載せるのは**画面に出した日本語**（打った言葉と返事）
  // ★頭書きは Zenmai を前に出す（ZORK の名前は前に出さない・CLAUDE.md）。作品の版権表示は、原作が SCRIPT の返事として
  //   出す版の表示（`ZORK I: …` / `Copyright (c) …` / `Release …`）がそのまま最初の 1 手に載る
  const receiptStatus = (msg, cls) => {
    const el = $('receipt-status')
    if (el) { el.textContent = msg; el.className = `note ${cls || ''}` }
  }
  const receipt = window.ZenmaiReceipt.createReceipt({
    qrcode: window.qrcode || (typeof qrcode !== 'undefined' ? qrcode : null),   // eslint-disable-line no-undef
    onStatus: receiptStatus,
  })
  window.zenmaiReceipt = receipt     // ★検査（run-web-dom.js）が印字に積んだものを見る口
  {
    const u = $('receipt-usb')
    const b = $('receipt-ble')
    if (u) { u.hidden = !receipt.usb; u.addEventListener('click', () => receipt.connect('usb')) }
    if (b) { b.hidden = !receipt.ble; b.addEventListener('click', () => receipt.connect('ble')) }
    if (!receipt.usb && !receipt.ble) {
      receiptStatus('このブラウザからは印字できない（Android・ChromeOS・PC の Chrome / Edge で使える。iPhone / iPad の Safari は非対応）。', 'err')
    }
  }
  let printing = false      // いま印字している（頭書きを出した）
  let warnedNoPrinter = false
  let turnFrom = 0          // 前の 1 手の終わり（screen の子の番号）
  const scripting = () => {
    try { return !!(theVm && theVm.m && (theVm.m.getUint8(0x11) & 1)) } catch (e) { return false }
  }
  const stamp = () => {
    const d = new Date()
    const z = (n) => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}:${z(d.getMinutes())}`
  }
  function flushTurn(final) {
    const kids = Array.from(screen.children)
    const items = kids.slice(turnFrom).map((el) => ({
      cls: el.tagName === 'HR' ? 'hr' : el.className,
      text: el._raw != null ? el._raw : el.textContent,
    }))
    turnFrom = kids.length
    const on = scripting() && !final
    if (on && !printing) {
      if (!receipt.connected()) {
        // ★つないでいないなら 1 度だけ言う（旗は立ったまま。つないだ次の手から頭書きを出して印字を始める）
        if (!warnedNoPrinter) {
          warnedNoPrinter = true
          show('（レシートプリンタにつないでいない。歯車の「設定と手引き」からつなぐと、次の手から印字する）', 'raw')
          turnFrom = screen.children.length
        }
        return
      }
      printing = true
      receipt.print({ header: {
        title: 'Zenmai',
        lines: ['Z-machine の物語を', '日本語で読み、日本語で打つ', `${stamp()}　${WORK_CFG.title}（同梱の見本）`],
        qrs: [{ url: 'https://zenmai.pages.dev/', label: 'zenmai.pages.dev' }, { url: 'https://msonrm.works/', label: 'msonrm.works' }],
      } })
    }
    if (!printing) return
    const t = window.ZenmaiReceipt.turnText(items)
    if (t) receipt.print({ text: t })
    if (!on) {
      printing = false
      warnedNoPrinter = false
      receipt.print({ text: `――――――――\n${stamp()}\nZenmai  https://zenmai.pages.dev/` })
      receipt.print({ feed: 4 })
    }
  }

  function sent(cmd, note) {
    const p = document.createElement('p')
    p.className = 'sent'; p.textContent = cmd + (note || '')
    screen.appendChild(p)
  }
  function submit(cmd) { rawSince = ''; Glk.submitLine(cmd) }

  function jaStatus(rhs) {
    const s = rhs.match(/Score:\s*(-?\d+)\s+Turns:\s*(\d+)/)
    if (s) return `得点 ${s[1]}　手数 ${s[2]}`
    const t = rhs.match(/Time:\s*(\d+):(\d+)\s*([AP]M)/)
    if (t) return `${t[3] === 'PM' ? '午後' : '午前'} ${t[1]}時${t[2]}分`
    return rhs
  }

  // ================= フリック（スマホ）=================
  // ★op の語彙はゲームパッドと同じ（kana / key）なので、配線は padInsert / padKey を使い回す。
  //   盤の中身は flickmap（JSON）で決まる —— 要らないキーは**データから消してある**
  //   （変換・戻す・英数・かな・句読点・括弧・疑問符）
  if (window.FlickEngine) {
    let kbd = null
    const flickOpen = () => document.body.classList.contains('flick-open')
    const showFlick = async (on) => {
      document.body.classList.toggle('flick-open', on)
      store.set('zenmai-flick', on ? 'on' : 'off')
      // ★盤を出しているあいだは OS のキーボードを出さない（二重に出ると本文が潰れる）
      $('input').setAttribute('inputmode', on ? 'none' : 'text')
      if (!on) { if (kbd) { kbd.destroy(); kbd = null } return }
      if (kbd) return
      const map = window.FlickEngine.decodeFlickmap(await load('../assets/flick-ja.json'))
      kbd = window.FlickEngine.mount($('flick'), map, {
        getComposingTail: () => {
          const el = $('input')
          const at = el.selectionStart == null ? el.value.length : el.selectionStart
          return el.value.slice(0, at)
        },
        onOp(op) {
          if (op.type === 'kana') { padInsert(op.text, op.replace || 0); return }
          if (op.type === 'text') { padInsert(op.text, 0); return }
          if (op.type === 'key' && op.tap) padKey(op.tap.key)
        },
      })
      // ★字数の多いキー（「゛゜小」）に印を付ける。CSS には「字数で級数を変える」術が
      //   無いので、ここで見て回る。エンジンには手を入れない（図と挙動がずれるほうが害が大きい）
      const root = $('flick')
      if (root.querySelectorAll) {
        for (const el of root.querySelectorAll('.fe-key')) {
          if ((el.textContent || '').length > 1) el.classList.add('fe-multi')
        }
      }
    }
    $('flick-btn').addEventListener('click', () => { showFlick(!flickOpen()).then(refocus) })
    // ★触る画面なら最初から開いておく（スマホで来た人に「打てない」と思わせない）
    const touch = (navigator.maxTouchPoints || 0) > 0
    if (store.get('zenmai-flick') === 'on' || (touch && store.get('zenmai-flick') !== 'off')) {
      showFlick(true)
    }
  }

  // ================= ゲームパッド =================
  // ★iPad の Safari では、肩ボタンが**フォーカス移動**として解釈され、コマンド欄の焦点が
  //   付いたり外れたりする（キャレットと下線が点滅する）。Tab の抑止と `tabindex` 外しを
  //   試したが**どちらも効かなかった**ので撤去した —— 原因は Safari のブラウザ UI 側にあり、
  //   ページからは触れない。★**ホーム画面に追加して起動すれば起きない**（実機で確認）。
  //   直せないものに手当てを残すと、対価（キーボード操作の妨げ）だけが残る
  // ★labo の GamepadEngine（v1.7.0）をそのまま使い、**ホスト側で op を絞る**。
  //   ここは変換をしない（ひらがなをそのまま送る）ので、要らない操作を落とすだけで足りる。
  // ★入力欄の隣の札に出す「いま選んでいる行」は**エンジンの表から引く** ——
  //   日本語の行名を直書きしていたので、英語に切り替えても かな のままだった（実機の指摘）
  // ★この企画で要らない文字 —— 句読点・括弧・疑問符。原作のパーサは受け取らない
  const DROP = new Set(['、', '。', '「', '」', '？', ' ', '　'])

  function padInsert(text, replace) {
    const el = $('input')
    const at = el.selectionStart == null ? el.value.length : el.selectionStart
    const cut = Math.max(0, at - (replace || 0))
    el.value = el.value.slice(0, cut) + text + el.value.slice(at)
    const pos = cut + text.length
    el.setSelectionRange(pos, pos)
  }

  function padKey(key) {
    const el = $('input')
    const at = el.selectionStart == null ? el.value.length : el.selectionStart
    if (key === 'Enter') { send(el.value); return }
    if (key === 'Backspace') { padInsert('', 1); return }
    if (key === 'Escape') { el.value = ''; return }
    // ★左スティックの上下は**本文送り**。コマンド欄は 1 行なので上下が空いている
    if (key === 'ArrowUp' || key === 'ArrowDown' || key === ' ') {
      const d = key === 'ArrowUp' ? -1 : 1
      screen.scrollTop += d * Math.max(80, (screen.clientHeight || 0) * 0.35)
      return
    }
    // ★左右はキャレット移動だけ（変換が無いので候補送り・文節移動は要らない）
    if (key === 'ArrowLeft') { el.setSelectionRange(Math.max(0, at - 1), Math.max(0, at - 1)); return }
    if (key === 'ArrowRight') {
      const p = Math.min(el.value.length, at + 1)
      el.setSelectionRange(p, p)
    }
  }

  // ★操作図は**自前で描く**。labo の GamepadEngine のビジュアライザは
  //   色も造形も labo のもので、明朝＋紙の意匠に合わず、寸法も固定 px で狭い画面から溢れた。
  //   ★エンジンの**入力の側**（子音行・濁点・拗音の状態機械）は難しいので触らない ——
  //   `onState` が状態をくれるので、**描くところだけ**こちらの手に置く
  const GP = { A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7, UP: 12, DOWN: 13, LEFT: 14, RIGHT: 15 }
  // ★入力表は**エンジンから引く**（v1.8.0 で公開された）。以前は写していたが、
  //   写すと表がずれても誰も気づけない —— 図に出ている字と実際に入る字が違う、が最悪の事故
  const table = (lang) => {
    const G = window.GamepadEngine || {}
    return (lang === 'english' ? G.ENGLISH_TABLE : G.KANA_TABLE) || []
  }
  // D-pad の並び = 中央・←・↑・→・↓ に、行 0〜4（LB を押すと 5〜9）が対応する
  const DPAD_ORDER = ['center', 'left', 'up', 'right', 'down']
  const rowOf = (lang, layer, pos) => table(lang)[(layer === 'lb' ? 5 : 0) + DPAD_ORDER.indexOf(pos)] || []
  // 十字の札。日本語は行の頭（あ/か/…）、英語は**プッシュホン式**（数字と英字の 2 段）
  const dpadLabel = (lang, layer, pos) => {
    const r = rowOf(lang, layer, pos)
    if (lang !== 'english') return { main: r[0] || '', sub: '' }
    return { main: r[0] || '', sub: r.slice(1).filter(Boolean).join('') }
  }
  // ★肩の札。日本語: 拗/小・は〜わ・ん/を　英語: シフト・6〜0（後半の面）・0
  //   ★英語の LT は**札の字面そのもので状態を示す**（GIME と同じ流儀）——
  //   `shift`（何もなし）→ `Shift`（次の 1 文字だけ大文字）→ `CAPS`（固定）。
  //   状態を色や記号で足すより、**その札を押すと何が起きるかが字で読める**
  const shoulderLabels = (lang, st) => {
    if (lang !== 'english') return { [GP.LT]: '拗/小', [GP.LB]: 'は〜わ', [GP.RT]: 'ん/を' }
    const lt = st && st.englishCapsLock ? 'CAPS' : st && st.englishShiftNext ? 'Shift' : 'shift'
    return { [GP.LT]: lt, [GP.LB]: '6〜0', [GP.RT]: '0' }
  }
  const padBtns = new Map()   // ボタン番号 → 要素
  let padCenter = null        // 十字の中央（どれも押していないことを示す）
  let padLangBtns = null      // { japanese, english } の切替ボタン
  let padCtl = null           // GamepadEngine.start() が返すコントローラ

  /** 選んでいる言語のボタンに印を付ける（枠線）。★押せるものと現在地を 1 か所で見せる */
  function markPadLang() {
    if (!padLangBtns) return
    for (const [lang2, b] of Object.entries(padLangBtns)) {
      if (b && b.classList) b.classList.toggle('on', lang2 === padLang)
    }
  }

  /**
   * 入力言語を実際に切り替える。★エンジン側の状態機械も一緒に切り替える
   * （表だけ変えても**入る字は変わらない**）。
   */
  function setPadLangEffective(lang) {
    padLang = lang === 'english' ? 'english' : 'japanese'
    if (padCtl && padCtl.setLang) padCtl.setLang(padLang)
    markPadLang()
    // ★札は毎フレーム書き替わるが、押していないあいだも切替が即見えるように 1 回描く
    updatePad({ pressed: new Set(), activeRow: 0, activeLayer: 'base' })
  }

  function buildPad(root) {
    padBtns.clear(); padCenter = null
    root.textContent = ''
    const el = (cls, parent) => {
      const d = document.createElement('div')
      d.className = cls
      if (parent && parent.appendChild) parent.appendChild(d)
      return d
    }
    const wrap = el('gp', root)
    // ★肩は**横並び**。外側が LT / RT、内側が LB / RB（中央を軸に左右対称）
    const buildSide = (side) => {
      const col = el('gp-side', wrap)
      const sh = el('gp-shoulders', col)
      const pair = side === 'l' ? [GP.LT, GP.LB] : [GP.RB, GP.RT]
      // ★肩の札は言語で変わる（RB は母音そのものなので updatePad が毎フレーム書き替える）
      const FIXED = shoulderLabels(padLang)
      // ★**文字を出すボタン**（RB=母音そのもの、RT=ん/を）は面のボタンと同じ濃さにする ——
      //   出るものが同じなら、色で差を付ける理由がない。LT / LB は機能キーなので薄いまま。
      //   ★大きさは 4 つとも揃える（役が違っても、並んでいるものの寸法が揃わないと乱れて見える）
      const CLS = { [GP.RB]: ' gp-char', [GP.RT]: ' gp-char' }
      for (const b of pair) {
        const t = el('gp-trigger' + (CLS[b] || ''), sh)
        t._btn = b
        if (FIXED[b]) t.textContent = FIXED[b]
      }
      const grid = el(side === 'l' ? 'gp-grid gp-dpad' : 'gp-grid gp-face', col)
      // 3×3 の菱形。十字は上下左右＋中央、フェイスは 4 隅を空けた 4 つ
      const map = side === 'l'
        ? [null, GP.UP, null, GP.LEFT, 'center', GP.RIGHT, null, GP.DOWN, null]
        : [null, GP.Y, null, GP.X, null, GP.B, null, GP.A, null]
      for (const slot of map) {
        const cell = el(slot === null ? 'gp-btn gp-blank' : slot === 'center' ? 'gp-btn gp-center' : 'gp-btn', grid)
        if (slot === 'center') padCenter = cell
        else if (slot !== null) cell._btn = slot
      }
      for (const c of sh.children || []) if (c._btn != null) padBtns.set(c._btn, c)
      for (const c of grid.children || []) if (c._btn != null) padBtns.set(c._btn, c)
    }
    buildSide('l')
    // ★十字とフェイスのあいだの空き地。**上端に言語切替**（面の上端に揃う）、**一番下に使い方**
    const mid = el('gp-mid', wrap)
    // ★言語は**2 つ並べて、選んでいるほうに枠線**を付ける。
    //   1 つのボタンで切り替える形だと「いま何が入るのか」と「押すとどうなるのか」が
    //   同じ札に同居して読みにくい。★字は `JA` / `EN` —— 「かな」だと全角 2 文字で溢れ、
    //   「あ」だと**十字の中央に出る「あ」**（行の選択）と紛れる
    const langs = el('gp-langs', mid)
    padLangBtns = {}
    for (const [code, lang2] of [['JA', 'japanese'], ['EN', 'english']]) {
      const b = document.createElement('button')
      b.className = 'gp-lang'
      b.type = 'button'
      b.textContent = code
      b.title = lang2 === 'english' ? '英字で打つ' : 'かなで打つ'
      b.addEventListener('click', () => setPadLangEffective(lang2))
      langs.appendChild(b)
      padLangBtns[lang2] = b
    }
    markPadLang()
    const help = document.createElement('button')
    help.className = 'gp-help'
    help.type = 'button'
    help.textContent = '?'
    help.title = 'コントローラの使い方'
    help.addEventListener('click', () => showPadHelp(true))
    mid.appendChild(help)
    buildSide('r')
  }

  // ★使い方のダイアログ。設定の手引きと同じ作りにする（閉じ方も揃える）
  const padHelp = $('pad-help')
  const showPadHelp = (on) => {
    if (!padHelp) return
    // ★開くたびに**いまのモードの説明**へ差し替える —— 盤に出ているものと食い違わせない
    const ja = $('help-ja')
    const en = $('help-en')
    if (ja) ja.hidden = padLang === 'english'
    if (en) en.hidden = padLang !== 'english'
    padHelp.hidden = !on
    if (!on) refocus()
  }
  if ($('pad-help-close')) $('pad-help-close').addEventListener('click', () => showPadHelp(false))
  if (padHelp) padHelp.addEventListener('click', (e) => { if (e.target === padHelp) showPadHelp(false) })
  if (document.addEventListener) {
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && padHelp && !padHelp.hidden) showPadHelp(false)
    })
  }

  function updatePad(st) {
    const on = (elm, yes) => { if (elm && elm.classList) elm.classList.toggle('on', !!yes) }
    for (const [num, elm] of padBtns) on(elm, st.pressed && st.pressed.has(num))
    // ★十字は**押していないこと**を中央で示す（どの行を選んでいるかが一目で分かる）
    const anyDir = [GP.UP, GP.DOWN, GP.LEFT, GP.RIGHT].some((n) => st.pressed && st.pressed.has(n))
    on(padCenter, !anyDir)

    // ── 札を書き替える ──
    // ★2 段（プッシュホンの「2 abc」）を出せるようにする。日本語は 1 段だけ使う
    const put = (num, main, sub) => { const e = padBtns.get(num); if (e) setLabel(e, main, sub) }
    // 十字＝行（LB を押しているあいだは後半の面）
    const layer = st.activeLayer === 'lb' ? 'lb' : 'base'
    for (const [num, pos] of [[GP.LEFT, 'left'], [GP.UP, 'up'], [GP.RIGHT, 'right'], [GP.DOWN, 'down']]) {
      const l = dpadLabel(padLang, layer, pos)
      put(num, l.main, l.sub)
    }
    if (padCenter) {
      const l = dpadLabel(padLang, layer, 'center')
      setLabel(padCenter, l.main, l.sub)
    }
    // 肩（RB を除く）＝言語で変わる固定の札。★buildPad で 1 度書くだけだと、
    //   言語を切り替えたときに**日本語のまま残る**（実機の指摘）
    const sh = shoulderLabels(padLang, st)
    for (const k of [GP.LT, GP.LB, GP.RT]) put(k, sh[k])
    // 右手＝いま選んでいる行の 5 つ。★この企画で**落としている記号**（や行の「」・わ行の ？）は
    //   図でも空にする —— 出ているのに押しても入らない、が図といちばんずれる
    const rows = table(padLang)
    const row = rows[st.activeRow] || rows[0] || []
    // ★シフトが効いているあいだは**図の英字も大文字**にする ——
    //   押したら大文字が入るのに小文字が出ていたら、図が嘘をつくことになる
    const upper = padLang === 'english' && (st.englishCapsLock || st.englishShiftNext)
    const show = (ch) => {
      const c = DROP.has(ch) ? '' : (ch || '')
      return upper ? c.toUpperCase() : c
    }
    put(GP.RB, show(row[0]))
    put(GP.X, show(row[1])); put(GP.Y, show(row[2])); put(GP.B, show(row[3])); put(GP.A, show(row[4]))
  }

  /** 札を書く。`sub` があれば 2 段（プッシュホン式）にする */
  function setLabel(el, main, sub) {
    if (!sub) { el.textContent = main; return }
    el.textContent = ''
    for (const [cls, t] of [['gp-l1', main], ['gp-l2', sub]]) {
      const s = document.createElement('span')
      s.className = cls
      s.textContent = t
      el.appendChild(s)
    }
  }

  if (window.GamepadEngine && typeof navigator !== 'undefined' && navigator.getGamepads) {
    let vis = null
    const padOpen = () => document.body.classList.contains('pad-open')
    const showPad = (on) => {
      document.body.classList.toggle('pad-open', on)
      store.set('zenmai-pad', on ? 'on' : 'off')
      if (on && !vis) { buildPad($('pad')); vis = true }
      if (!on && vis) { $('pad').textContent = ''; padBtns.clear(); padCenter = null; vis = null }
    }
    $('pad-btn').addEventListener('click', () => { showPad(!padOpen()); refocus() })

    padCtl = window.GamepadEngine.start({
      // ★前回選んだ言語で始める（切り替えたまま閉じた人に、また切り替えさせない）
      lang: padLang,
      // ★自動確定を止める。ここが入っていると R🕹↓ の 600ms 後に Enter が飛び、
      //   **打っていないのにコマンドが送られる**（変換をしないホストには要らない挙動）
      autoConfirm: false,
      // ★濁点（R🕹↑）と拗音（LT）は**末尾の文字を見て置換**を決める。
      //   ここを常に空で返していたので、どちらも何も起きなかった（実機で判明）
      getComposingTail: () => {
        const el = $('input')
        const at = el.selectionStart == null ? el.value.length : el.selectionStart
        return el.value.slice(0, at)
      },
      onOp(op) {
        if (op.type === 'kana') {
          // ★英語では ↓ は**空白**で、単語の区切りにどうしても要る（`take lamp`）ので入れる。
          //   ★日本語の ↓（、。）は**何もしない** —— 原作は句読点を受け取らないし、
          //   ここを送信に読み替えていたら誤送信が多かった（実機の指摘）。
          //   ★送信は**両言語とも LS 押し込み**に寄せた（`autoConfirm: false` で
          //   遅延確定を止めているので、↓ から Enter が飛ぶこともない）
          if (padLang === 'english' && op.text === ' ') { padInsert(' ', op.replace || 0); return }
          if (DROP.has(op.text)) return
          padInsert(op.text, op.replace || 0)
          return
        }
        if (op.type === 'key' && op.tap) padKey(op.tap.key)
      },
      onState(st) {
        document.body.classList.toggle('pad-on', !!st.connected)
        if (st.connected && store.get('zenmai-pad') !== 'off' && !padOpen()) showPad(true)
        // ★英語は**数字だけでなく英字も併記**する（1 段だと何が打てるか分からない）。
        //   日本語は「あ」だけで伝わるので 1 段のまま —— ただし**高さは同じ**にして、
        //   言語を切り替えたときに欄が伸び縮みしないようにする（CSS の min-height）
        const rows = table(padLang)
        const r = rows[st.activeRow] || rows[0] || []
        const main = st.previewChar || r[0] || (padLang === 'english' ? '1' : 'あ')
        const sub = padLang === 'english' && !st.previewChar ? r.slice(1).filter(Boolean).join('') : ''
        setLabel($('pad-btn'), main, sub)
        if (vis) updatePad(st)
      },
    })
  }

  // ★作品ごとの URL では案内を出さず、すぐ始める。ヘッダには遊んでいる作品を出す
  document.title = `Zenmai — ${label(WORK_CFG)}`
  if ($('title-tag')) $('title-tag').textContent = ` —— ${label(WORK_CFG)}`
  // ★題はメニューへ戻る道。遊びの途中で押してしまうと失われるので、確かめてから戻る
  if ($('title')) {
    $('title').addEventListener('click', () => {
      if (typeof confirm !== 'function' || confirm('作品の選択へ戻ります。いまの遊びは続きから始められるように覚えています。戻りますか？')) location.href = './'
    })
  }

  // ★狭い画面では例まで入らず**末尾が切れて読めない**。畳んで名詞だけ残す
  // ★打てる形は 3 つ（ひらがな・漢字まじり・英語）。作品ごとの例は works.json の `examples`
  const hint = () => {
    const ex = WORK_CFG.examples || ['ゆうびんばこをあける', '郵便箱を開ける', 'open mailbox']
    if (bodyLang === 'english') return `Type a command (e.g. ${ex[2] || 'look'})`
    return window.innerWidth < 520 ? 'ひらがな・漢字・英語で打つ' : `例：${ex.join(' / ')}`
  }
  window.addEventListener('resize', () => {
    if (Glk.waitingFor() === 'line') $('input').placeholder = hint()
  })

  // ★言語の設定を反映してから始める（訳の素通しは最初の 1 行目から効かせる必要がある）
  applyBodyLang()

  // ★作品ごとの URL では、言語の設定（メニューで選んだもの）を反映したら**すぐ始める**。
  //   言語は始める前に決まっている。後から訳を刷り直す手は無い（訳したあとの文は英語に戻せない）
  startGame()
  // ★メニューの「ライセンスと出典」から来たときは、始めたうえで手引きを開く
  if (qs.get('about')) showPanel(true)

  function startGame() {
    if (startGame._done) return
    startGame._done = true
    applyBodyLang()          // 訳の素通しは 1 行目から効かせる
    const vm = new window.ZVM()
    theVm = vm
    // ★前回の続き = ZVM 自身の自動保存（`do_autosave` / 起動時の `do_autorestore`）。Glk の側の形は glk-shim.js の
    //   `save_allstate` / `restore_allstate`。★画面（本文の段落）は VM の外なので、ここで一緒に覚えて描き戻す
    const Dialog = {
      streaming: false,
      autosave_read(sig) {
        const j = store.get(AUTO)
        if (!j) return null
        try {
          const d = JSON.parse(j)
          // ★**別の story の記録は使わない**（2026-12-24）。ZVM が渡す識別（story の頭の 30 バイト）と、覚えたときの識別を突き合わせる。
          //   枠は作品ごとだが、story を差し替えたら（版が変わったら）古い記録で VM の中身を壊してしまう
          if (d.sig !== sig || !d.vm) { store.del(AUTO); return null }
          if (d.screen) { restoreScreen(d.screen); restoring = true }
          return d.vm
        } catch (e) { store.del(AUTO); return null }
      },
      autosave_write(sig, data) {
        // ★ZVM は復帰に失敗すると `autosave_write(sig, null)` で記録を消して最初から始める。そのときは
        //   **描き戻した本文も消す**（残すと、続きのふりをした古い画面の下で最初から始まる・2026-12-24）
        if (!data && restoring) { restoring = false; unrestoreScreen() }
        if (!data) { store.del(AUTO); return }
        // ★書けなくても遊べる（容量・保存を切ったブラウザ）。続きが残らないだけ
        store.set(AUTO, JSON.stringify({ sig, vm: data, screen: snapScreen() }))
      },
    }
    vm.prepare(story, { vm, Glk, GlkOte: null, Dialog, do_vm_autosave: true })
    Glk.init({ vm })
  }

  // ================= トップページ（作品を選ぶメニュー）=================
  // ★ここでは**ゲームも訳も読まない**。選んだ言語と作品を覚え、「はじめる」で `?work=` の URL へ移るだけ
  function renderMenu() {
    const root = $('intro')
    if (!root) return
    document.body.classList.add('menu')
    document.title = 'Zenmai'
    root.hidden = false
    const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
    const get = store.get
    const put = store.set
    // 言語は「プレイ」のボタンで選ぶ（始める合図を兼ねる）。ブラウザの言語に合うほうを濃くする
    const browserJa = String((typeof navigator !== 'undefined' && navigator.language) || 'ja').toLowerCase().startsWith('ja')
    if ($(browserJa ? 'intro-ja' : 'intro-en')) $(browserJa ? 'intro-ja' : 'intro-en').classList.add('primary')
    // 作品（前に遊んだものを選んでおく）。選ぶだけで、ページは動かない
    const last = get('zenmai-work')
    let sel = (worksList.find((w) => w.id === last) || worksList[0]).id
    const box = $('intro-works')
    const cards = []
    if (box) {
      box.textContent = ''
      for (const w of worksList) {
        const c = document.createElement('button')
        c.type = 'button'
        c.classList.add('intro-work')
        c.setAttribute('role', 'radio')
        c.innerHTML = `<span class="w-title">${esc(label(w))}</span>`
          + `<span class="w-intro">${w.intro || ''}</span>`
          + (w.beta ? '<span class="w-beta">β 版 ― 訳や入力に不具合が残っているかもしれません</span>' : '')
        c.addEventListener('click', () => { sel = w.id; syncWorks() })
        box.appendChild(c)
        cards.push([w.id, c])
      }
    }
    const syncWorks = () => {
      for (const [id, c] of cards) {
        c.classList.toggle('on', id === sel)
        c.setAttribute('aria-checked', String(id === sel))
      }
    }
    syncWorks()
    for (const [id, l] of [['intro-ja', 'japanese'], ['intro-en', 'english']]) {
      if ($(id)) $(id).addEventListener('click', () => { put('zenmai-body-lang', l); put('zenmai-work', sel); location.href = `?work=${sel}` })
    }
    // ライセンスと出典は、作品の URL で手引きを開いて見せる
    if ($('intro-license')) $('intro-license').addEventListener('click', () => { location.href = `?work=${sel}&about=1` })
  }
})()
