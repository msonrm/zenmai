'use strict'
/** 訳の層の参照出力（JS が正典）: 1 行 = JSON [原文, 打った語 ECHO, 表示形 SAID, 訳 | null]。C（tr_test_host）との突き合わせ用。
 *
 *   WORK=zork3 node tr_ref.js > ref.jsonl                       … 作品の JSON から系統的に作った行
 *   CAP=ref.jsonl WORK=zork3 node -r ./tr_ref.js 通しの検査 …   … 通し（test/run-walkthrough*.js）が訳した行を CAP へ書き足す
 *
 * ★`sh native/test-translate.sh` が両方を 3 作品ぶん流す（2026-12-24） */
const fs = require('fs')
const path = require('path')
const Z = path.join(__dirname, '..')
const { Translator } = require(path.join(Z, 'src/translate.js'))

const rows = []
let depth = 0
const line = Translator.prototype.line
Translator.prototype.line = function (raw) {
  depth++
  let ja
  try { ja = line.call(this, raw) } finally { depth-- }
  // 剥がしたプロンプトの中など、入れ子の呼び出しは数えない。★1,023 字を越える行も数えない（session.c の render_output がそこまでしか渡さない）
  if (!depth && raw.length < 1024 && !/[\n\t]/.test(raw)) rows.push([raw, this.echoWord || '', this.saidWord || '', ja])
  return ja
}

if (require.main !== module) {
  process.on('exit', () => fs.appendFileSync(process.env.CAP, rows.map((r) => JSON.stringify(r) + '\n').join('')))
} else {
  const asset = JSON.parse(fs.readFileSync(path.join(Z, `assets/${process.env.WORK || 'zork1'}-ja.json`), 'utf8'))
  const tr = new Translator(asset)
  const split = (en) => en.split('|').map((x) => x.trim()).filter(Boolean)
  const names = Object.keys(asset.props).filter((k) => /^[\x20-\x7e]+$/.test(k) && !k.includes('|'))
  const feed = (l) => { tr.line(l); tr.line('  ' + l); tr.line('>' + l); tr.line(l + ' >') }
  // 完結した文・名前は全部（`|` は行の境目）。2 文を続けた行（貪欲な照合）も
  const whole = [...Object.keys(asset.exact), ...names, ...(asset.notrans || [])].flatMap(split)
  whole.forEach((l, i) => { feed(l); if (i) tr.line(whole[i - 1] + ' ' + l) })
  // 穴のある文は、物の名前・並び・前置詞つきの句・打った語を差して
  let k = 0
  const fill = () => names[(k += 7) % names.length]
  for (const t of [...asset.assembled, ...asset.templates]) {
    for (const l of split(t.en)) {
      feed(l.replace(/\{[A-Z][A-Z0-9,?!-]*\}/g, fill))
      feed(l.replace(/\{[A-Z][A-Z0-9,?!-]*\}/g, () => `the ${fill()}, and a ${fill()}`))
      feed(l.replace(/\{[A-Z][A-Z0-9,?!-]*\}/g, () => `with the ${fill()}`))
      tr.setEcho('きた'); tr.setSaid('弁')
      feed(l.replace(/\{[A-Z][A-Z0-9,?!-]*\}/g, fill))
      tr.setEcho(null); tr.setSaid(null)
    }
  }
  for (const n of names) tr.line(`${n}: Taken.`)
  // 図の行（Zork III）と、図に似ているが違う行
  const C = ['  ', 'MM', 'SS', '??', '..']
  for (const a of C) for (const b of C) for (const c of C) {
    tr.line(`West  +${a} ${b} ${c}+  East`)
    tr.line(`      +${a} ${b} ${c}+`)
  }
  for (const l of ['++', '+ +', 'West  +MM+', '+MM+  East', 'West +MM+East', 'West+MM+', '+M+', '+MM', 'MM+', '+XX+', 'West', 'East', '+MM+ x', '  West   +MM ..   +   East  ', '+MM+  West', '+']) tr.line(l)
  process.stdout.write(rows.map((r) => JSON.stringify(r) + '\n').join(''))
}
