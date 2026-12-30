'use strict'
/**
 * 通しの**寄り道**を洗う: 正解の手の列を進めながら、各手の直前で状態を控え、そこにある物へ動詞をひととおり試して
 * （壊す・食べる・攻撃する・違う方角へ行く…）返事の**未訳**を拾い、毎回巻き戻す。
 *
 * ★通し（run-walkthrough.js）は正解の道しか踏まない。死に方・断り・別の反応はここで見る。
 * ★手で走らせる道具（`npm test` には入れていない）。未訳を数えるだけで、日本語の入力が通るかは見ない。
 * ★巻き戻しが正しい証拠 = 本筋が結末に着くこと（最後の場所を出す）。
 *
 * 使い方: WORK=zork2 node test/run-offpath.js     （手の列は test/works/<作品>.js の walkthrough）
 */
const fs = require('fs')
const path = require('path')
const ZVM = require('ifvms/src/zvm.js')
const { createGlk } = require('../src/glk-shim.js')
const { Translator } = require('../src/translate.js')
const { zobjs } = require('../tools/zobjs.js')

const WORK = process.env.WORK || 'zork1'
const R = (...p) => path.join(__dirname, '..', ...p)
const story = fs.readFileSync(R('vendor', WORK, `${WORK}.z3`))
const asset = JSON.parse(fs.readFileSync(R('assets', `${WORK}-ja.json`), 'utf8'))
const spec = require(`./works/${WORK}.js`)
const main = fs.readFileSync(R('test', spec.walkthrough), 'utf8').split('\n').map((s) => s.trim()).filter(Boolean)

// ★原作の story にある不具合（2026-12-31 にこの道具で見つけた）。ここで避けないと先へ進めない（Zork III の YUKS は glk-shim.js の `STORY_FIX` で直した）
//   Zork I  : ボートに乗ったまま read / eat / wave boat → 自動の「取る」で、乗り物と自分が互いの中に入り、無限ループ
const HANG = { zork1: (c) => /\bboat\b/.test(c) && !/^(examine|look|take|drop) /.test(c) && names[vm.get_parent(player)] === 'magic boat' }[WORK] || (() => false)
const names = zobjs(story)
const player = Number(Object.keys(names).find((o) => names[o] === 'cretin'))

// その場で 1 度ずつ試すもの
const ROOM = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw', 'u', 'd', 'in', 'out', 'jump', 'yell', 'pray', 'swim', 'dig', 'listen', 'smell', 'sleep', 'hello', 'wait', 'diagnose', 'take all', 'drop all']
// 物ごとに試すもの（X = 物）
const OBJ = ['examine X', 'look in X', 'look under X', 'look behind X', 'read X', 'open X', 'close X', 'take X', 'drop X', 'attack X', 'attack X with sword', 'break X', 'kick X', 'eat X', 'drink X',
  'burn X', 'push X', 'pull X', 'turn X', 'rub X', 'throw X', 'wave X', 'climb X', 'enter X', 'wear X', 'cut X with sword', 'knock on X', 'kiss X', 'hello X', 'wake X', 'follow X', 'shake X', 'listen to X', 'smell X', 'light X', 'untie X', 'inflate X', 'fill X', 'lock X', 'X, hello', 'X, go north']

// 物の番号 → 打てる名詞（story の物の SYNONYM。属性表の最初の 4 語）
const w16 = (a) => (story[a] << 8) | story[a + 1]
const dict = w16(8), dStart = dict + 1 + story[dict] + 3, dLen = story[dict + 1 + story[dict]], dEnd = dStart + dLen * w16(dStart - 2)
const text = (a) => { let s = ''; for (const w of [w16(a), w16(a + 2)]) for (const z of [w >> 10 & 31, w >> 5 & 31, w & 31]) s += z > 5 ? String.fromCharCode(91 + z) : ' '; return s.trim() }
const base = w16(0x0a) + 62
// ★SYNONYM の性質の番号は作品で違うので、「全部の値が辞書の番地で、名詞の印（0x80）を持つ」最初の性質とみなす
function noun(o) {
  let a = w16(base + (o - 1) * 9 + 7); a += 1 + 2 * story[a]
  while (story[a]) {
    const len = (story[a] >> 5) + 1
    if (len % 2 === 0) {
      const v = []; for (let i = 0; i < len; i += 2) v.push(w16(a + 1 + i))
      if (v.every((x) => x >= dStart && x < dEnd && (x - dStart) % dLen === 0 && story[x + 4] & 0x80)) return text(v[0])
    }
    a += len + 1
  }
  return null
}

