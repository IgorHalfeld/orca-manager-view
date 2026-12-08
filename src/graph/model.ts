// Snapshot -> the flow diagram, laid out in real pixels for the panel's width (no viewBox stretch).
// One lane per task chat (and per Home chat, and per QA chat no lane claimed), needs-you first,
// then newest activity. A lane reads left to right: the bot's Home chat where its item started ->
// the lane's own chat -> the chats and workers it talked to or opened (validators, reviewers, its
// workers), the one that moved last first -> PR -> review -> merged (only when it has items).
// Edges are the lane's real messages between those nodes. Nodes are coloured by their bot; the node
// where the lane waits now has a ring in its state colour. Pure (no DOM): text width comes from
// `measure` (canvas in the panel, an estimate in tests).
import type { FlowEnd, LaneRow, Snapshot } from '../protocol'
import { nodeActivity } from '../domain/lanes'
import { BADGE, TYPE, type Font } from './tokens'

/** How far back a chat's activity keeps it on the diagram. */
export type WindowKey = '24h' | '7d' | '30d'
export const WINDOWS: Record<WindowKey, number> = { '24h': 24 * 3_600_000, '7d': 7 * 24 * 3_600_000, '30d': 30 * 24 * 3_600_000 }

export interface GraphFilters {
  bot: string
  onlyBlocked: boolean
  showClosed: boolean
  window: WindowKey
}

/** Lanes drawn before "show N more": the rest wait behind it, so a big Orca stays quick to draw. */
export const LANE_LIMIT = 20

/** One row per lane, folding what does not fit (default), or wrapping onto more rows. */
export type LaneLayout = 'row' | 'wrap'

export const DEFAULT_GRAPH_FILTERS: GraphFilters = { bot: '', onlyBlocked: false, showClosed: false, window: '7d' }

/**
 * you: waits for the owner; blocked: on a bot, a gate, CI or a review; running; waiting (its own
 * wait note, or planned); idle: a chat with nothing pending; done.
 */
export type ChipState = 'you' | 'blocked' | 'running' | 'waiting' | 'idle' | 'done'

/** Text width in px for one of the type tokens. */
export type Measure = (text: string, font: Font) => number

/** Close enough for the panel's sans font when no canvas is around (tests). */
export const estimate: Measure = (text, font) => text.length * font.px * (font.weight >= 600 ? 0.62 : font.weight >= 500 ? 0.6 : 0.56)

export const SIZE = {
  pad: 8,
  /** Header: chevron at pad, state dot at dotX, key at keyX. */
  dotX: 22,
  keyX: 32,
  headH: 20,
  chatR: 9,
  originR: 5,
  workerR: 7,
  dotR: 4,
  stageSlot: 50,
  /** Room for a 12px medium bot name ("Product Owner") under a node. */
  minSlot: 104,
  maxSlot: 170,
  laneGap: 14,
  /** Two label lines under a node (12px type, 16px lines) and the gap above them. */
  labelsH: 4 + TYPE.label.line + TYPE.small.line
}
/** The folded-chats marker: dot radius, spacing in a line, and between lines. */
export const FOLD = { r: 3.5, step: 11, line: 9 }
export const RECENT_MS = 3 * 60_000

const ACTIVE_WORKER = new Set(['working', 'running', 'ready', 'starting', 'pending'])

/** A slot in a lane: a chat, a worker, the folded chats, or a PR / review / merged stage. */
export interface LaneNode {
  key: string
  kind: 'origin' | 'chat' | 'worker' | 'other' | 'more' | 'pr' | 'review' | 'merged'
  x: number
  /** Its row (always 0 in one-row mode) and the y of that row's centre line. */
  row: number
  y: number
  /** Circle radius; 0 for a pill. For the folded chats, half the height of their dots. */
  r: number
  /** Half its width, where a straight edge stops. */
  hw: number
  /** Pill width and text, for an open PR or a stage under way. */
  pill: { w: number; text: string } | null
  /** Bot colour index into the palette (-1: none). */
  color: number
  /** For stages: done (green dot), todo (hollow dot), or under way. */
  stage: 'done' | 'todo' | 'active' | null
  /** The ring: where the task waits now, in its state colour. */
  ring: ChipState | null
  /** Two short lines under it, fitted to the slot. */
  line1: string
  line2: string
  tip: string
  /** Clicking a chat node opens it. */
  chat: { id: string; bot: string } | null
  /** The folded chats only: one dot per hidden chat, offset from (x, y), in its bot's colour. */
  dots: { dx: number; dy: number; color: number; worker: boolean; ring: ChipState | null }[] | null
}

