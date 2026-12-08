// The diagram and the Details list as HTML strings. Pure, so Node tests can read what is drawn.
// The question a task asks its owner is never drawn: "needs you" is a marker that opens the chat.
import type { LaneRow, Step } from '../protocol'
import { BADGE, CONTROL, TYPE } from './tokens'
import { ago, FOLD, SIZE, waitsOn, type ChipState, type Graph, type Lane, type LaneNode } from './model'

export const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

export const STATE_TEXT: Record<ChipState, string> = {
  you: 'needs you',
  blocked: 'blocked',
  running: 'running',
  waiting: 'waiting',
  idle: 'idle',
  done: 'done'
}

const MARK = (cls: string) =>
  `<marker id="arrow-${cls}" class="arrow ${cls}" viewBox="0 0 6 6" refX="5" refY="3" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 0L6 3L0 6z"/></marker>`

/** The folded chats: a dot per chat in its bot's colour, the waiting one ringed; a click shows them all. */
function foldedSvg(n: LaneNode, taskId: string, lines: string): string {
  const cy = n.y
  const dots = (n.dots ?? [])
    .map((d) => {
      const x = rd(n.x + d.dx)
      const y = rd(cy + d.dy)
      const color = d.color >= 0 ? ` c${d.color % PALETTE}` : ''
      const ring = d.ring ? `<circle class="ring ${d.ring}" cx="${x}" cy="${y}" r="${FOLD.r + 2.5}"/>` : ''
      return `${ring}<circle class="fold-dot${d.worker ? ' worker' : ''}${color}" cx="${x}" cy="${y}" r="${FOLD.r}"/>`
    })
    .join('')
  // A hit area over the dots and their labels, so the whole marker is one target.
  const w = Math.max(n.hw * 2 + 8, 40)
  const hit = `<rect class="hit" x="${rd(n.x - w / 2)}" y="${rd(cy - SIZE.chatR - 2)}" width="${rd(w)}" height="${SIZE.chatR * 2 + SIZE.labelsH + 2}"/>`
  return (
    `<g class="node more" data-expand="${esc(taskId)}" tabindex="0" role="button" aria-label="${esc(n.tip)}"><title>${esc(n.tip)}</title>` +
    `${hit}${dots}${lines}</g>`
  )
}

function nodeSvg(n: LaneNode, taskId: string): string {
  const cy = n.y
  const tip = `<title>${esc(n.tip)}</title>`
  const ring = n.ring ? (n.pill ? '' : `<circle class="ring ${n.ring}" cx="${n.x}" cy="${cy}" r="${n.r + 4}"/>`) : ''
  const lines =
    // Baselines: 4px below the node, then one 16px line each (TYPE.label, TYPE.small).
    (n.line1 ? `<text class="l1${n.stage ? ' stage' : ''}" x="${n.x}" y="${cy + SIZE.chatR + 4 + TYPE.label.line - 4}">${esc(n.line1)}</text>` : '') +
    (n.line2 ? `<text class="l2" x="${n.x}" y="${cy + SIZE.chatR + 4 + TYPE.label.line + TYPE.small.line - 4}">${esc(n.line2)}</text>` : '')
  if (n.kind === 'more') return foldedSvg(n, taskId, lines)
  let shape: string
  if (n.pill) {
    const h = BADGE.h
    const cls = n.ring ? n.ring : 'plain'
    shape =
      `<rect class="pill ${cls}" x="${n.x - n.pill.w / 2}" y="${cy - h / 2}" width="${n.pill.w}" height="${h}" rx="${h / 2}"/>` +
      `<text class="pill-text ${cls}" x="${n.x}" y="${cy + TYPE.badge.px * 0.35}">${esc(n.pill.text)}</text>`
  } else if (n.stage) {
    shape = `<circle class="dot-stage ${n.stage}" cx="${n.x}" cy="${cy}" r="${n.r}"/>`
  } else {
    const color = n.color >= 0 ? ` c${n.color % PALETTE}` : ''
    shape = `<circle class="body${color}" cx="${n.x}" cy="${cy}" r="${n.r}"/>`
  }
  const open = n.chat ? ` data-chat="${esc(n.chat.id)}" data-bot="${esc(n.chat.bot)}" tabindex="0" role="button" aria-label="${esc(n.tip)}"` : ''
  const pr = n.kind === 'pr' ? ` data-pr="${esc(taskId)}"` : ''
  return `<g class="node ${n.kind}"${open}${pr}>${tip}${ring}${shape}${lines}</g>`
}

/** Up caret while open (collapse), down caret while folded (expand), as in the PR Reviews panel. */
const caret = (open: boolean) =>
  `<svg class="caret" width="${CONTROL.icon}" height="${CONTROL.icon}" viewBox="0 0 14 14" aria-hidden="true"><path d="${open ? 'M3.5 8.5L7 5l3.5 3.5' : 'M3.5 5.5L7 9l3.5-3.5'}"/></svg>`

