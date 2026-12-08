// Snapshot -> the diagram: bot nodes in two columns, worker satellites, task chips on whoever
// holds the task, and message edges. Pure (no DOM), so it runs in Node tests. README "Diagram".
import type { FeedEntry, Snapshot, TaskRow } from '../protocol'

export interface GraphFilters {
  bot: string
  onlyBlocked: boolean
  showClosed: boolean
}

export const DEFAULT_GRAPH_FILTERS: GraphFilters = { bot: '', onlyBlocked: false, showClosed: false }

/** you: waits for the owner; blocked: stuck on something other than its own wait note; running (in progress); waiting (waiting or planned); done. */
export type ChipState = 'you' | 'blocked' | 'running' | 'waiting' | 'done'

export interface GraphNode {
  id: string
  kind: 'bot' | 'worker'
  label: string
  x: number
  y: number
  r: number
  /** The bot a worker belongs to. */
  bot: string
  side: 'left' | 'right'
  /** No chip and no edge: drawn faint. */
  quiet: boolean
}

export interface Chip {
  taskId: string
  node: string
  label: string
  state: ChipState
  /** Only a handful of chips carry a label; the rest are dots. */
  labeled: boolean
  x: number
  y: number
  task: TaskRow
}

export interface Edge {
  id: string
  from: string
  to: string
  count: number
  lastAt: number
  /** A message in the last RECENT_MS: drawn moving. */
  recent: boolean
  /** The oldest unanswered question or handoff on this edge, or null: drawn dashed with its age. */
  waitingSince: number | null
  path: string
  mid: { x: number; y: number }
}

export interface Graph {
  width: number
  height: number
  nodes: GraphNode[]
  chips: Chip[]
  /** Chips that did not fit under their node, by node id. */
  overflow: Record<string, number>
  edges: Edge[]
  needsYou: number
  blocked: number
}

export const WIDTH = 340
export const LEFT_X = 78
export const RIGHT_X = 262
export const ROW_H = 118
export const TOP = 46
export const BOT_R = 20
export const WORKER_R = 8
export const MAX_LABELS = 6
export const CHIPS_PER_NODE = 6
export const RECENT_MS = 3 * 60_000
/** Edges only for messages this recent. */
export const EDGE_WINDOW_MS = 6 * 60 * 60_000
export const MAX_WORKERS = 4

const ACTIVE_WORKER = new Set(['working', 'running', 'ready', 'starting', 'pending'])

export function chipState(t: TaskRow): ChipState {
  if (!t.open) return 'done'
  if (t.status === 'needs_you') return 'you'
  // A waiting item's own wait note is waiting, not blocked; anything else that blocks it is.
  if (t.blocked.some((b) => b.kind !== 'waiting')) return 'blocked'
  if (t.status === 'in_progress') return 'running'
  return 'waiting'
}

const STATE_RANK: Record<ChipState, number> = { you: 0, blocked: 1, running: 2, waiting: 3, done: 4 }

/** Tasks the filters keep: open (or closed too), of the bot or validated by it, only blocked. */
export function filterTasks(s: Snapshot, f: GraphFilters): TaskRow[] {
  return s.tasks.filter(
    (t) =>
      (t.open || f.showClosed) &&
      (!f.bot || t.bot === f.bot || t.validations.some((v) => v.bot === f.bot)) &&
      (!f.onlyBlocked || t.blocked.length > 0)
  )
}

export const botId = (name: string) => `bot:${name}`
export const workerId = (ref: string) => `worker:${ref}`

/** Short chip text: the Linear key, else the first words of the title. */
export function chipLabel(t: TaskRow): string {
  if (t.linearKey) return t.linearKey
  const words = t.title.replace(/[^\p{L}\p{N} ]/gu, ' ').split(/\s+/).filter(Boolean)
  const short = words.slice(0, 2).join(' ')
  return short.length > 10 ? `${short.slice(0, 9)}…` : short || `#${t.number}`
}

/**
 * Where a task sits: on the validator it waits for (oldest pending validation), else on a running
 * worker of it, else on its own bot.
 */