export interface LaneEdge {
  from: number
  to: number
  count: number
  lastAt: number
  /** Direction of the newest message: true when it went from `from` to `to`. */
  forward: boolean
  recent: boolean
  /** The oldest question or handoff on this pair still unanswered. */
  waitingSince: number | null
  path: string
  /** Where its wait label goes. */
  labelAt: { x: number; y: number }
}

export interface Lane {
  task: LaneRow
  state: ChipState
  /** Folded to its header: no nodes or edges drawn. */
  collapsed: boolean
  /** Laid out in rows (wrap mode, or its folded chats were opened): nothing is folded. */
  wrapped: boolean
  rows: number
  /** Chats folded into the marker (0 when wrapped). */
  folded: number
  top: number
  height: number
  /** The first row's centre line. */
  cy: number
  /** The dotted spine through every row, as an SVG path. */
  spine: string
  head: { key: string; title: string; titleX: number; age: string; lastAt: number; count: number }
  nodes: LaneNode[]
  edges: LaneEdge[]
}

export interface Graph {
  width: number
  height: number
  lanes: Lane[]
  /** Lanes the filters keep but that wait behind "show N more". */
  more: number
  /** Bots drawn, as [name, colour index], for the legend. */
  bots: [string, number][]
  /** Bots with no chat in the window. */
  idle: string[]
  /** Distinct chats in the lanes the filters keep (folded and "show more" ones too), and per bot. */
  chats: number
  chatsByBot: Record<string, number>
  needsYou: number
  /** Lanes whose ring is on another chat or worker: a bot owes them an answer. */
  waitingOnBot: number
  running: number
  /** Lanes the filters keep. */
  shown: number
}

const ACTIVE_ASK_MS = 60 * 60_000

export function chipState(t: LaneRow): ChipState {
  if (!t.open) return 'done'
  if (t.items.length) {
    if (t.status === 'needs_you') return 'you'
    // A waiting item's own wait note is waiting, not blocked; anything else that blocks it is.
    if (t.blocked.some((b) => b.kind !== 'waiting')) return 'blocked'
    if (t.status === 'in_progress') return 'running'
    return 'waiting'
  }
  // A chat with no item: waiting on whoever owes it an answer, running while it moves or works on
  // a question it was asked, else idle.
  const at = waitsOn(t)
  if (at.startsWith('worker:')) return 'running'
  if (at !== ownKey(t)) return 'blocked'
  const own = memberKeys(t)
  const asked = t.flow.some((m) => m.answeredAt === null && own.has(m.to.key) && !own.has(m.from.key) && t.updatedAt - m.at < ACTIVE_ASK_MS)
  if (t.live || t.chatState === 'working' || asked) return 'running'
  return 'idle'
}

/** The lane's own chats: its chat and the QA chats it opened. */
const memberKeys = (t: LaneRow) => new Set([ownKey(t), ...t.members.map((m) => `chat:${m.id}`)])

/** Bots a lane involves: its own, the chats it opened, the ones it asked, the ones its messages reached. */
export function botsOf(t: LaneRow): Set<string> {
  const out = new Set([t.bot, ...t.members.map((m) => m.bot), ...t.validations.map((v) => v.bot)])
  for (const m of t.flow) for (const e of [m.from, m.to]) if (e.bot) out.add(e.bot)
  return out
}

/** Chats a lane draws: its members and every chat its messages reached. */
export function chatsOf(t: LaneRow): Map<string, string> {
  const out = new Map(t.members.map((m) => [m.id, m.bot] as [string, string]))
  if (t.origin) out.set(t.origin.id, t.bot)
  for (const m of t.flow) for (const e of [m.from, m.to]) if (e.kind === 'chat' && e.chatId && e.bot && !out.has(e.chatId)) out.set(e.chatId, e.bot)
  return out
}

/** Moved inside the window, or holds an open item (an item never drops off while open). */
const inWindow = (t: LaneRow, f: GraphFilters, now: number) => now - lastActivity(t) <= WINDOWS[f.window] || t.items.some((i) => i.open)

/**
 * Lanes the filters keep: in the window, open (or closed too), involving the bot, only blocked. A
 * Home lane with no item and no mail of its own is left out when another lane draws its chat.
 */
export function filterLanes(s: Snapshot, f: GraphFilters, now: number): LaneRow[] {
  const kept = s.lanes.filter(
    (t) =>
      inWindow(t, f, now) &&
      (t.open || f.showClosed) &&
      (!f.bot || botsOf(t).has(f.bot)) &&
      (!f.onlyBlocked || chipState(t) === 'you' || chipState(t) === 'blocked')
  )
  const drawn = new Set(kept.filter((t) => t.kind !== 'home').flatMap((t) => [...chatsOf(t).keys()]))
  return kept.filter((t) => !(t.kind === 'home' && !t.items.length && !t.flow.length && t.chat && drawn.has(t.chat.id)))
}

