// Draws docs/screenshot.png: the panel (src/graph/main.ts) in headless Chromium, fed the made-up
// `demo` scenario from src/test/demo.ts, in Orca's dark theme at 960px. It fails if a label is
// clipped or overlaps another, or a node sits on a label.
// `orca plugin shot` does not draw html panels, so this stands in for Orca's frame shell.
// Its packages live outside the plugin folder (Orca refuses to install a folder with symlinks, and
// node_modules/.bin has them): scripts/screenshot/setup.sh installs them in ~/.cache/manager-view-shot.
//   scripts/screenshot/setup.sh                      # once
//   node scripts/screenshot/shoot.cjs [--width 960] [--height 600] [--theme dark] [--wrap]
//     [--scenario demo|fixtures|<snapshot.json>] [--out docs/screenshot.png] [--all]
// --all presses "Show N more" until every lane is drawn, so every lane is checked.
// A live snapshot: orca plugin dev request . mv.snapshot --json > /tmp/live.json, then --scenario /tmp/live.json.
const path = require('node:path')
const os = require('node:os')
const fs = require('node:fs')
const { createRequire } = require('node:module')

const deps = process.env.MV_SHOT_DEPS || path.join(os.homedir(), '.cache', 'manager-view-shot')
const need = createRequire(path.join(deps, 'package.json'))
let esbuild, chromium
try {
  esbuild = need('esbuild')
  chromium = need('playwright').chromium
} catch {
  console.error(`esbuild and playwright are not in ${deps}: run scripts/screenshot/setup.sh first.`)
  process.exit(1)
}

const root = path.resolve(__dirname, '../..')
const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 ? process.argv[i + 1] : fallback
}
const width = Number(arg('width', '960'))
const height = Number(arg('height', '600'))
const theme = arg('theme', 'dark')
const wrap = process.argv.includes('--wrap')
const showAll = process.argv.includes('--all')
const scenario = arg('scenario', 'demo')
const out = path.resolve(root, arg('out', 'docs/screenshot.png'))

// Orca's theme variables, as the frame shell sets them.
const THEMES = {
  dark: '--orca-background:#262626;--orca-foreground:#e8e3d9;--orca-card:#2f2d2a;--orca-muted:#3a3835;--orca-muted-foreground:#a39e93;--orca-border:#4a4743;--orca-secondary:#34322f;--orca-accent:#45423d;--orca-accent-foreground:#f5f0e6;--orca-popover:#2f2d2a;--orca-popover-foreground:#e8e3d9;--orca-ring:#c9a96e',
  light: '--orca-background:#fbfaf7;--orca-foreground:#1f1d1a;--orca-card:#ffffff;--orca-muted:#efece6;--orca-muted-foreground:#6b665d;--orca-border:#dcd7ce;--orca-secondary:#f3f0ea;--orca-accent:#e9e4da;--orca-accent-foreground:#1f1d1a;--orca-popover:#fff;--orca-popover-foreground:#1f1d1a;--orca-ring:#9c7a3c'
}
const FONT = '--orca-font-sans:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif'

// Answers the worker requests from the demo snapshot; the watch never returns.
const STUB = `window.orca = {
  plugin: {
    request: (name) => name === 'mv.watch' ? new Promise(() => {}) : name === 'mv.openChat' ? Promise.resolve({ ok: true, message: 'ok' }) : Promise.resolve({ snapshot: window.__SNAPSHOT__ }),
    on: () => ({ dispose() {} })
  },
  storage: { get: async (key) => (key === 'laneLayout' ? window.__LAYOUT__ : null), set: async () => {} },
  on: () => ({ dispose() {} }),
  shell: { openExternal: async () => ({ opened: true }) }
}`

async function bundle(contents, format) {
  const r = await esbuild.build({
    stdin: { contents, resolveDir: root, loader: 'ts', sourcefile: 'shot-entry.ts' },
    bundle: true,
    write: false,
    format,
    platform: format === 'cjs' ? 'node' : 'browser',
    logLevel: 'warning'
  })
  return r.outputFiles[0].text
}