/** "MR Product Owner · needs you · waits on MR Code QA · 3 items · 6 messages · moved 4m ago". */
function metaLine(l: Lane): string {
  const t = l.task
  const at = l.nodes.find((n) => n.ring)
  // Named from the task's messages, so it reads the same when the chat is folded.
  const end = at ? t.flow.flatMap((m) => [m.from, m.to]).find((e) => e.key === waitsOn(t)) : undefined
  const where = !at ? '' : at.kind === 'pr' ? 'CI' : at.kind === 'review' ? 'review' : end ? (end.kind === 'worker' ? 'a worker' : end.bot ?? end.label) : at.line1 || at.line2
  const parts = [t.bot, t.askedBy ? `asked by ${t.askedBy}` : '', STATE_TEXT[l.state]]
  if (where && l.state !== 'done') parts.push(at!.key === (t.chat ? `chat:${t.chat.id}` : '') ? (l.state === 'you' ? 'in its chat' : '') : `waits on ${where}`)
  if (t.items.length > 1) parts.push(`${t.items.length} items`)
  const linked = t.members.length - 1
  if (linked > 0) parts.push(`${linked} linked chat${linked === 1 ? '' : 's'}`)
  if (t.flow.length) parts.push(`${t.flow.length} message${t.flow.length === 1 ? '' : 's'}`)
  parts.push(`moved ${l.head.age} ago`)
  return parts.filter(Boolean).join(' · ')
}

/** Folded: the lane in one line, "Home → Product Owner → Code QA → #2160 ✗". */
function summaryLine(l: Lane): string {
  return l.nodes
    .filter((n) => n.kind !== 'origin' && (!n.stage || n.pill || n.stage === 'done'))
    .map((n) => n.pill?.text ?? (n.stage ? n.line1 : n.kind === 'more' ? n.line1 : n.kind === 'worker' ? 'worker' : n.line1 || n.line2))
    .filter(Boolean)
    .join(' → ')
}

function laneSvg(l: Lane, width: number, now: number): string {
  const t = l.task
  const edges = l.edges
    .map((e) => {
      const kind = e.waitingSince !== null ? 'waiting' : e.recent ? 'recent' : 'plain'
      const marker = e.forward ? `marker-end="url(#arrow-${kind})"` : `marker-start="url(#arrow-${kind})"`
      const tip = `${e.count} message${e.count === 1 ? '' : 's'}, last ${ago(now - e.lastAt)} ago${e.waitingSince !== null ? `, unanswered for ${ago(now - e.waitingSince)}` : ''}`
      const pulse = e.recent ? `<circle class="pulse" r="2.5"><animateMotion dur="1.6s" repeatCount="indefinite" path="${e.path}"${e.forward ? '' : ' keyPoints="1;0" keyTimes="0;1" calcMode="linear"'}/></circle>` : ''
      const wait = e.waitingSince !== null ? `<text class="wait" x="${e.labelAt.x}" y="${e.labelAt.y}">⏳ ${esc(ago(now - e.waitingSince))}</text>` : ''
      return `<g class="edge ${kind}"><title>${esc(tip)}</title><path d="${e.path}" ${marker}/>${pulse}${wait}</g>`
    })
    .join('')
  const spine = `<path class="spine" d="${l.spine}"/>`
  const nodes = l.nodes.map((n) => nodeSvg(n, t.id)).join('')
  // The header is HTML above it: the SVG shows the lane's own rows only, at 1:1 scale.
  const y0 = l.top + SIZE.headH
  const h = l.height - SIZE.headH
  return `<svg class="graph" width="${width}" height="${h}" viewBox="0 ${y0} ${width} ${h}" role="img" aria-label="${esc(`Flow of ${l.head.key}`)}">${spine}${edges}${nodes}</svg>`
}

const rd = (n: number) => Math.round(n * 10) / 10

/** Bot colours in the palette (CSS classes c0..c7). */
export const PALETTE = 8