/** Needs-you first, then newest activity (ties: by id, so the order holds between redraws). */
export const laneSort = (a: LaneRow, b: LaneRow) =>
  Number(chipState(b) === 'you') - Number(chipState(a) === 'you') || lastActivity(b) - lastActivity(a) || a.id.localeCompare(b.id)

/** Whole words up to `max` characters; a single longer word is cut with an ellipsis. */
export function shortWords(text: string, max: number): string {
  const words = text.split(/\s+/).filter(Boolean)
  let out = ''
  for (const w of words) {
    const next = out ? `${out} ${w}` : w
    if (next.length > max) break
    out = next
  }
  if (out) return out.replace(/[,:;(\-–]+$/, '')
  return words[0] ? `${words[0].slice(0, max - 1)}…` : ''
}

/** Shortens `text` (whole words first, then characters) until it fits `width`. */
export function fit(text: string, width: number, font: Font, measure: Measure): string {
  if (measure(text, font) <= width) return text
  for (let max = text.length - 1; max > 1; max--) {
    const s = shortWords(text, max)
    const candidate = s.endsWith('…') ? s : `${s}…`
    if (measure(candidate, font) <= width) return candidate
  }
  return ''
}

/** A bot's name without the words many bots share ("MR Code QA" -> "Code QA") when space is short. */
const shortBot = (bot: string) => bot.replace(/^MR\s+/, '').replace(/\s+bot$/i, '')

export const lastActivity = (t: LaneRow) => Math.max(t.updatedAt, t.flow.length ? t.flow[t.flow.length - 1].at : 0)

const ownKey = (t: LaneRow) => (t.chat ? `chat:${t.chat.id}` : 'chat:')

/** The node a task waits on now: the owner (its chat), a pending ask's target, CI, a review, a running worker, else its chat. */
export function waitsOn(t: LaneRow): string {
  const own = ownKey(t)
  if (!t.open) return 'merged'
  if (t.status === 'needs_you') return own
  const busy = (key: string) => t.workers.some((w) => `worker:${w.ref}` === key && ACTIVE_WORKER.has(w.state))
  const pending = t.flow
    .filter((m) => m.answeredAt === null && m.to.key !== own && m.to.kind !== 'other' && (m.to.kind !== 'worker' || busy(m.to.key)))
    .sort((a, b) => a.at - b.at)[0]
  if (pending) return pending.to.key
  const step = (k: string) => t.steps.find((s) => s.key === k)?.state
  if (step('checks') === 'blocked' || step('checks') === 'active') return 'pr'
  if (step('review') === 'blocked' || step('review') === 'active') return 'review'
  const worker = t.workers.find((w) => ACTIVE_WORKER.has(w.state))
  if (worker) return `worker:${worker.ref}`
  return own
}

/** Ring colour at the waiting node: red needs the owner, amber on a bot or CI, blue running, green done. */
function ringState(t: LaneRow, at: string): ChipState | null {
  const s = chipState(t)
  if (s === 'idle') return null
  if (s === 'you' || s === 'done') return s
  if (at.startsWith('worker:')) return 'running'
  if (at !== ownKey(t)) return 'blocked'
  return s
}

const CHECK_MARK: Record<string, string> = { success: '✓', failure: '✗', pending: '…', neutral: '✓' }

function prPill(t: LaneRow): string | null {
  const live = t.prs.filter((p) => p.state === 'open' || p.state === 'draft')
  const pr = live[0] ?? t.prs.find((p) => p.state === 'merged') ?? null
  if (!pr) return null
  const mark = pr.checks ? ` ${CHECK_MARK[pr.checks] ?? ''}` : ''
  return `#${pr.number}${mark}${live.length > 1 ? ` +${live.length - 1}` : ''}`
}

function prTip(t: LaneRow): string {
  if (!t.prs.length) return 'No PR yet'
  return t.prs
    .map((p) => `PR #${p.number} ${p.state}${p.checks ? `, checks ${p.checks}` : ''}${p.review ? `, ${p.review.toLowerCase().replace(/_/g, ' ')}` : ''}`)
    .join('\n')
}

interface Slot {
  key: string
  kind: LaneNode['kind']
  end: FlowEnd | null
}

/** Lays out one task's lane at `top`. */
export function layoutLane(t: LaneRow, top: number, width: number, now: number, colorOf: (bot: string | null) => number, measure: Measure, wrap = false): Lane {
  const own = ownKey(t)
  const at = waitsOn(t)
  const state = chipState(t)

  // Chat and worker slots after the origin and the task's chat (ordered by activity below).
  const ends = new Map<string, FlowEnd>()
  for (const m of t.flow) for (const e of [m.from, m.to]) if (!ends.has(e.key)) ends.set(e.key, e)
  const originKey = t.origin ? `chat:${t.origin.id}` : null
  const people: Slot[] = []
  if (originKey) people.push({ key: originKey, kind: 'origin', end: ends.get(originKey) ?? null })
  people.push({ key: own, kind: 'chat', end: ends.get(own) ?? null })
  for (const [key, e] of ends) {
    if (key === own || key === originKey) continue
    // Orca's own item updates are not part of the flow.
    if (e.kind === 'other' && !e.bot) continue
    people.push({ key, kind: e.kind === 'worker' ? 'worker' : e.kind === 'other' ? 'other' : 'chat', end: e })
  }
  // The QA and review chats it opened, with no message in the inbox, in the order they moved.
  for (const m of t.members) {
    const key = `chat:${m.id}`
    if (key !== own && !people.some((p) => p.key === key)) {
      people.push({ key, kind: 'chat', end: { key, kind: 'chat', bot: m.bot, label: m.title, chatId: m.id, home: m.home } })
    }
  }
  // Running workers of the task with no message yet still show.
  for (const w of t.workers) {
    const key = `worker:${w.ref}`
    if (ACTIVE_WORKER.has(w.state) && !people.some((p) => p.key === key)) {
      people.push({ key, kind: 'worker', end: { key, kind: 'worker', bot: t.bot, label: w.title, chatId: null, home: false } })
    }
  }
  // After the origin and the task's chat: newest activity first, so the chats that moved last sit
  // next to it (short arcs) and the stalest fold first. Ties keep first-contact order.
  const moved = nodeActivity(t)
  const fixed = people.findIndex((p) => p.key === own) + 1
  people.splice(fixed, people.length - fixed, ...people.slice(fixed).sort((a, b) => (moved.get(b.key) ?? 0) - (moved.get(a.key) ?? 0)))

  // Stages: PR (a pill while open), review (a pill while under way), merged; the rest are small dots.
  const step = (k: string) => t.steps.find((s) => s.key === k)?.state ?? 'todo'
  const merged = step('merged') === 'done'
  const pill = prPill(t)
  const prActive = pill !== null && !merged
  const reviewActive = step('review') === 'active' || step('review') === 'blocked'
  const pillW = (text: string) => Math.ceil(measure(text, TYPE.badge)) + BADGE.padX * 2
  // A chat with no item has no PR to follow: no stages.
  const stages: { kind: 'pr' | 'review' | 'merged'; pill: string | null; stage: 'done' | 'todo' | 'active'; tip: string; label: string }[] = !t.items.length && !t.prs.length ? [] : [
    { kind: 'pr', pill: prActive ? pill : null, stage: prActive ? 'active' : step('pr') === 'done' || merged ? 'done' : 'todo', tip: prTip(t), label: 'PR' },
    {
      kind: 'review',
      pill: reviewActive ? (step('review') === 'blocked' ? 'changes' : 'review') : null,
      stage: reviewActive ? 'active' : step('review') === 'done' ? 'done' : 'todo',
      tip: `Review: ${t.steps.find((s) => s.key === 'review')?.detail || step('review')}`,
      label: 'review'
    },
    { kind: 'merged', pill: null, stage: merged ? 'done' : 'todo', tip: merged ? 'Merged' : 'Not merged', label: 'merged' }
  ]
  const stageW = stages.map((s) => (s.pill ? Math.max(SIZE.stageSlot, pillW(s.pill) + 8) : SIZE.stageSlot))
  const inner = width - SIZE.pad * 2
  const room = inner - stageW.reduce((a, b) => a + b, 0)

  // The Home chat where it started is a finished step: a small dot in a narrow slot. The task's
  // own chat always shows. In one row, the chats after it fill the slots that fit and the rest fold
  // into a marker of coloured dots, one per folded chat (their edges go to it). In wrap mode
  // nothing folds: the lane continues on the next row.
  const narrow = people[0]?.kind === 'origin' ? SIZE.stageSlot : 0
  const lead = people.slice(0, narrow ? 2 : 1)
  const rest = people.slice(lead.length)
  let shown = people
  let hidden: Slot[] = []
  const chatSlots = Math.max(2, Math.floor((room - narrow) / SIZE.minSlot))
  // Wrap mode keeps one row whenever one-row mode folds nothing and its slots stay near minSlot,
  // so the two read the same there.
  // One-row mode folds only two or more chats: a lone extra chat takes the marker's slot.
  const needsRows = rest.length - (chatSlots - 2) >= 2 || (room - narrow) / (people.length - (narrow ? 1 : 0)) < SIZE.minSlot * 0.8
  if (!wrap && rest.length - (chatSlots - 2) >= 2) {
    shown = [...lead, ...rest.slice(0, chatSlots - 2)]
    hidden = rest.slice(chatSlots - 2)
  }

  // The lane's items in reading order, packed into rows. Chat slots stretch to fill a row (up to
  // maxSlot); the origin and the stages keep their width.
  type Item = { flex: boolean; w: number; person?: Slot; more?: true; stage?: number }
  const items: Item[] = [
    ...shown.map((p) => ({ flex: p.kind !== 'origin', w: p.kind === 'origin' ? narrow : SIZE.minSlot, person: p })),
    ...(hidden.length ? [{ flex: true, w: SIZE.minSlot, more: true as const }] : []),
    ...stages.map((_, i) => ({ flex: false, w: stageW[i], stage: i }))
  ]
  const rows: Item[][] = [[]]
  let used = 0
  // PR, review and merged move to a new row together, so a stage is never left alone on a row.
  const stagesW = stageW.reduce((a, b) => a + b, 0)
  for (const it of items) {
    const w = it.stage === 0 && stagesW <= inner ? stagesW : it.stage !== undefined && it.stage > 0 && stagesW <= inner ? 0 : it.w
    if (wrap && needsRows && used + w > inner + 0.5 && rows[rows.length - 1].length) {
      rows.push([])
      used = 0
    }
    rows[rows.length - 1].push(it)
    used += it.w
  }

  const nodes: LaneNode[] = []
  const rowSlots: number[] = []
  rows.forEach((row, r) => {
    const fixed = row.filter((it) => !it.flex).reduce((a, it) => a + it.w, 0)
    const flexN = row.filter((it) => it.flex).length
    // Below minSlot only when the panel is too narrow for even the task chat and the marker; labels still fit (fit()).
    let slot = flexN ? Math.min(SIZE.maxSlot, (inner - fixed) / flexN) : SIZE.minSlot
    // A short last row keeps the slots of the rows above, so columns line up.
    if (r > 0 && r === rows.length - 1 && rowSlots[r - 1]) slot = Math.min(slot, rowSlots[r - 1])
    rowSlots.push(flexN ? slot : 0)
    let x = SIZE.pad
    for (const it of row) {
      const w = it.flex ? slot : it.w
      const node = it.person ? personNode(it.person, w) : it.more ? moreNode(w) : stageNode(it.stage!, w)
      nodes.push({ ...node, x: x + w / 2, row: r })
      x += w
    }
  })

  function personNode(p: Slot, w: number): Omit<LaneNode, 'x' | 'row'> {
    const e = p.end
    const isOwn = p.key === own
    // A worker no item links is still this task's: its bot's.
    const bot = e?.bot ?? (isOwn || p.kind === 'origin' || p.kind === 'worker' ? t.bot : null)
    const workerLabel = e?.label && e.label !== 'worker' ? `worker: ${e.label}` : 'worker'
    const label2 = p.kind === 'origin' ? 'Home' : isOwn ? (t.chat?.home ? 'Home' : t.kind === 'qa' ? 'QA chat' : 'task chat') : p.kind === 'worker' ? workerLabel : e?.label ?? ''
    const chatId = p.kind === 'origin' ? t.origin!.id : isOwn ? t.chat?.id ?? null : e?.chatId ?? null
    const name = bot ?? e?.label ?? 'unknown'
    const textW = w - 6
    const r = p.kind === 'origin' ? SIZE.originR : p.kind === 'worker' || p.kind === 'other' ? SIZE.workerR : SIZE.chatR
    return {
      key: p.key,
      kind: p.kind,
      y: 0,
      r,
      hw: r,
      pill: null,
      color: colorOf(bot),
      stage: null,
      ring: p.key === at ? ringState(t, at) : null,
      line1: p.kind === 'origin' ? '' : measure(name, TYPE.label) <= textW ? name : fit(shortBot(name), textW, TYPE.label, measure),
      line2: fit(label2, textW, TYPE.small, measure),
      tip: p.kind === 'origin' ? `Started in ${name} · Home${chatId ? '\nClick to open this chat' : ''}` : `${name} · ${label2}${chatId && bot ? '\nClick to open this chat' : ''}`,
      chat: chatId && bot ? { id: chatId, bot } : null,
      dots: null
    }
  }

  /** The folded chats: one dot per chat in its bot's colour (a worker hollow), in rows of up to 6. */
  function moreNode(w: number): Omit<LaneNode, 'x' | 'row'> {
    const perRow = Math.max(1, Math.min(6, Math.floor((w - 12) / FOLD.step)))
    const drawn = hidden.slice(0, perRow * 3)
    const lines = Math.ceil(drawn.length / perRow)
    const dots = drawn.map((p, i) => {
      const line = Math.floor(i / perRow)
      const inLine = Math.min(perRow, drawn.length - line * perRow)
      const bot = p.end?.bot ?? (p.kind === 'worker' ? t.bot : null)
      return {
        dx: rd((i - line * perRow - (inLine - 1) / 2) * FOLD.step),
        dy: rd((line - (lines - 1) / 2) * FOLD.line),
        color: colorOf(bot),
        worker: p.kind === 'worker',
        ring: p.key === at ? ringState(t, at) : null
      }
    })
    const name = (p: Slot) => p.end?.bot ?? (p.kind === 'worker' ? t.bot : p.end?.label ?? 'unknown')
    const bots = [...new Set(hidden.map(name))]
    const workers = hidden.filter((p) => p.kind === 'worker').length
    const noun =
      workers === hidden.length ? (hidden.length === 1 ? 'worker' : 'workers') : !workers && bots.length === hidden.length ? (hidden.length === 1 ? 'bot' : 'bots') : hidden.length === 1 ? 'chat' : 'chats'
    const ringed = hidden.some((p) => p.key === at)
    return {
      key: 'more',
      kind: 'more',
      y: 0,
      r: (lines - 1) * FOLD.line * 0.5 + FOLD.r + 1,
      hw: (Math.min(perRow, drawn.length) - 1) * FOLD.step * 0.5 + FOLD.r + 1,
      pill: null,
      color: -1,
      stage: null,
      ring: ringed ? ringState(t, at) : null,
      // "+2 bots" over the bots' names; in a narrow slot, "+2" over "bots" (the names are in the tooltip).
      ...(measure(`+${hidden.length} ${noun}`, TYPE.label) <= w - 6
        ? { line1: `+${hidden.length} ${noun}`, line2: fit(bots.map(shortBot).join(', '), w - 6, TYPE.small, measure) }
        : { line1: `+${hidden.length}`, line2: fit(noun, w - 6, TYPE.small, measure) }),
      tip: `${hidden.length} more ${noun} folded here:\n${hidden.map((p) => `${name(p)} · ${p.kind === 'worker' ? 'worker' : p.end?.label ?? ''}`).join('\n')}\nClick to show them all (this lane wraps)`,
      chat: null,
      dots
    }
  }

  function stageNode(i: number, w: number): Omit<LaneNode, 'x' | 'row'> {
    const s = stages[i]
    const r = s.pill ? 0 : SIZE.dotR
    return {
      key: s.kind,
      kind: s.kind,
      y: 0,
      r,
      hw: s.pill ? pillW(s.pill) / 2 : r,
      pill: s.pill ? { w: pillW(s.pill), text: s.pill } : null,
      color: -1,
      stage: s.stage,
      ring: at === s.kind ? (state === 'done' ? 'done' : 'blocked') : null,
      line1: s.pill ? '' : s.label,
      line2: '',
      tip: s.tip,
      chat: null,
      dots: null
    }
  }

  // Edges: one per pair of nodes, from the task's messages.
  const moreIndex = nodes.findIndex((nd) => nd.kind === 'more')
  const indexOf = (key: string) => {
    const i = nodes.findIndex((nd) => nd.key === key)
    return i >= 0 ? i : hidden.some((p) => p.key === key) ? moreIndex : -1
  }
  const pairs = new Map<string, { a: number; b: number; count: number; lastAt: number; forward: boolean; waitingSince: number | null }>()
  for (const m of t.flow) {
    const i = indexOf(m.from.key)
    const j = indexOf(m.to.key)
    if (i < 0 || j < 0 || i === j) continue
    const a = Math.min(i, j)
    const b = Math.max(i, j)
    const p = pairs.get(`${a}-${b}`) ?? { a, b, count: 0, lastAt: 0, forward: true, waitingSince: null }
    p.count++
    if (m.at >= p.lastAt) {
      p.lastAt = m.at
      p.forward = i < j
    }
    if (m.answeredAt === null && t.open) p.waitingSince = p.waitingSince === null ? m.at : Math.min(p.waitingSince, m.at)
    pairs.set(`${a}-${b}`, p)
  }
  const list = [...pairs.values()].sort((p, q) => q.b - q.a - (p.b - p.a))

  // Rows: each has room above it for its tallest arc (and a wait label); between rows, a gap where
  // the connector runs from the end of one row back to the start of the next.
  const rowCount = rows.length
  const rowOf = (i: number) => nodes[i].row
  const firstIn = (r: number) => nodes.findIndex((n) => n.row === r)
  const lastIn = (r: number) => nodes.length - 1 - [...nodes].reverse().findIndex((n) => n.row === r)
  const arcH = (span: number) => 10 + 8 * Math.min(3, span - 1)
  const exitH = (a: number) => arcH(Math.min(4, lastIn(rowOf(a)) - a + 1))
  const entryH = (b: number) => arcH(Math.min(4, b - firstIn(rowOf(b)) + 1))
  const rise = new Array<number>(rowCount).fill(0)
  const rowLabel = new Array<boolean>(rowCount).fill(false)
  const gapLabels: (typeof list)[] = Array.from({ length: rowCount }, () => [])
  for (const p of list) {
    const ra = rowOf(p.a)
    const rb = rowOf(p.b)
    if (ra === rb) {
      if (p.b - p.a > 1) rise[ra] = Math.max(rise[ra], arcH(p.b - p.a))
      if (p.waitingSince !== null) rowLabel[ra] = true
      continue
    }
    if (p.b - p.a > 1) {
      rise[ra] = Math.max(rise[ra], exitH(p.a))
      rise[rb] = Math.max(rise[rb], entryH(p.b))
    }
    if (p.waitingSince !== null) gapLabels[ra].push(p)
  }
  const cys: number[] = []
  const gapYs: number[] = []
  let rowTop = top + SIZE.headH
  let bottom = rowTop
  for (let r = 0; r < rowCount; r++) {
    const arcSpace = Math.max(6, Math.ceil(rise[r] * 0.75) + (rowLabel[r] ? 18 : 4))
    const cy = rowTop + arcSpace + SIZE.chatR
    cys.push(cy)
    bottom = cy + SIZE.chatR + SIZE.labelsH
    if (r < rowCount - 1) {
      const gapY = bottom + (gapLabels[r].length ? 18 : 8)
      gapYs.push(gapY)
      rowTop = gapY + 2
    }
  }
  for (const n of nodes) n.y = cys[n.row]

  const side = (nd: LaneNode, toward: 1 | -1) => nd.x + toward * (nd.hw + 3)
  const topOf = (nd: LaneNode) => nd.y - (nd.pill ? BADGE.h / 2 : nd.r) - 1
  // The connector's turn: right along row ra to the margin, down to the gap, left across it, down the
  // left margin to row rb, and right to `toX`.
  const xR = width - 3
  const xL = 3
  const k = 6
  const turnDown = (y: number, gapY: number) => `H${rd(xR - k)} Q${rd(xR)} ${rd(y)} ${rd(xR)} ${rd(y + k)} V${rd(gapY - k)} Q${rd(xR)} ${rd(gapY)} ${rd(xR - k)} ${rd(gapY)} H${rd(xL + k)} Q${rd(xL)} ${rd(gapY)} ${rd(xL)} ${rd(gapY + k)}`
  const turnIn = (y: number, toX: number) => `V${rd(y - k)} Q${rd(xL)} ${rd(y)} ${rd(xL + k)} ${rd(y)} H${rd(toX)}`

  const edges: LaneEdge[] = list.map((p) => {
    const A = nodes[p.a]
    const B = nodes[p.b]
    const ra = A.row
    const rb = B.row
    let path: string
    let labelAt: { x: number; y: number }
    if (ra !== rb) {
      // Across rows, the edge follows the connector; its wait label sits in the gap under row ra.
      const gapY = gapYs[ra]
      const spread = gapLabels[ra]
      const i = Math.max(0, spread.indexOf(p))
      labelAt = { x: rd(xL + ((xR - xL) * (i + 1)) / (spread.length + 1)), y: rd(gapY - 4) }
      if (p.b - p.a === 1) {
        path = `M${rd(side(A, 1))} ${rd(A.y)} ${turnDown(A.y, gapY)} ${turnIn(B.y, side(B, -1))}`
      } else {
        const ya = topOf(A)
        const yb = topOf(B)
        const ha = exitH(p.a)
        const hb = entryH(p.b)
        path =
          `M${rd(A.x)} ${rd(ya)} C${rd(A.x)} ${rd(ya - ha)} ${rd(xR)} ${rd(ya - ha)} ${rd(xR)} ${rd(ya)} V${rd(gapY - k)} Q${rd(xR)} ${rd(gapY)} ${rd(xR - k)} ${rd(gapY)} H${rd(xL + k)} Q${rd(xL)} ${rd(gapY)} ${rd(xL)} ${rd(gapY + k)} ` +
          `V${rd(yb)} C${rd(xL)} ${rd(yb - hb)} ${rd(B.x)} ${rd(yb - hb)} ${rd(B.x)} ${rd(yb)}`
      }
    } else if (p.b - p.a === 1) {
      const x1 = side(A, 1)
      const x2 = side(B, -1)
      path = `M${rd(x1)} ${rd(A.y)} L${rd(x2)} ${rd(A.y)}`
      labelAt = { x: rd((x1 + x2) / 2), y: rd(A.y - 5) }
    } else {
      const h = arcH(p.b - p.a)
      const ya = topOf(A)
      const yb = topOf(B)
      path = `M${rd(A.x)} ${rd(ya)} C${rd(A.x)} ${rd(ya - h)} ${rd(B.x)} ${rd(yb - h)} ${rd(B.x)} ${rd(yb)}`
      labelAt = { x: rd((A.x + B.x) / 2), y: rd(Math.min(ya, yb) - h * 0.75 - 4) }
    }
    return { from: p.a, to: p.b, count: p.count, lastAt: p.lastAt, forward: p.forward, recent: now - p.lastAt <= RECENT_MS, waitingSince: p.waitingSince, path, labelAt }
  })

  // The dotted spine through every row, turning at the ends like the edges do.
  let spine = ''
  for (let r = 0; r < rowCount; r++) {
    const first = nodes[firstIn(r)]
    const last = nodes[lastIn(r)]
    spine += r === 0 ? `M${rd(first.x)} ${rd(cys[0])} H${rd(last.x)}` : ` ${turnDown(cys[r - 1], gapYs[r - 1])} ${turnIn(cys[r], first.x)} H${rd(last.x)}`
  }

  const key = t.kind === 'home' ? 'Home' : t.linearKey ?? (t.number ? `#${t.number}` : '')
  const lastAt = lastActivity(t)
  const age = ago(now - lastAt)
  const titleX = SIZE.keyX + (key ? measure(key, TYPE.heading) + 6 : 0)
  const titleRoom = width - SIZE.pad - measure(age, TYPE.small) - 10 - titleX
  return {
    task: t,
    state,
    collapsed: false,
    wrapped: wrap,
    rows: rowCount,
    folded: hidden.length,
    top,
    height: bottom - top,
    cy: cys[0],
    spine,
    head: { key, title: fit(t.title, titleRoom, TYPE.body, measure), titleX: rd(titleX), age, lastAt, count: t.items.length },
    nodes: nodes.map((nd) => ({ ...nd, x: rd(nd.x) })),
    edges
  }
}

/**
 * `collapsed`: lane ids folded to their header. `wrap`: every lane wraps (true) or only these ids.
 * `limit`: lanes laid out; the rest are counted in `more`.
 */
export function buildGraph(
  s: Snapshot,
  f: GraphFilters,
  now: number,
  width: number,
  measure: Measure = estimate,
  collapsed: ReadonlySet<string> = new Set(),
  wrap: boolean | ReadonlySet<string> = false,
  limit = Infinity
): Graph {
  const kept = filterLanes(s, f, now).sort(laneSort)
  // Colours follow the bot list, so a bot keeps its colour between redraws.
  const names = s.bots.map((b) => b.name)
  const colorOf = (bot: string | null) => (bot === null ? -1 : names.indexOf(bot))
  const lanes: Lane[] = []
  let y = SIZE.pad
  for (const t of kept.slice(0, limit)) {
    const lane = layoutLane(t, y, width, now, colorOf, measure, wrap === true || (wrap !== false && wrap.has(t.id)))
    if (collapsed.has(t.id)) Object.assign(lane, { collapsed: true, height: SIZE.headH })
    lanes.push(lane)
    y += lane.height + SIZE.laneGap
  }
  const chats = new Map<string, string>()
  for (const t of kept) for (const [id, bot] of chatsOf(t)) chats.set(id, bot)
  const chatsByBot: Record<string, number> = {}
  for (const bot of chats.values()) chatsByBot[bot] = (chatsByBot[bot] ?? 0) + 1
  const involved = new Set(kept.flatMap((t) => [...botsOf(t)]))
  const idle = names.filter((b) => !involved.has(b) && (!f.bot || f.bot === b))
  const drawn = new Set(lanes.filter((l) => !l.collapsed).flatMap((l) => l.nodes.flatMap((n) => [n.color, ...(n.dots ?? []).map((d) => d.color)])))
  const states = kept.map((t) => chipState(t))
  return {
    width,
    height: Math.max(y - SIZE.laneGap + SIZE.pad, SIZE.pad * 2),
    lanes,
    more: Math.max(0, kept.length - lanes.length),
    bots: names.map((b, i) => [b, i] as [string, number]).filter(([, i]) => drawn.has(i)),
    idle,
    chats: chats.size,
    chatsByBot,
    needsYou: states.filter((x) => x === 'you').length,
    waitingOnBot: kept.filter((t, i) => states[i] === 'blocked' && /^(chat|worker):/.test(waitsOn(t)) && waitsOn(t) !== ownKey(t)).length,
    running: states.filter((x) => x === 'running').length,
    shown: kept.length
  }
}

const rd = (n: number) => Math.round(n * 10) / 10

export function ago(ms: number): string {
  const m = Math.max(0, Math.round(ms / 60_000))
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  return h < 48 ? `${h}h` : `${Math.floor(h / 24)}d`
}