let vm, n = -1, probing = null, queue = [], snap = null, raw = '', room = ''
const done = new Set(), found = new Map()
let count = 0, ended = false
const take = () => ({ f: vm.frameptr, fr: vm.frames.slice(), pc: vm.pc, ram: vm.m.getUint8Array(0, vm.staticmem).slice(), sp: vm.sp, st: vm.stack.getUint8Array(0, vm.s.byteOffset + vm.sp * 2).slice(), rd: { ...vm.read_data }, seed: vm.xorshift_seed })
const put = (s) => { vm.frameptr = s.f; vm.frames = s.fr.slice(); vm.pc = s.pc; vm.ram.setUint8Array(0, s.ram); vm.sp = s.sp; vm.stack.setUint8Array(0, s.st); vm.make_stacks(); vm.read_data = { ...s.rd, buffer: vm.read_data.buffer };   // ★入力の入れ物は、シムがいま待っているもの（古いのに戻すと前の字が残る）
  vm.xorshift_seed = s.seed }
const inside = (o, out, depth = 0) => { for (let c = vm.get_child(o); c; c = vm.get_sibling(c)) { if (c !== player) out.push(c); if (depth < 3) inside(c, out, depth + 1) } return out }
const tr = new Translator(asset)
function look(cmd) {   // 返事を訳して、未訳を拾う
  tr.stats.missed.clear()
  tr.feed(raw); tr.flush()
  for (const m of tr.stats.missed) if (!found.has(m)) found.set(m, `${room}: ${cmd}`)
}
function plan() {
  const here = vm.get_parent(player), q = []   // ★乗り物の中では「ここ」= 乗り物
  const add = (c, key) => { if (!HANG(c) && !done.has(key)) { done.add(key); q.push(c) } }
  for (const c of ROOM) add(c, `${here}|${c}`)
  let top = here
  while (vm.get_parent(top) && names[vm.get_parent(top)] !== undefined && vm.get_child(vm.get_parent(top)) && inside(vm.get_parent(top), []).length < 60) top = vm.get_parent(top)
  for (const o of new Set([...inside(top, []), ...inside(player, [])])) {
    const x = noun(o); if (!x) continue
    // 持ち物は 1 度だけ・部屋の物は部屋ごとに
    for (const v of OBJ) add(v.replace('X', x), vm.get_parent(o) === player ? `me|${o}|${v}` : `${here}|${o}|${v}`)
  }
  return q
}
const Glk = createGlk({
  cols: 200, rows: 24,
  write(t) { raw += t },
  status(l) { room = ((l.match(/^(.*?)\s{2,}/) || [0, l])[1]).trim() },
  update() {
    if (Glk.waitingFor() === 'char') return setImmediate(() => Glk.submitChar(32))
    if (vm.quit && probing) {   // 死んで終わった（Zork III）。入力待ちを作り直して巻き戻す
      vm.quit = 0
      Glk.glk_request_line_event_uni(...lineArgs)
      vm.glk_event = new Glk.RefStruct(); Glk.glk_select(vm.glk_event)
    }
    if (Glk.waitingFor() !== 'line') return
    if (n < 0 && !probing && !snap) vm.xorshift_seed = 0x5EED5EED   // ★最初の控えの前に種を入れる（Glk.init の後では遅く、種 0 = 本物の乱数を控えてしまう）
    if (probing) { look(probing); put(snap); probing = null } else { if (n >= 0) look(main[n]); if (n + 1 >= main.length) return finish(); snap = take(); queue = plan() }
    raw = ''
    if (queue.length) { probing = queue.shift(); count++; return setImmediate(() => Glk.submitLine(probing)) }
    n++
    setImmediate(() => Glk.submitLine(main[n]))
  },
})
process.on('exit', (c) => { if (!ended) { console.log(`★途中で止まった: ${room} / ${probing || main[n]} / ${raw.slice(-200)}`); process.exitCode = 1 } })
const _req = Glk.glk_request_line_event_uni
let lineArgs = null
Glk.glk_request_line_event_uni = (...a) => { lineArgs = a; return _req.apply(Glk, a) }
function finish() {
  ended = true
  console.log(`--- ${WORK}: 本筋 ${main.length} 手 / 寄り道 ${count} 手 / ★未訳 ${found.size} 種 ---`)
  console.log(`★本筋の最後の場所: ${room}${room === spec.walkthroughEnd ? '' : `（★期待 ${spec.walkthroughEnd} と違う = 巻き戻しが壊れている）`}`)
  for (const [m, w] of found) console.log(`[${w}] ${m}`)
  process.exit(room === spec.walkthroughEnd ? 0 : 1)
}
vm = new ZVM()
vm.prepare(story, { vm, Glk, GlkOte: null, Dialog: null })
Glk.init({ vm })