/** One card per lane: a caret that folds it, the key and title (opens its chat), a meta line, then its flow. */
export function renderLanes(g: Graph, now: number): string {
  const defs = `<svg class="defs" width="0" height="0" aria-hidden="true"><defs>${MARK('plain')}${MARK('recent')}${MARK('waiting')}</defs></svg>`
  const cards = g.lanes
    .map((l) => {
      const t = l.task
      const open = !l.collapsed
      const name = `${l.head.key ? `${l.head.key} ` : ''}${t.title}`
      const count = l.head.count > 1 ? ` <span class="count" title="${l.head.count} items in this chat">${l.head.count} items</span>` : ''
      return (
        `<section class="lane-card ${l.state}${open ? '' : ' collapsed'}" data-lane="${esc(t.id)}">` +
        `<div class="lane-top">` +
        `<button class="icon-btn" data-toggle="${esc(t.id)}" aria-expanded="${open}" aria-label="${esc(`${open ? 'Collapse' : 'Expand'} ${name}`)}" title="${open ? 'Collapse' : 'Expand'}">${caret(open)}</button>` +
        `<div class="lane-text" data-open-chat="${esc(t.id)}" data-task-head="${esc(t.id)}" role="button" tabindex="0" title="Open its chat">` +
        `<div class="lane-title"><span class="dot ${l.state}"></span>${l.head.key ? `<b>${esc(l.head.key)}</b> ` : ''}<span class="lane-name">${esc(t.title)}</span>${count}</div>` +
        `<div class="lane-meta">${esc(metaLine(l))}</div>` +
        (open ? '' : `<div class="lane-summary">${esc(summaryLine(l))}</div>`) +
        `</div></div>` +
        (open ? laneSvg(l, g.width, now) : '') +
        `</section>`
      )
    })
    .join('')
  const more = g.more ? `<button class="more-lanes" data-action="more">Show ${g.more} more</button>` : ''
  return `${defs}<div class="lanes">${cards}</div>${more}`
}

/** The bot colour legend and the compact row of bots with no open tasks. */
export function legendHtml(g: Graph): string {
  const bots = g.bots.map(([b, i]) => `<span><span class="dot c${i % PALETTE}"></span>${esc(b)}</span>`).join('')
  const idle = g.idle.length ? `<div class="idle" title="No chat of these bots moved in the window">No chats in this window: ${g.idle.map(esc).join(' · ')}</div>` : ''
  return `<div class="legend">${bots}</div>${idle}`
}

const STEP_MARK: Record<Step['state'], string> = { done: '✓', active: '●', blocked: '!', todo: '○', skipped: '–' }

export function stepsHtml(steps: Step[]): string {
  return `<span class="steps">${steps
    .map((s) => `<span class="step ${s.state}" title="${esc(`${s.label}: ${s.state}${s.detail ? ` · ${s.detail}` : ''}`)}">${STEP_MARK[s.state]}</span>`)
    .join('')}</span>`
}

/** Blocked kinds as short words; the owner's question is never spelled out. */
export function blockedWords(t: LaneRow): string {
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

/** A lane's key: Home, its Linear key, its item's number, or nothing. */
export const laneKey = (t: LaneRow) => (t.kind === 'home' ? 'Home' : t.linearKey ?? (t.number ? `#${t.number}` : ''))

/** The small hover card: key, title, steps, its items, what blocks it. */
export function cardHtml(t: LaneRow, state: ChipState): string {
  const why = blockedWords(t)
  const key = laneKey(t)
  const items = t.items.length > 1 ? `<div class="muted small">${t.items.map((i) => esc(`#${i.number} ${i.title}`)).join('<br>')}</div>` : ''
  return (
    `<div class="card-head"><span class="dot ${state}"></span>${key ? `<b>${esc(key)}</b> ` : ''}<span class="muted">${esc(t.bot)}</span></div>` +
    `<div class="card-title">${esc(t.title)}</div>${t.steps.length ? stepsHtml(t.steps) : ''}${items}` +
    (why ? `<div class="card-why">${esc(why)}</div>` : '') +
    `<div class="muted small">Click opens its chat</div>`
  )
}

/** The Details tab: one compact row per lane, with its open buttons. */
export function detailsHtml(tasks: { task: LaneRow; state: ChipState }[]): string {
  if (!tasks.length) return '<p class="muted empty">No chats match.</p>'
  return tasks
    .map(({ task: t, state }) => {
      const prs = t.prs
        .map((p) => `<button class="link" data-url="${esc(p.url)}" title="${esc(p.title)}">PR #${p.number}</button>`)
        .join('')
      const linear = t.linearUrl ? `<button class="link" data-url="${esc(t.linearUrl)}">Linear</button>` : ''
      const why = blockedWords(t)
      return (
        `<div class="row" data-task="${esc(t.id)}"><div class="row-main" data-open-chat="${esc(t.id)}" role="button" tabindex="0" title="Open its chat">` +
        `<span class="dot ${state}"></span>${laneKey(t) ? `<b>${esc(laneKey(t))}</b> ` : ''}<span class="row-title">${esc(t.title)}</span></div>` +
        `<div class="row-sub">${t.steps.length ? stepsHtml(t.steps) : ''}<span class="muted">${esc(t.bot)}${t.items.length > 1 ? ` · ${t.items.length} items` : ''}</span>${why ? `<span class="why">${esc(why)}</span>` : ''}</div>` +
        `<div class="row-actions"><button class="link" data-open-chat="${esc(t.id)}">Chat</button>${prs}${linear}</div></div>`
      )
    })
    .join('')
}
