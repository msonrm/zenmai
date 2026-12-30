'use strict'
/**
 * 寄り道で見つけて直したものの見張り（2026-12-31。見つける道具 = run-offpath.js）。材料は `test/works/<作品>.js` の `fixed`:
 *   lines  … [原作の 1 行, 日本語]（通しの道筋では出ない行）
 *   play   … 始めから打つ手（`through` があれば、通しの手の列をその手まで進めてから）。例外で止まらず、返事に `never` の形が出ないこと
 *   memory … 直す前の story の記憶（[番地, 直す前, 直した後]）。自動保存から戻った記憶にも手当てが効くこと
 */
const fs = require('fs')
const path = require('path')
const ZVM = require('ifvms/src/zvm.js')
const work = require('./work.js')
const { createGlk, fixStory } = require('../src/glk-shim.js')
const { Translator } = require('../src/translate.js')

const spec = work.spec().fixed || {}
const checks = []
let out = ''
const tr = new Translator(work.jaAsset())
for (const [en, ja] of spec.lines || []) { const got = tr.line(en); checks.push([`${en.trim()} → ${got}`, got === ja]) }

if (spec.memory) {
  const [at, from, to] = spec.memory
  const old = new Uint8Array(work.story()), w = (b) => (b[at] << 8) | b[at + 1]
  checks.push(['同梱の story は直す前のまま', w(old) === from])
  fixStory(old)
  checks.push(['直す前の記憶に手当てが効く（自動保存からの復帰）', w(old) === to])
}
if (spec.play) {
  let n = 0, seeded = false
  const { through } = spec.play
  const walk = through ? fs.readFileSync(path.join(__dirname, work.spec().walkthrough), 'utf8').split('\n').map((s) => s.trim()).filter(Boolean) : []
  const cmds = [...walk.slice(0, walk.indexOf(through) + 1), ...spec.play.cmds]
  const vm = new ZVM()
  const Glk = createGlk({
    cols: 80, rows: 24, write(t) { out += t }, status() {},
    update() { 
      if (!seeded) { seeded = true; vm.xorshift_seed = 0x5EED5EED }   // 通しと同じ種
      if (Glk.waitingFor() === 'line' && n < cmds.length) setImmediate(() => { if (n === cmds.length - spec.play.cmds.length) out = ''; Glk.submitLine(cmds[n++]) })
    },
  })
  const story = work.story(), before = Buffer.from(story)
  vm.prepare(story, { vm, Glk, GlkOte: null, Dialog: null })
  Glk.init({ vm })
  process.on('exit', () => {
    checks.push([`${cmds.length} 手を打って止まらない`, n === cmds.length && Glk.waitingFor() === 'line' && !/\[エラー\]/.test(out)])
    checks.push([`返事が正しい（${spec.play.expect}）`, (out.match(spec.play.expect) || []).length === spec.play.times])
    checks.push(['渡した story は書き換えない', before.equals(story)])
    report()
  })
} else report()

function report() {
  const ng = checks.filter(([, ok]) => !ok)
  for (const [name, ok] of checks) console.log(`${ok ? '✓' : '✗'} ${name}`)
  console.log(`--- 寄り道の直し: ${checks.length} 件 / 食い違い ${ng.length} 件 ---`)
  if (ng.length) process.exitCode = 1
}
