// The diagram and the Details list as HTML strings. Pure, so Node tests can read what is drawn.
// The question a task asks its owner is never drawn: "needs you" is a marker that opens the chat.
import type { Step, TaskRow } from '../protocol'
import { ago, SIZE, type ChipState, type Graph, type Lane, type LaneNode } from './model'

export const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

export const STATE_TEXT: Record<ChipState, string> = {
  you: 'needs you',
  blocked: 'blocked',
  running: 'running',
  waiting: 'waiting',
  done: 'done'
}

const MARK = (cls: string) =>
  `<marker id="arrow-${cls}" class="arrow ${cls}" viewBox="0 0 6 6" refX="5" refY="3" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 0L6 3L0 6z"/></marker>`

function nodeSvg(n: LaneNode, cy: number, taskId: string): string {
  const tip = `<title>${esc(n.tip)}</title>`
  const ring = n.ring ? (n.pill ? '' : `<circle class="ring ${n.ring}" cx="${n.x}" cy="${cy}" r="${n.r + 4}"/>`) : ''
  const lines =
    (n.line1 ? `<text class="l1${n.stage ? ' stage' : ''}" x="${n.x}" y="${cy + SIZE.chatR + 12}">${esc(n.line1)}</text>` : '') +
    (n.line2 ? `<text class="l2" x="${n.x}" y="${cy + SIZE.chatR + 24}">${esc(n.line2)}</text>` : '')
  let shape: string
  if (n.pill) {
    const h = SIZE.pillH
    const cls = n.ring ? n.ring : 'plain'
    shape =
      `<rect class="pill ${cls}" x="${n.x - n.pill.w / 2}" y="${cy - h / 2}" width="${n.pill.w}" height="${h}" rx="${h / 2}"/>` +
      `<text class="pill-text ${cls}" x="${n.x}" y="${cy + 3.5}">${esc(n.pill.text)}</text>`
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

function laneSvg(l: Lane, width: number, now: number): string {
  const t = l.task
  const y = l.top
  const fold = l.collapsed ? 'Expand' : 'Collapse'
  // The chevron folds the lane; the rest of the header opens the task's chat.
  const toggle =
    `<g class="toggle" data-toggle="${esc(t.id)}" tabindex="0" role="button" aria-expanded="${!l.collapsed}" aria-label="${esc(`${fold} ${l.head.key}`)}"><title>${fold}</title>` +
    `<rect class="hit" x="0" y="${y}" width="${SIZE.dotX - 5}" height="${SIZE.headH - 2}"/>` +
    `<path class="chevron" d="${l.collapsed ? `M${SIZE.pad} ${y + 5} L${SIZE.pad + 4} ${y + 9} L${SIZE.pad} ${y + 13}` : `M${SIZE.pad - 2} ${y + 7} L${SIZE.pad + 2} ${y + 11} L${SIZE.pad + 6} ${y + 7}`}"/></g>`
  const head =
    `<g class="lane-head" data-task="${esc(t.id)}" tabindex="0" role="button" aria-label="${esc(`${l.head.key} ${t.title}: ${STATE_TEXT[l.state]}, click to open its chat`)}">` +
    `<title>${esc(`${l.head.key} · ${t.title}\n${t.bot} · ${STATE_TEXT[l.state]} · click to open its chat`)}</title>` +
    `<rect class="hit" x="${SIZE.dotX - 5}" y="${y}" width="${width - SIZE.dotX + 5}" height="${SIZE.headH - 2}"/>` +
    `<circle class="state ${l.state}" cx="${SIZE.dotX}" cy="${y + 9}" r="4"/>` +
    `<text class="key" x="${SIZE.keyX}" y="${y + 13}">${esc(l.head.key)}</text>` +
    `<text class="title" x="${l.head.titleX}" y="${y + 13}">${esc(l.head.title)}</text>` +
    `<text class="age" x="${width - SIZE.pad}" y="${y + 13}">${esc(l.head.age)}</text></g>`
  const rule = y > SIZE.pad ? `<line class="rule" x1="0" y1="${y - SIZE.laneGap / 2}" x2="${width}" y2="${y - SIZE.laneGap / 2}"/>` : ''
  if (l.collapsed) return `<g class="lane collapsed ${l.state}" data-lane="${esc(t.id)}">${rule}${toggle}${head}</g>`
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
  const first = l.nodes[0]
  const last = l.nodes[l.nodes.length - 1]
  const spine = `<line class="spine" x1="${first.x}" y1="${l.cy}" x2="${last.x}" y2="${l.cy}"/>`
  const nodes = l.nodes.map((n) => nodeSvg(n, l.cy, t.id)).join('')
  return `<g class="lane ${l.state}" data-lane="${esc(t.id)}">${rule}${toggle}${head}${spine}${edges}${nodes}</g>`
}

/** Bot colours in the palette (CSS classes c0..c7). */
export const PALETTE = 8

export function renderSvg(g: Graph, now: number): string {
  const defs = `<defs>${MARK('plain')}${MARK('recent')}${MARK('waiting')}</defs>`
  return `<svg class="graph" width="${g.width}" height="${g.height}" viewBox="0 0 ${g.width} ${g.height}" role="img" aria-label="Each task's flow between chats and workers">${defs}${g.lanes.map((l) => laneSvg(l, g.width, now)).join('')}</svg>`
}

/** The bot colour legend and the compact row of bots with no open tasks. */
export function legendHtml(g: Graph): string {
  const bots = g.bots.map(([b, i]) => `<span><span class="dot c${i % PALETTE}"></span>${esc(b)}</span>`).join('')
  const idle = g.idle.length ? `<div class="idle" title="No open tasks and no messages on open tasks">No open tasks: ${g.idle.map(esc).join(' · ')}</div>` : ''
  return `<div class="legend">${bots}</div>${idle}`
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
