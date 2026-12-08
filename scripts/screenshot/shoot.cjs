// Draws docs/screenshot.png: the panel (src/graph/main.ts) in headless Chromium, fed the made-up
// `demo` scenario from src/test/demo.ts, in Orca's dark theme at 960px.
// `orca plugin shot` does not draw html panels, so this stands in for Orca's frame shell.
//   npm --prefix scripts/screenshot install && npx --prefix scripts/screenshot playwright install chromium
//   npm --prefix scripts/screenshot run shot [-- --width 960 --theme dark --out docs/screenshot.png]
const path = require('node:path')
const esbuild = require('esbuild')
const { chromium } = require('playwright')

const root = path.resolve(__dirname, '../..')
const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 ? process.argv[i + 1] : fallback
}
const width = Number(arg('width', '960'))
const theme = arg('theme', 'dark')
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
  storage: { get: async () => null, set: async () => {} },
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
  const demo = await bundle(`import { demoSnapshot, DEMO_NOW } from './src/test/demo'; module.exports = { snapshot: demoSnapshot(), now: DEMO_NOW }`, 'cjs')
  const mod = { exports: {} }
  new Function('module', 'exports', 'require', demo)(mod, mod.exports, require)
  const { snapshot, now } = mod.exports
  const panel = await bundle(`import './src/graph/main'`, 'iife')

  const browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width, height: 600 }, deviceScaleFactor: 1, colorScheme: theme })
  const problems = []
  page.on('pageerror', (e) => problems.push(e.message))
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()))
  await page.setContent(`<!doctype html><html class="${theme}"><head><meta charset="utf-8"><style>:root{${THEMES[theme]};${FONT}}</style></head><body></body></html>`)
  await page.addScriptTag({ content: `Date.now = () => ${now}; window.__SNAPSHOT__ = ${JSON.stringify(snapshot)};\n${STUB}` })
  await page.addScriptTag({ content: panel })
  await page.waitForSelector('.lane-card')
  await page.waitForTimeout(300)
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
      const scroll = document.documentElement.scrollWidth
      if (scroll > window.innerWidth) out.push(`page is ${scroll}px wide, wider than ${window.innerWidth}px`)
      return out
    }))
  )
  await page.screenshot({ path: out, fullPage: true })
  await browser.close()
  if (problems.length) {
    console.error(problems.join('\n'))
    process.exit(1)
  }
  console.log(`wrote ${path.relative(root, out)} (${width}px, ${theme})`)
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