export function holderOf(t: TaskRow, workerNodes: Set<string>, botNodes: Set<string>): string {
  if (t.open) {
    const pending = t.validations.filter((v) => v.answeredAt === null).sort((a, b) => a.askedAt - b.askedAt)[0]
    if (pending && botNodes.has(botId(pending.bot))) return botId(pending.bot)
    const worker = t.workers.find((w) => ACTIVE_WORKER.has(w.state) && workerNodes.has(workerId(w.ref)))
    if (worker) return workerId(worker.ref)
  }
  return botId(t.bot)
}

/**
 * Columns: a bot is on the right when other bots' tasks ask it to validate more often than it
 * owns open tasks (validators and reviewers); everyone else (the product owner, helpers) on the left.
 */
export function sides(s: Snapshot): Map<string, 'left' | 'right'> {
  const asked = new Map<string, number>()
  for (const t of s.tasks) for (const v of t.validations) if (v.bot !== t.bot) asked.set(v.bot, (asked.get(v.bot) ?? 0) + 1)
  for (const e of s.feed) if (e.toBot && e.fromBot && e.toBot !== e.fromBot && e.type === 'question') asked.set(e.toBot, (asked.get(e.toBot) ?? 0) + 1)
  const out = new Map<string, 'left' | 'right'>()
  for (const b of s.bots) out.set(b.name, (asked.get(b.name) ?? 0) > b.open ? 'right' : 'left')
  return out
}

export function buildGraph(s: Snapshot, f: GraphFilters, now: number): Graph {
  const tasks = filterTasks(s, f)
  const side = sides(s)
  const left = s.bots.filter((b) => side.get(b.name) === 'left').sort((a, b) => b.open - a.open || a.name.localeCompare(b.name))
  const right = s.bots.filter((b) => side.get(b.name) === 'right').sort((a, b) => a.name.localeCompare(b.name))
  const nodes: GraphNode[] = []
  const place = (list: typeof left, x: number, where: 'left' | 'right') =>
    list.forEach((b, i) =>
      nodes.push({ id: botId(b.name), kind: 'bot', label: b.name, x, y: TOP + i * ROW_H, r: BOT_R, bot: b.name, side: where, quiet: false })
    )
  place(left, LEFT_X, 'left')
  place(right, RIGHT_X, 'right')
  const botNodes = new Set(nodes.map((n) => n.id))

  // Running workers of the shown tasks orbit their bot, toward the middle.
  const workersByBot = new Map<string, { ref: string; title: string }[]>()
  for (const t of tasks) {
    if (!t.open) continue
    for (const w of t.workers) {
      if (!ACTIVE_WORKER.has(w.state)) continue
      const list = workersByBot.get(t.bot) ?? []
      if (!list.some((x) => x.ref === w.ref)) list.push({ ref: w.ref, title: w.title })
      workersByBot.set(t.bot, list)
    }
  }
  for (const [bot, list] of workersByBot) {
    const owner = nodes.find((n) => n.id === botId(bot))
    if (!owner) continue
    const dir = owner.side === 'left' ? 1 : -1
    list.slice(0, MAX_WORKERS).forEach((w, i) => {
      const n = Math.min(list.length, MAX_WORKERS)
      nodes.push({
        id: workerId(w.ref),
        kind: 'worker',
        label: w.title,
        x: owner.x + dir * 50,
        y: owner.y - 18 + (n === 1 ? 0 : (i * 36) / (n - 1)) - (n > 1 ? 0 : 0),
        r: WORKER_R,
        bot,
        side: owner.side,
        quiet: false
      })
    })
  }
  const workerNodes = new Set(nodes.filter((n) => n.kind === 'worker').map((n) => n.id))

  // Chips: most urgent first; the first MAX_LABELS carry a label.
  const ordered = [...tasks].sort((a, b) => STATE_RANK[chipState(a)] - STATE_RANK[chipState(b)] || b.updatedAt - a.updatedAt)
  const perNode = new Map<string, number>()
  const overflow: Record<string, number> = {}
  const chips: Chip[] = []
  let labels = 0
  for (const t of ordered) {
    const node = holderOf(t, workerNodes, botNodes)
    const at = nodes.find((n) => n.id === node)
    if (!at) continue
    const i = perNode.get(node) ?? 0
    perNode.set(node, i + 1)
    const limit = at.kind === 'worker' ? 2 : CHIPS_PER_NODE
    if (i >= limit) {
      overflow[node] = (overflow[node] ?? 0) + 1
      continue
    }
    const labeled = labels < MAX_LABELS
    if (labeled) labels++
    const pos =
      at.kind === 'worker'
        ? { x: at.x + (at.side === 'left' ? 1 : -1) * (14 + i * 10), y: at.y }
        : { x: at.x - 44 + (i % 3) * 44, y: at.y + BOT_R + 26 + Math.floor(i / 3) * 20 }
    chips.push({ taskId: t.id, node, label: chipLabel(t), state: chipState(t), labeled, ...pos, task: t })
  }

  const edges = buildEdges(s.feed, nodes, now)
  const busy = new Set([...chips.map((c) => c.node), ...edges.flatMap((e) => [e.from, e.to])])
  for (const n of nodes) n.quiet = !busy.has(n.id) && !(f.bot && n.bot === f.bot)

  const rows = Math.max(left.length, right.length, 1)
  const open = s.tasks.filter((t) => t.open)
  return {
    width: WIDTH,
    height: TOP + (rows - 1) * ROW_H + 90,
    nodes,
    chips,
    overflow,
    edges,
    needsYou: open.filter((t) => t.status === 'needs_you').length,
    blocked: open.filter((t) => t.blocked.length > 0).length
  }
}

