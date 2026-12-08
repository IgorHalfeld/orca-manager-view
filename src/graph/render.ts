// The diagram and the Details list as HTML strings. Pure, so Node tests can read what is drawn.
// The question a task asks its owner is never drawn: "needs you" is a marker that opens the chat.
import type { Step, TaskRow } from '../protocol'
import { ago, type Chip, type ChipState, type Graph, type GraphNode } from './model'

export const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

export const STATE_TEXT: Record<ChipState, string> = {
  you: 'needs you',
  blocked: 'blocked',
  running: 'running',
  waiting: 'waiting',
  done: 'done'
}

function nodeSvg(n: GraphNode, overflow: number): string {
  const cls = `node ${n.kind}${n.quiet ? ' quiet' : ''}`
  if (n.kind === 'worker') {
    return `<g class="${cls}" data-node="${esc(n.id)}"><title>${esc(`Worker of ${n.bot}: ${n.label}`)}</title><circle cx="${n.x}" cy="${n.y}" r="${n.r}"/></g>`
  }
  const initials = n.label
    .split(/\s+/)
    .filter((w) => /^[\p{L}\p{N}]/u.test(w))
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join('')
  const more = overflow ? `<text class="more" x="${n.x + 58}" y="${n.y + 46}">+${overflow}</text>` : ''
  return (
    `<g class="${cls}" data-node="${esc(n.id)}"><title>${esc(n.label)}</title>` +
    `<circle cx="${n.x}" cy="${n.y}" r="${n.r}"/>` +
    `<text class="initials" x="${n.x}" y="${n.y + 4}">${esc(initials)}</text>` +
    `<text class="name" x="${n.x}" y="${n.y + n.r + 13}">${esc(cut(n.label, 20))}</text>${more}</g>`
  )
}

function chipSvg(c: Chip): string {
  const title = `${c.task.linearKey ?? `#${c.task.number}`} · ${c.task.title} · ${STATE_TEXT[c.state]} · click to open its chat`
  const common = `class="chip ${c.state}" data-task="${esc(c.taskId)}" tabindex="0" role="button" aria-label="${esc(title)}"`
  if (!c.labeled) return `<g ${common}><title>${esc(title)}</title><circle cx="${c.x}" cy="${c.y}" r="5"/></g>`
  const w = 40
  const marker = c.state === 'you' ? `<circle class="you-dot" cx="${c.x + w / 2}" cy="${c.y - 7}" r="3.5"/>` : ''
  return (
    `<g ${common}><title>${esc(title)}</title>` +
    `<rect x="${c.x - w / 2}" y="${c.y - 8}" width="${w}" height="16" rx="8"/>` +
    `<text x="${c.x}" y="${c.y + 3.5}">${esc(cut(c.label, 9))}</text>${marker}</g>`
  )
}

export function renderSvg(g: Graph, now: number): string {
  const edges = g.edges
    .map((e) => {
      const cls = `edge${e.waitingSince !== null ? ' waiting' : ''}${e.recent ? ' recent' : ''}`
      const tip = `${e.count} message${e.count === 1 ? '' : 's'}, last ${ago(now - e.lastAt)} ago${e.waitingSince !== null ? `, unanswered for ${ago(now - e.waitingSince)}` : ''}`
      const pulse = e.recent ? `<circle class="pulse" r="3"><animateMotion dur="1.8s" repeatCount="indefinite" path="${e.path}"/></circle>` : ''
      const wait = e.waitingSince !== null ? `<text class="wait" x="${e.mid.x}" y="${e.mid.y}">⏳ ${ago(now - e.waitingSince)}</text>` : ''
      return `<g class="${cls}"><title>${esc(tip)}</title><path d="${e.path}"/>${pulse}${wait}</g>`
    })
    .join('')
  const nodes = g.nodes.map((n) => nodeSvg(n, g.overflow[n.id] ?? 0)).join('')
  const chips = g.chips.map(chipSvg).join('')
  return `<svg class="graph" viewBox="0 0 ${g.width} ${g.height}" width="100%" role="img" aria-label="Bots, workers and their tasks">${edges}${nodes}${chips}</svg>`
}

const STEP_MARK: Record<Step['state'], string> = { done: '✓', active: '●', blocked: '!', todo: '○', skipped: '–' }

export function stepsHtml(steps: Step[]): string {
  return `<span class="steps">${steps
    .map((s) => `<span class="step ${s.state}" title="${esc(`${s.label}: ${s.state}${s.detail ? ` · ${s.detail}` : ''}`)}">${STEP_MARK[s.state]}</span>`)
    .join('')}</span>`
}

/** Blocked kinds as short words; the owner's question is never spelled out. */
export function blockedWords(t: TaskRow): string {
  const words: Record<string, string> = {
    needs_you: 'needs you',
    waiting: 'waiting',
    gate: 'gate',
    question: 'unanswered',
    escalation: 'escalation',
    checks: 'checks failing',
    changes: 'changes requested'
  }
  return [...new Set(t.blocked.map((b) => words[b.kind] ?? b.kind))].join(' · ')
}

/** The small hover card: key, title, steps, what blocks it. */
export function cardHtml(t: TaskRow, state: ChipState): string {
  const why = blockedWords(t)
  return (
    `<div class="card-head"><span class="dot ${state}"></span><b>${esc(t.linearKey ?? `#${t.number}`)}</b> <span class="muted">${esc(t.bot)}</span></div>` +
    `<div class="card-title">${esc(t.title)}</div>${stepsHtml(t.steps)}` +
    (why ? `<div class="card-why">${esc(why)}</div>` : '') +
    `<div class="muted small">Click opens its chat</div>`
  )
}

/** The Details tab: one compact row per task, with its open buttons. */
export function detailsHtml(tasks: { task: TaskRow; state: ChipState }[]): string {
  if (!tasks.length) return '<p class="muted empty">No tasks match.</p>'
  return tasks
    .map(({ task: t, state }) => {
      const prs = t.prs
        .map((p) => `<button class="link" data-url="${esc(p.url)}" title="${esc(p.title)}">PR #${p.number}</button>`)
        .join('')
      const linear = t.linearUrl ? `<button class="link" data-url="${esc(t.linearUrl)}">Linear</button>` : ''
      const why = blockedWords(t)
      return (
        `<div class="row" data-task="${esc(t.id)}"><div class="row-main" data-open-chat="${esc(t.id)}" role="button" tabindex="0" title="Open its chat">` +
        `<span class="dot ${state}"></span><b>${esc(t.linearKey ?? `#${t.number}`)}</b> <span class="row-title">${esc(t.title)}</span></div>` +
        `<div class="row-sub">${stepsHtml(t.steps)}<span class="muted">${esc(t.bot)}</span>${why ? `<span class="why">${esc(why)}</span>` : ''}</div>` +
        `<div class="row-actions"><button class="link" data-open-chat="${esc(t.id)}">Chat</button>${prs}${linear}</div></div>`
      )
    })
    .join('')
}
