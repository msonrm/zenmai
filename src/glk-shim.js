'use strict'
/**
 * 最小の Glk 実装（ZVM が呼ぶ分だけ）。
 *
 * GlkOte は使わない。こちらは日本語の描画・コントローラ入力・独自の配置を持つので、
 * 表示層を自分で書く必要があり、**Glk と表示の境界を自分の手に持っておきたい**。
 *
 * ZVM との契約（`ifvms/src/zvm.js` を読んで確定した）:
 *   vm.prepare(data, { vm, Glk, GlkOte, Dialog })
 *   Glk.init(opts)  → vm.init() を呼ぶ。VM は run() して glk_select(RefStruct) で戻ってくる
 *   Glk.update()    → ここで画面を描く
 *   入力が来たら host が event を詰めて vm.resume() を呼ぶ
 *
 * 必要なのは 30 関数。うちファイル系 9 つがセーブ／復帰で、`host.files` に委ねる
 * （ブラウザは localStorage、node は fs、既定は記憶のみ）。
 */

const wintype_TextBuffer = 3
const wintype_TextGrid = 4
const evtype_CharInput = 2
const evtype_LineInput = 3

class RefBox {
  constructor() { this.value = 0 }
  set_value(v) { this.value = v }
  get_value() { return this.value }
}

class RefStruct {
  constructor() { this.fields = [] }
  push_field(v) { this.fields.push(v) }
  set_field(i, v) { this.fields[i] = v }
  get_field(i) { return this.fields[i] }
}

/**
 * @param {object} host
 *   host.write(text)      本文（バッファ窓）への出力
 *   host.status(line)     ステータス行（グリッド窓）の 1 行目
 *   host.update()         描画のタイミング
 *   host.cols, host.rows  画面の桁数・行数
 *   host.files            省略可。{ read(name), write(name, bytes) }
 *                         ★セーブは**枠を 1 つ**にしてある。名前を訊く画面を出すと
 *                         コントローラだけでは操作できないため（この企画の芯を壊す）
 */
// ★セーブの枠は**作品ごとに 1 つ**。名前を訊かない（コントローラだけで遊べることを壊さないため）。
//   ★作品が違う story のセーブを読ませると壊れるので、枠の名前は作品で分ける（ホストが `slot` で渡す。
//   渡さなければ従来の `zenmai-save` = Zork I の枠のまま。公開済みの利用者のセーブを失わないため）
const SLOT = 'zenmai-save'
const fileusage_Transcript = 0x02
const fileusage_InputRecord = 0x03
const filemode_Write = 0x01
const filemode_WriteAppend = 0x05

// ★**原作の story にある不具合の手当て**（2026-12-31）。story のファイルは変えず、読み込んだ後の記憶の 1 語だけを差し替える。
//   鍵 = 版.通し番号（story の頭）。`from` のときだけ `to` にする（別の story・もう直っている記憶には触らない）
//   - Zork III: 断りの返事の表（YUKS）が 2 つあり、大域変数 G153 が指すほう（0x2976）には先頭の 0（数え）が無い。
//     `take stairs` / `enter lamp` の返事で壊れた番地を読み、ZVM が例外で止まっていた。同じ文の正しい表は 0x2960
const STORY_FIX = {
  '25.860811': [{ at: 0x2104, from: 0x2976, to: 0x2960 }],
}
function fixStory(b) {
  const w = (a) => (b[a] << 8) | b[a + 1]
  for (const f of STORY_FIX[`${w(2)}.${String.fromCharCode(...b.slice(0x12, 0x18))}`] || []) {
    if (w(f.at) === f.from) { b[f.at] = f.to >> 8; b[f.at + 1] = f.to & 255 }
  }
}