;(async () => {
  const load = async (code) => {
    const mod = { exports: {} }
    new Function('module', 'exports', 'require', await bundle(code, 'cjs'))(mod, mod.exports, require)
    return mod.exports
  }
  let snapshot, now
  if (scenario === 'demo') ({ snapshot, now } = await load(`import { demoSnapshot, DEMO_NOW } from './src/test/demo'; module.exports = { snapshot: demoSnapshot(), now: DEMO_NOW }`))
  else if (scenario === 'fixtures')
    ({ snapshot, now } = await load(
      `import { buildSnapshot } from './src/domain/snapshot'; import { inputsOf, NOW, world } from './src/test/fixtures';` +
        `module.exports = { snapshot: buildSnapshot(inputsOf(world()), { now: NOW, includeClosed: false, staleMs: 20 * 60000 }), now: NOW }`
    ))
  else {
    // A dump of `orca plugin dev request . mv.snapshot --json` (or the bare snapshot).
    const raw = JSON.parse(fs.readFileSync(path.resolve(scenario), 'utf8'))
    snapshot = raw.result?.result?.snapshot ?? raw.result?.snapshot ?? raw.snapshot ?? raw
    now = snapshot.fetchedAt
  }
  const panel = await bundle(`import './src/graph/main'`, 'iife')

  const browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1, colorScheme: theme })
  const problems = []
  page.on('pageerror', (e) => problems.push(e.message))
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()))
  await page.setContent(`<!doctype html><html class="${theme}"><head><meta charset="utf-8"><style>:root{${THEMES[theme]};${FONT}}</style></head><body></body></html>`)
  await page.addScriptTag({ content: `Date.now = () => ${now}; window.__SNAPSHOT__ = ${JSON.stringify(snapshot)}; window.__LAYOUT__ = ${JSON.stringify(wrap ? 'wrap' : null)};\n${STUB}` })
  await page.addScriptTag({ content: panel })
  await page.waitForSelector('.lane-card')
  await page.waitForTimeout(300)
  while (showAll && (await page.$('.more-lanes'))) await page.click('.more-lanes')
  // Moving dots on recent edges would land anywhere; freeze them at their start.
  await page.addStyleTag({ content: '*{animation:none!important}' })
  // Nothing clipped or overlapping: labels apart and inside their diagram, pill text inside its
  // pill, diagrams inside their card, no horizontal scroll.
  problems.push(
    ...(await page.evaluate(() => {
      const out = []
      const hit = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5
      const inside = (a, b) => a.left >= b.left - 0.5 && a.right <= b.right + 0.5 && a.top >= b.top - 0.5 && a.bottom <= b.bottom + 0.5
      for (const svg of document.querySelectorAll('svg.graph')) {
        const box = svg.getBoundingClientRect()
        const texts = [...svg.querySelectorAll('text')].filter((t) => t.textContent).map((t) => ({ t: t.textContent, r: t.getBoundingClientRect() }))
        texts.forEach((a, i) => {
          if (!inside(a.r, box)) out.push(`"${a.t}" is clipped`)
          for (const b of texts.slice(i + 1)) if (hit(a.r, b.r)) out.push(`"${a.t}" overlaps "${b.t}"`)
        })
        // Nodes (circles, pills, folded dots) inside the diagram and off every label.
        const labels = [...svg.querySelectorAll('text:not(.pill-text)')].filter((t) => t.textContent).map((t) => ({ t: t.textContent, r: t.getBoundingClientRect() }))
        const shapes = [...svg.querySelectorAll('.node circle:not(.ring), .node rect.pill')].map((s) => s.getBoundingClientRect())
        for (const s of shapes) {
          if (!inside(s, box)) out.push('a node is clipped')
          for (const a of labels) if (hit(s, a.r)) out.push(`a node sits on "${a.t}"`)
        }
        // Every edge stays inside its diagram.
        for (const e of svg.querySelectorAll('.edge path, .spine')) if (!inside(e.getBoundingClientRect(), box)) out.push('an edge is clipped')
      }
      for (const g of document.querySelectorAll('svg.graph .node')) {
        const pill = g.querySelector('rect.pill')
        const text = g.querySelector('.pill-text')
        if (pill && text && !inside(text.getBoundingClientRect(), pill.getBoundingClientRect())) out.push(`"${text.textContent}" overflows its pill`)
      }
      for (const card of document.querySelectorAll('.lane-card')) {
        const c = card.getBoundingClientRect()
        for (const el of card.querySelectorAll('svg.graph, .lane-text')) {
          const r = el.getBoundingClientRect()
          if (r.left < c.left - 0.5 || r.right > c.right + 0.5) out.push('a lane overflows its card')
        }
      }
      // Folded chats always say who they are: a dot per chat, never a bare gray node.
      for (const m of document.querySelectorAll('svg.graph .node.more')) {
        if (!m.querySelector('.fold-dot')) out.push('folded chats with no dots')
        const label = [...m.querySelectorAll('text')].map((t) => t.textContent).join(' ')
        if (!/\+\d+ (bots?|chats?|workers?)/.test(label)) out.push(`folded chats labelled "${label}"`)
      }
      if (window.__LAYOUT__ === 'wrap' && document.querySelector('svg.graph .node.more')) out.push('wrap mode folded a chat')
      const scroll = document.documentElement.scrollWidth
      if (scroll > window.innerWidth) out.push(`page is ${scroll}px wide, wider than ${window.innerWidth}px`)
      return out
    }))
  )
  await page.screenshot({ path: out, fullPage: true })
  const stats = await page.evaluate(() => ({
    lanes: document.querySelectorAll('.lane-card').length,
    folded: document.querySelectorAll('svg.graph .node.more').length,
    rows: Math.max(0, ...[...document.querySelectorAll('svg.graph')].map((s) => new Set([...s.querySelectorAll('.node circle.body, .node circle.dot-stage')].map((c) => c.getAttribute('cy'))).size))
  }))
  await browser.close()
  if (problems.length) {
    console.error(problems.join('\n'))
    process.exit(1)
  }
  console.log(`wrote ${path.relative(root, out)} (${scenario}, ${width}px, ${theme}, ${wrap ? 'wrap' : 'row'}): ${stats.lanes} lanes, ${stats.folded} folded markers, up to ${stats.rows} rows, 0 problems`)
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