/** The node a feed end lands on: its worker when drawn, else its bot. */
function endNode(bot: string | null, worker: string | null, ids: Set<string>): string | null {
  if (worker && ids.has(workerId(worker))) return workerId(worker)
  if (bot && ids.has(botId(bot))) return botId(bot)
  return null
}

export function buildEdges(feed: FeedEntry[], nodes: GraphNode[], now: number): Edge[] {
  const ids = new Set(nodes.map((n) => n.id))
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const edges = new Map<string, Edge>()
  for (const e of feed) {
    if (now - e.at > EDGE_WINDOW_MS) continue
    const from = endNode(e.fromBot, e.fromWorker, ids)
    const to = endNode(e.toBot, e.toWorker, ids)
    if (!from || !to || from === to) continue
    const [a, b] = [from, to].sort()
    const id = `${a}|${b}`
    const edge = edges.get(id) ?? { id, from, to, count: 0, lastAt: 0, recent: false, waitingSince: null, path: '', mid: { x: 0, y: 0 } }
    edge.count++
    if (e.at > edge.lastAt) {
      edge.lastAt = e.at
      edge.from = from
      edge.to = to
    }
    if (e.answered === false && (edge.waitingSince === null || e.at < edge.waitingSince)) edge.waitingSince = e.at
    edges.set(id, edge)
  }
  for (const edge of edges.values()) {
    edge.recent = now - edge.lastAt <= RECENT_MS
    const p = byId.get(edge.from)!
    const q = byId.get(edge.to)!
    // A gentle curve, bowed away from the middle line so parallel edges do not overlap.
    const mx = (p.x + q.x) / 2
    const my = (p.y + q.y) / 2
    const dx = q.x - p.x
    const dy = q.y - p.y
    const len = Math.hypot(dx, dy) || 1
    const bow = Math.min(28, len / 5)
    const cx = mx - (dy / len) * bow
    const cy = my + (dx / len) * bow
    edge.path = `M${r(p.x)},${r(p.y)} Q${r(cx)},${r(cy)} ${r(q.x)},${r(q.y)}`
    edge.mid = { x: r((mx + cx) / 2), y: r((my + cy) / 2) }
  }
  return [...edges.values()].sort((a, b) => a.lastAt - b.lastAt)
}

const r = (n: number) => Math.round(n * 10) / 10

export function ago(ms: number): string {
  const m = Math.max(0, Math.round(ms / 60_000))
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  return h < 48 ? `${h}h` : `${Math.floor(h / 24)}d`
}