// ★**物が自分の中へ入る移動は断る**（2026-12-31）。原作は、読む・食べるなどの前に物を自動で「取る」が、乗っている物かどうかを見ない。
//   Zork I でボートに乗ったまま `read boat` と打つと、ボートと自分が互いの中に入り、親をたどる処理が終わらず固まっていた。
//   正しい story はこの移動をしない（木が壊れる）ので、作品によらず断ってよい。★動かさないだけで、原作の返事「(Taken)」はそのまま出る
function guardTree(vm) {
  const insert = vm.insert_obj
  vm.insert_obj = function (obj, dest) {
    for (let o = dest, n = 0; o && n < 256; o = this.get_parent(o), n++) if (o === obj) return
    return insert.call(this, obj, dest)
  }
}

function createGlk(host) {
  const slot = host.slot || SLOT
  const mem = new Map()
  const files = host.files || {
    read: (n) => mem.get(n) || null,
    write: (n, b) => { mem.set(n, b) },
  }
  let vm = null
  let curwin = null
  let pending = null          // glk_select が待っている RefStruct
  let lineReq = null          // { win, buf }
  let charReq = null
  let exited = false
  const windows = []

  const newWindow = (type) => {
    const w = {
      type,
      grid: [],               // グリッド窓のみ: 行ごとの文字配列
      cx: 0, cy: 0,
      stream: null,
      parent: null,
    }
    w.stream = { win: w }
    windows.push(w)
    return w
  }

  const putStream = (str, text) => {
    if (!str || !text) return
    const w = str.win
    if (!w) return                                   // メモリ／ファイルストリームは捨てる
    if (w.type === wintype_TextGrid) {
      // ステータス行はカーソル位置に上書きする
      const row = (w.grid[w.cy] = w.grid[w.cy] || [])
      for (const ch of text) { row[w.cx++] = ch }
      if (w.cy === 0) host.status((w.grid[0] || []).join('').replace(/\s+$/, ''))
    } else {
      host.write(text)
    }
  }

  const Glk = {
    RefBox, RefStruct,

    init(opts) {
      vm = opts.vm
      guardTree(vm)
      // ★初めの記憶（`origram`）から直す = 「やりなおす」とファイルのセーブ（初めとの差分）にも効く。渡された配列は書き換えない
      if (vm.data) { vm.data = new Uint8Array(vm.data).slice(); fixStory(vm.data) }
      vm.init()
      // ★自動保存は記憶を丸ごと戻すので、直す前に覚えた続きのために復帰の後にも当てる
      if (vm.m) fixStory(new Uint8Array(vm.m.buffer, vm.m.byteOffset, vm.m.byteLength))
    },
    update() { host.update() },
    fatal_error(e) { host.write('\n[エラー] ' + (e && e.message ? e.message : e) + '\n'); host.update() },

    // --- 窓 ---
    glk_window_open(parent, method, size, wintype, rock) {
      const w = newWindow(wintype)
      w.parent = parent || null
      w.rock = rock || 0          // ★ZVM は復帰のとき rock（201 = 本文・202 = 状態行）で窓を探し直す
      return w
    },
    glk_window_close(win) {
      const i = windows.indexOf(win)
      if (i >= 0) windows.splice(i, 1)
    },
    glk_window_clear(win) {
      if (!win) return
      win.grid = []; win.cx = 0; win.cy = 0
      if (win.type === wintype_TextGrid) host.status('')
    },
    glk_window_get_parent(win) { return win ? win.parent : null },
    glk_window_get_stream(win) { return win ? win.stream : null },
    glk_window_get_size(win, widthbox, heightbox) {
      if (widthbox && widthbox.set_value) widthbox.set_value(host.cols)
      if (heightbox && heightbox.set_value) heightbox.set_value(win && win.type === wintype_TextGrid ? 1 : host.rows)
    },
    glk_window_move_cursor(win, x, y) { if (win) { win.cx = x; win.cy = y } },
    glk_window_set_arrangement() {},
    // ★自動保存からの復帰で ZVM が窓を探し直す（`do_autorestore`）。rock を返し、行の器（linebuf）を渡す
    glk_window_iterate(win, rockbox) {
      const w = windows[win ? windows.indexOf(win) + 1 : 0] || null
      if (w && rockbox && rockbox.set_value) rockbox.set_value(w.rock || 0)
      return w
    },
    glk_set_window(win) { curwin = win },

    // --- 出力 ---
    glk_put_jstring(text) { putStream(curwin && curwin.stream, text) },
    glk_put_jstring_stream(str, text) { putStream(str, text) },
    glk_put_char_stream_uni(str, code) { putStream(str, String.fromCharCode(code)) },
    glk_put_buffer_stream(str, buf) {
      // ★ファイルのストリームは画面ではなく保存先へ
      if (str && str.file) { for (const b of buf || []) str.out.push(b); return }
      putStream(str, Array.from(buf || []).map((c) => String.fromCharCode(c)).join(''))
    },
    glk_set_style() {},
    glk_stylehint_set() {},
    glk_stylehint_clear() {},
    glk_gestalt() { return 0 },

    // --- 入力 ---
    glk_request_line_event_uni(win, buf) { lineReq = { win, buf } },
    glk_request_char_event_uni(win) { charReq = { win } },
    glk_select(ev) { pending = ev },
    // ★原作が終わった（「やめる」→「はい」）。ZVM は `e.quit=1; Glk.glk_exit()` を呼ぶ。
    //   この口が無いと TypeError になり、`fatal_error` が「[エラー] … is not a function」を出していた（プレイ日記・2026-11-27）
    glk_exit() { exited = true; lineReq = null; charReq = null; if (host.exit) host.exit() },   // 描くのは ZVM が続けて呼ぶ update

    // --- セーブ／復帰 ---
    // ★ZVM は `glk_fileref_create_by_prompt` を**返り値で待たない**。
    //   `glk_blocking_call` を立てて止まり、こちらが `vm.resume(fref)` を呼ぶまで動かない。
    //   ここで null を返して放置していたので `save` が固まっていた（実プレイで判明）
    glk_fileref_create_by_prompt(usage, mode) {
      // ★記録（`script`・usage 0x102）と打鍵の記録（0x103）は**保存の枠に触らない空の流れ**にする（2026-11-27）。
      //   以前は保存の枠の名前で開いていた（書く道が無かったので壊れはしなかった）。
      //   原作の記録は英語なので捨てる —— 日本語の記録は画面の側（web/main.js）が取る。
      //   ★null を返すと ZVM は見出しの旗（0x11 の bit 0）を下ろし、記録が始まったことにならない
      if ((usage & 0xff) === fileusage_Transcript || (usage & 0xff) === fileusage_InputRecord) {
        const fref = { name: null, mode, transcript: true }
        setTimeout(() => { if (vm) vm.resume(fref) }, 0)
        return fref
      }
      const write = mode === filemode_Write || mode === filemode_WriteAppend
      const data = write ? null : files.read(slot)
      const fref = (write || data) ? { name: slot, mode, data } : null   // 読めるものが無ければ失敗
      setTimeout(() => { if (vm) vm.resume(fref) }, 0)
      return fref
    },
    glk_fileref_destroy() {},
    glk_stream_open_file(fref, mode) {
      if (!fref) return null
      if (fref.transcript) return { file: null, transcript: true, mode, out: [], data: new Uint8Array(0), pos: 0 }
      return { file: fref.name, mode, out: [], data: fref.data || new Uint8Array(0), pos: 0 }
    },
    glk_stream_open_file_uni(fref, mode) { return this.glk_stream_open_file(fref, mode) },
    glk_stream_close(str) {
      if (str && str.file && str.out.length) files.write(str.file, Uint8Array.from(str.out))   // 記録の流れは file が無い = 書かない
    },
    glk_stream_iterate() { return null },
    glk_get_buffer_stream(str, buf) {
      if (!str || !str.data) return -1
      const n = Math.min(buf.length, str.data.length - str.pos)
      buf.set(str.data.subarray(str.pos, str.pos + n), 0)
      str.pos += n
      return n
    },
    glk_get_char_stream_uni() { return -1 },
    glk_get_line_stream_uni() { return -1 },

    // --- ホストが呼ぶ側 ---
    /** 1 行の入力を VM に渡して再開する */
    submitLine(text) {
      if (!lineReq || !pending) return false
      const { win, buf } = lineReq
      // ★バッファの上限を守る。溢れると Uint8Array.set が「offset is out of bounds」で落ちる
      //   （長いコマンド `put coffin, sceptre, and gold into case` で実際に落ちた）
      const max = (buf && buf.length) || 120
      const s = String(text).slice(0, max)
      for (let i = 0; i < s.length; i++) buf[i] = s.charCodeAt(i)
      pending.push_field(evtype_LineInput)
      pending.push_field(win)
      pending.push_field(s.length)
      pending.push_field(0)
      lineReq = null; pending = null
      vm.resume()
      return true
    },
    /** 1 文字の入力（「キーを押してください」用） */
    submitChar(code) {
      if (!charReq || !pending) return false
      pending.push_field(evtype_CharInput)
      pending.push_field(charReq.win)
      pending.push_field(code)
      pending.push_field(0)
      charReq = null; pending = null
      vm.resume()
      return true
    },
    /** いま何を待っているか */
    // ★**ZVM が止まって待っている間（ファイルを開く問い合わせ = glk_select がまだ）は何も待っていない**（2026-11-27）。
    //   `script` の直後に「行を待っている」と答えていたので、次の入力が受け取られずに落ち、返事が一手遅れて出ていた
    waitingFor() { if (!pending) return null; return lineReq ? 'line' : charReq ? 'char' : null },
    /** 原作が終わったか（glk_exit が来た） */
    exited() { return exited },

    // --- 自動保存（ZVM の `do_autosave` / `do_autorestore` が呼ぶ）---
    // ★覚えるのは窓の形（種類・rock・親・状態行の字）と、**どの窓が行の入力を待っているか**だけ。
    //   本文の窓は画面（ホスト）の側が持つので、ここには無い。行の器は ZVM の `read_data.buffer` と
    //   **同じ配列**でなければならない（`submitLine` が書き、ZVM が読む）ので、復帰で作り直して `linebuf` に掛ける
    save_allstate() {
      return {
        windows: windows.map((w) => ({ type: w.type, rock: w.rock || 0, parent: windows.indexOf(w.parent), grid: w.grid.map((r) => r.join('')) })),
        line: lineReq ? { win: windows.indexOf(lineReq.win), len: (lineReq.buf && lineReq.buf.length) || 0 } : null,
      }
    },
    restore_allstate(st) {
      windows.length = 0
      for (const d of st.windows || []) {
        const w = newWindow(d.type)
        w.rock = d.rock
        w.grid = (d.grid || []).map((r) => Array.from(r))
      }
      ;(st.windows || []).forEach((d, i) => { windows[i].parent = d.parent >= 0 ? windows[d.parent] : null })
      charReq = null
      lineReq = null
      if (st.line && windows[st.line.win]) {
        const win = windows[st.line.win]
        win.linebuf = new Array(st.line.len).fill(0)
        lineReq = { win, buf: win.linebuf }
      }
      // ★出力先の窓も選び直す。ZVM は復帰のあと `glk_set_window` を呼ばないので、放っておくと本文が捨てられる
      curwin = windows.find((w) => w.rock === 201) || windows.find((w) => w.type === wintype_TextBuffer) || null
      const grid = windows.find((w) => w.type === wintype_TextGrid)
      if (grid) host.status((grid.grid[0] || []).join('').replace(/\s+$/, ''))
    },
  }
  return Glk
}

// ★`module` を素で触るとブラウザ（<script> 読み込み）でその行で死ぬ。
//   node の require() では通ってしまうので、DOM スタブの検証で初めて出た
// ★`<script>` はグローバルを共有するので、トップレベルで同じ名前の const を
//   二重に宣言するとブラウザだけ構文エラーになる。ブロックで閉じる
{
  const api = { createGlk, fixStory, guardTree, RefBox, RefStruct }
  if (typeof module !== 'undefined' && module.exports) module.exports = api
  if (typeof window !== 'undefined') window.GlkShim = api
}
