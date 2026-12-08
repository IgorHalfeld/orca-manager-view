// Chats -> lanes. Pure. The view follows chats, not only items: every chat of every bot becomes
// visible, either as a lane of its own or as a node in the lane that reached it.
//
//  - A task chat (a non-Home chat no other bot opened) is a lane.
//  - A bot's Home chat is a lane, holding the items that live there (several items, one lane).
//  - A validator, QA or review chat another bot opened (`--chat new`: titled "<Bot>: <subject>",
//    or first asked by another bot's chat or worker) joins the lane of whoever asked: found by the
//    first question or handoff it got, the message whose subject is its title, the sender of its
//    lastAsked, then the Linear keys and PR numbers in its title. A QA chat no lane claims is a
//    short lane under its own bot.
//  - Items join their chat's lane (an item with no chat, its bot's Home lane).
//  - Mail joins every lane one of its ends belongs to (a chat, a worker, a run); otherwise its
//    thread's lanes, then the lane its subject's Linear key or PR number names, then a Home lane.
import type { BlockReason, FlowEnd, FlowMessage, ItemRef, LaneChat, LaneKind, LaneRow, PrInfo, TaskRow, Validation, WorkerInfo } from '../protocol'
import { keysIn, linearUrl } from './linear'
import { answeredAt, messageAt, parseHandle, payloadDispatch, type Endpoint, type Index } from './messages'
import type { RawChat, RawInputs, RawMessage } from './raw'

const DAY = 24 * 60 * 60 * 1000
/** The widest window the panel offers: older chats are dropped (unless they hold an open item). */
export const WINDOW_MAX_MS = 30 * DAY
/** A chat that moved this recently is live (its bot is likely mid-turn). */
export const LIVE_MS = 3 * 60_000
/** Messages kept per lane. */
export const LANE_FLOW_SIZE = 40

/** The handle in a lastAsked header, "──── From: NAME (orca_session_id:…) (question) ────". */
export function askedByHandle(text: string | null | undefined): string | null {
  const m = /From:[^(\n]*\(((?:orca_session_id:|structworker_|dispatch:|run:)[\w-]+)\)/i.exec(text ?? '')
  return m ? m[1].toLowerCase() : null
}

/** "#2159", "PR 2163", "pull/2160" -> "#2159". */
export function prNumbersIn(text: string | null | undefined): string[] {
  if (!text) return []
  const out = new Set<string>()
  for (const m of text.matchAll(/(?:#|\bPR\s*#?|\/pull\/)(\d{3,6})\b/gi)) out.add(`#${m[1]}`)
  return [...out]
}

/** Linear keys and PR numbers in a text: what ties a QA chat or a message to a lane. */
export const refsIn = (text: string | null | undefined): string[] => [...keysIn(text), ...prNumbersIn(text)]

interface ChatRec {
  id: string
  bot: string
  title: string
  home: boolean
  closed: boolean
  at: number
  askedBy: string | null
}

interface Parsed {
  m: RawMessage
  at: number
  from: Endpoint
  to: Endpoint
  run: string | null
}

interface Draft {
  id: string
  kind: LaneKind
  bot: string
  chat: ChatRec | null
  askedBy: string | null
  members: ChatRec[]
  items: TaskRow[]
  messages: Parsed[]
}

export interface LaneInput {
  inputs: RawInputs
  index: Index
  /** Item rows, built already. */
  tasks: TaskRow[]
  replies: Map<string, number>
  slug: string | null
  now: number
  includeClosed: boolean
}

const ACTIVE_WORKER = new Set(['working', 'running', 'ready', 'starting', 'pending'])
const ASKS = new Set(['question', 'handoff'])
/** Most urgent first: needs you, blocked, running, waiting, planned, closed. */
function urgency(t: TaskRow): number {
  if (!t.open) return 5
  if (t.status === 'needs_you') return 0
  if (t.blocked.some((b) => b.kind !== 'waiting')) return 1
  return { in_progress: 2, waiting: 3, planned: 4 }[t.status as string] ?? 4
}

export function buildLanes(input: LaneInput): LaneRow[] {
  const { inputs, index, tasks, now, includeClosed } = input
  // Longest names first, so "MR Code QA: …" never reads as a bot called "MR".
  const botNames = inputs.bots.map((b) => b.name).sort((a, b) => b.length - a.length)
  const prefixBot = (title: string) => botNames.find((b) => title.startsWith(`${b}: `)) ?? null
  /** A QA chat's title without "<asking bot>: ". */
  const shortTitle = (title: string) => {
    const asker = prefixBot(title)
    return asker ? title.slice(asker.length + 2) : title
  }

  // 1. Chats: every listed chat (closed ones only with "closed" on), and item chats no list had.
  const chats = new Map<string, ChatRec>()
  for (const [bot, list] of Object.entries(inputs.chats)) {
    for (const c of list as RawChat[]) {
      if (c.closed && !includeClosed) continue
      const askedBy = c.askedBy !== undefined ? c.askedBy : askedByHandle(c.lastAsked)
      chats.set(c.id, { id: c.id, bot, title: c.title ?? '', home: Boolean(c.home), closed: Boolean(c.closed), at: c.lastActivityAt ?? 0, askedBy })
    }
  }
  for (const t of tasks) {
    if (t.chat && !chats.has(t.chat.id)) chats.set(t.chat.id, { id: t.chat.id, bot: t.bot, title: t.chat.title, home: t.chat.home, closed: false, at: t.updatedAt, askedBy: null })
  }

  // 2. Mail, oldest first, and which run each worker handle works in.
  const parsed: Parsed[] = inputs.messages
    .map((m) => ({ m, at: messageAt(m), from: parseHandle(m.from_handle, index), to: parseHandle(m.to_handle, index), run: m.run_id && m.run_id !== 'run_unbound' ? m.run_id : null }))
    .sort((a, b) => a.at - b.at)
  const workerKey = (e: Endpoint): string | null =>
    e.kind === 'dispatch' ? `dispatch:${e.ref}` : e.kind === 'unknown' && e.handle.startsWith('structworker_') ? e.handle : null
  const runOfWorker = new Map<string, string>()
  for (const p of parsed) {
    const run = p.run ?? (p.from.kind === 'run' ? p.from.runId : p.to.kind === 'run' ? p.to.runId : null)
    if (!run) continue
    p.run = run
    for (const e of [p.from, p.to]) {
      const k = workerKey(e)
      if (k && !runOfWorker.has(k)) runOfWorker.set(k, run)
    }
    const d = payloadDispatch(p.m)
    if (d && !runOfWorker.has(`dispatch:${d}`)) runOfWorker.set(`dispatch:${d}`, run)
  }
  const itemByKey = new Map(tasks.map((t) => [t.id, t]))
  const itemOfWorker = (e: Endpoint): TaskRow | undefined => (e.kind === 'dispatch' ? itemByKey.get(index.dispatchItem.get(e.ref) ?? '') : undefined)

  // 3. Who opened each non-Home chat.
  const firstAsk = new Map<string, string>()
  const bySubject = new Map<string, string>()
  for (const p of parsed) {
    if (!ASKS.has(p.m.type) || !p.m.from_handle) continue
    const from = p.m.from_handle.toLowerCase()
    if (p.to.kind === 'chat' && !firstAsk.has(p.to.chatId)) firstAsk.set(p.to.chatId, from)
    if (!bySubject.has(p.m.subject)) bySubject.set(p.m.subject, from)
  }
  const subjectSender = (title: string, asker: string): string | null => {
    const rest = title.slice(asker.length + 2)
    const exact = bySubject.get(rest)
    if (exact) return exact
    // Titles are cut with an ellipsis.
    if (!rest.endsWith('…')) return null
    const head = rest.slice(0, -1)
    for (const [subject, from] of bySubject) if (subject.startsWith(head)) return from
    return null
  }
  const botOfHandle = (h: string): string | null => {
    const e = parseHandle(h, index)
    if (e.kind === 'chat') return chats.get(e.chatId)?.bot ?? e.bot
    return itemOfWorker(e)?.bot ?? null
  }
  const candidates = new Map<string, string[]>()
  const sub = new Set<string>()
  for (const c of chats.values()) {
    if (c.home) continue
    const asker = prefixBot(c.title)
    const list = [firstAsk.get(c.id), asker ? subjectSender(c.title, asker) : null, c.askedBy].filter((h): h is string => Boolean(h))
    candidates.set(c.id, list)
    if ((asker && asker !== c.bot) || list.some((h) => (botOfHandle(h) ?? c.bot) !== c.bot)) sub.add(c.id)
  }

  // 4. A lane per task chat and per Home chat.
  const drafts = new Map<string, Draft>()
  const laneOfChat = new Map<string, string>()
  const open = (c: ChatRec, kind: LaneKind): Draft => {
    const d: Draft = { id: `chat:${c.id}`, kind, bot: c.bot, chat: c, askedBy: kind === 'qa' ? prefixBot(c.title) : null, members: [c], items: [], messages: [] }
    drafts.set(d.id, d)
    laneOfChat.set(c.id, d.id)
    return d
  }
  for (const c of chats.values()) if (c.home || !sub.has(c.id)) open(c, c.home ? 'home' : 'task')
  const homeLane = (bot: string): Draft => {
    const home = [...chats.values()].find((c) => c.home && c.bot === bot && !c.closed)
    if (home) return drafts.get(laneOfChat.get(home.id)!)!
    const id = `home:${bot}`
    const d = drafts.get(id) ?? { id, kind: 'home' as const, bot, chat: null, askedBy: null, members: [], items: [], messages: [] }
    drafts.set(id, d)
    return d
  }
  const chatLane = (id: string): string | null => {
    const lane = laneOfChat.get(id)
    // A Home chat is shared by every task its bot helps: it ties a message to no lane.
    return lane && !chats.get(id)?.home ? lane : null
  }
  const itemLane = (t: TaskRow | undefined) => (t?.chat ? chatLane(t.chat.id) : null)

  // 5. Runs: the lane its items' workers or its non-Home chats belong to.
  const runVotes = new Map<string, Map<string, number>>()
  const vote = (run: string, lane: string, n: number) => {
    const votes = runVotes.get(run) ?? new Map<string, number>()
    votes.set(lane, (votes.get(lane) ?? 0) + n)
    runVotes.set(run, votes)
  }
  for (const t of tasks) {
    const lane = itemLane(t)
    if (!lane) continue
    for (const w of t.workers) {
      const run = runOfWorker.get(`dispatch:${w.ref}`)
      if (run) vote(run, lane, 100)
    }
  }
  for (const p of parsed) {
    if (!p.run) continue
    for (const e of [p.from, p.to]) {
      const lane = e.kind === 'chat' ? chatLane(e.chatId) : itemLane(itemOfWorker(e))
      if (lane) vote(p.run, lane, 1)
    }
  }
  const runLane = new Map<string, string>()
  const settleRuns = () => {
    for (const [run, votes] of runVotes) runLane.set(run, [...votes].sort((a, b) => b[1] - a[1])[0][0])
  }
  settleRuns()

  const laneOfEnd = (e: Endpoint): string | null => {
    switch (e.kind) {
      case 'chat':
        return chatLane(e.chatId)
      case 'run':
        return runLane.get(e.runId) ?? null
      default: {
        const viaItem = itemLane(itemOfWorker(e))
        if (viaItem) return viaItem
        const k = workerKey(e)
        const run = k ? runOfWorker.get(k) : undefined
        return run ? runLane.get(run) ?? null : null
      }
    }
  }

  // 6. Keys each lane is known by: its title, its items, the subjects of mail its chats sent or got.
  const laneRefs = new Map<string, Set<string>>()
  const addRefs = (lane: string, text: string | null | undefined) => {
    const refs = refsIn(text)
    if (!refs.length) return
    const set = laneRefs.get(lane) ?? new Set<string>()
    for (const r of refs) set.add(r)
    laneRefs.set(lane, set)
  }
  for (const d of drafts.values()) if (d.kind === 'task' && d.chat) addRefs(d.id, d.chat.title)
  for (const t of tasks) {
    const lane = itemLane(t)
    if (!lane) continue
    addRefs(lane, `${t.linearKey ?? ''} ${t.title} ${t.prs.map((p) => `#${p.number}`).join(' ')}`)
  }
  for (const p of parsed) {
    for (const e of [p.from, p.to]) {
      const lane = e.kind === 'chat' ? chatLane(e.chatId) : null
      if (lane) addRefs(lane, p.m.subject)
    }
  }
  const byRefs = (text: string, bot: string | null): string | null => {
    const refs = refsIn(text)
    if (!refs.length) return null
    let best: { lane: string; hits: number; at: number } | null = null
    for (const [lane, set] of laneRefs) {
      const d = drafts.get(lane)
      if (!d || (bot && d.bot !== bot)) continue
      const hits = refs.filter((r) => set.has(r)).length
      const at = d.chat?.at ?? 0
      if (hits && (!best || hits > best.hits || (hits === best.hits && at > best.at))) best = { lane, hits, at }
    }
    return best?.lane ?? null
  }

  // 7. Each QA chat joins the lane of whoever asked it; one no lane claims is a lane of its own.
  const resolving = new Set<string>()
  const resolve = (id: string): string | null => {
    const known = laneOfChat.get(id)
    if (known) return known
    if (resolving.has(id)) return null
    resolving.add(id)
    const c = chats.get(id)!
    let lane: string | null = null
    for (const h of candidates.get(id) ?? []) {
      const e = parseHandle(h, index)
      lane = e.kind === 'chat' ? (sub.has(e.chatId) ? resolve(e.chatId) : laneOfChat.get(e.chatId) ?? null) : laneOfEnd(e)
      if (lane) break
    }
    lane ??= byRefs(c.title, prefixBot(c.title))
    resolving.delete(id)
    if (lane) {
      laneOfChat.set(id, lane)
      drafts.get(lane)!.members.push(c)
    }
    return lane
  }
  for (const id of sub) if (!resolve(id)) open(chats.get(id)!, 'qa')

  // Runs again, now that QA chats belong to lanes.
  for (const p of parsed) {
    if (!p.run) continue
    for (const e of [p.from, p.to]) if (e.kind === 'chat' && sub.has(e.chatId) && chatLane(e.chatId)) vote(p.run, chatLane(e.chatId)!, 1)
  }
  settleRuns()

  // 8. Items onto their chat's lane.
  for (const t of tasks) {
    const lane = t.chat ? laneOfChat.get(t.chat.id) : undefined
    ;(lane ? drafts.get(lane)! : homeLane(t.bot)).items.push(t)
  }

  // 9. Mail onto every lane one of its ends belongs to; else its thread's, its key's, a Home lane.
  const lanesOf = new Map<string, Set<string>>()
  for (const p of parsed) {
    if (p.from.kind === 'system' || p.to.kind === 'system') continue
    const set = new Set<string>()
    for (const e of [p.from, p.to]) {
      const lane = laneOfEnd(e)
      if (lane) set.add(lane)
    }
    if (!set.size && p.run && runLane.has(p.run)) set.add(runLane.get(p.run)!)
    if (!set.size && p.m.thread_id) for (const l of lanesOf.get(p.m.thread_id) ?? []) set.add(l)
    if (!set.size) {
      const lane = byRefs(p.m.subject, null)
      if (lane) set.add(lane)
    }
    if (!set.size) for (const e of [p.to, p.from]) if (e.kind === 'chat' && chats.get(e.chatId)?.home) set.add(laneOfChat.get(e.chatId)!)
    if (!set.size) continue
    lanesOf.set(p.m.id, set)
    for (const l of set) drafts.get(l)?.messages.push(p)
  }

  // 10. Rows.
  const workerState = new Map((inputs.workers ?? []).map((w) => [w.dispatchId, w.state ?? 'unknown']))
  const rows: LaneRow[] = []
  for (const d of drafts.values()) {
    const row = laneRow(d)
    const holds = row.items.some((i) => i.open)
    if (!holds && row.updatedAt < now - WINDOW_MAX_MS) continue
    if (!holds && !row.items.length && !d.chat) continue
    rows.push(row)
  }
  return rows

  function flowEnd(e: Endpoint, d: Draft): FlowEnd {
    switch (e.kind) {
      case 'chat': {
        const c = chats.get(e.chatId)
        const home = c?.home ?? e.home
        return { key: `chat:${e.chatId}`, kind: 'chat', bot: c?.bot ?? e.bot, label: home ? 'Home' : shortTitle(c?.title || e.title || '') || 'Chat', chatId: e.chatId, home }
      }
      case 'run': {
        const lane = runLane.get(e.runId)
        // A run of this lane is its own chat's coordinator.
        if (lane === d.id && d.chat) return flowEnd({ kind: 'chat', chatId: d.chat.id, bot: d.bot, title: d.chat.title, home: d.chat.home }, d)
        const owner = lane ? drafts.get(lane)?.bot ?? null : null
        const label = owner ? `${owner} (coordinator)` : `run ${e.runId}`
        return { key: `other:${label}`, kind: 'other', bot: owner, label, chatId: null, home: false }
      }
      case 'system':
        return { key: `other:Orca ${e.name}`, kind: 'other', bot: null, label: `Orca ${e.name}`, chatId: null, home: false }
      default: {
        const k = workerKey(e)
        if (!k) return { key: `other:${e.kind === 'unknown' ? e.handle : '?'}`, kind: 'other', bot: null, label: 'unknown', chatId: null, home: false }
        const ref = e.kind === 'dispatch' ? e.ref : k
        const item = itemOfWorker(e)
        const run = runOfWorker.get(k)
        const lane = itemLane(item) ?? (run ? runLane.get(run) : undefined)
        const bot = item?.bot ?? (lane ? drafts.get(lane)?.bot ?? null : null)
        return { key: `worker:${ref}`, kind: 'worker', bot, label: (e.kind === 'dispatch' && index.dispatchTitle.get(e.ref)) || 'worker', chatId: null, home: false }
      }
    }
  }

  function laneRow(d: Draft): LaneRow {
    const items = [...d.items].sort((a, b) => urgency(a) - urgency(b) || b.updatedAt - a.updatedAt)
    const primary = items[0] ?? null
    const messages = d.messages.slice(-LANE_FLOW_SIZE)
    const flow: FlowMessage[] = messages.map((p) => ({
      id: p.m.id,
      type: p.m.type,
      at: p.at,
      from: flowEnd(p.from, d),
      to: flowEnd(p.to, d),
      ...(ASKS.has(p.m.type) ? { answeredAt: answeredAt(p.m, inputs.messages, input.replies, index) } : {})
    }))
    // Its own chat first, then the chats it opened, newest activity first.
    const members: LaneChat[] = [d.chat, ...d.members.filter((m) => m !== d.chat).sort((a, b) => b.at - a.at)]
      .filter((c): c is ChatRec => Boolean(c))
      .map((c) => ({ id: c.id, bot: c.bot, title: c.home ? 'Home' : shortTitle(c.title) || 'Chat', home: c.home, at: c.at }))
    // Workers: its items' links, and the workers its mail names (state from worker-list).
    const workers = new Map<string, WorkerInfo>()
    for (const t of items) for (const w of t.workers) workers.set(w.ref, w)
    for (const m of flow) {
      for (const e of [m.from, m.to]) {
        if (e.kind !== 'worker') continue
        const ref = e.key.slice('worker:'.length)
        if (!workers.has(ref)) workers.set(ref, { ref, title: e.label, state: workerState.get(ref) ?? 'unknown', agent: null })
      }
    }
    const prs = new Map<string, PrInfo>()
    for (const t of items) for (const p of t.prs) if (!prs.has(p.ref)) prs.set(p.ref, p)
    const blocked: BlockReason[] = []
    const seen = new Set<string>()
    for (const t of items) {
      for (const b of t.blocked) {
        const k = `${b.kind}:${b.text}`
        if (!seen.has(k)) blocked.push(b)
        seen.add(k)
      }
    }
    const validations: Validation[] = items.flatMap((t) => t.validations)
    const chatTitle = d.chat ? shortTitle(d.chat.title) : ''
    const title = primary?.title ?? (d.kind === 'home' ? d.bot : chatTitle || 'Chat')
    const key = primary?.linearKey ?? keysIn(chatTitle)[0] ?? null
    const lastFlow = flow.length ? flow[flow.length - 1].at : 0
    const updatedAt = Math.max(0, ...members.map((m) => m.at), ...items.map((t) => t.updatedAt), lastFlow)
    const homeOfBot = [...chats.values()].find((c) => c.home && c.bot === d.bot && !c.closed)
    const refs: ItemRef[] = items.map((t) => ({ id: t.id, number: t.number, title: t.title, status: t.status, open: t.open, linearKey: t.linearKey }))
    const anyOpen = items.some((t) => t.open)
    return {
      id: d.id,
      kind: d.kind,
      bot: d.bot,
      title,
      number: primary?.number ?? 0,
      status: primary ? (anyOpen ? items.find((t) => t.open)!.status : primary.status) : 'idle',
      open: items.length ? anyOpen : !(d.chat?.closed ?? false),
      linearKey: key,
      linearUrl: primary?.linearUrl ?? linearUrl(key, [], input.slug),
      chat: d.chat ? { id: d.chat.id, title: d.chat.home ? 'Home' : d.chat.title || 'Chat', home: d.chat.home } : null,
      // An item's own chat started from its bot's Home.
      origin: d.kind === 'task' && items.length && homeOfBot && d.chat ? { id: homeOfBot.id, title: 'Home' } : null,
      members,
      askedBy: d.askedBy,
      items: refs,
      flow,
      chatState: d.chat ? inputs.agentStates[d.chat.id] ?? null : null,
      live: Boolean(d.chat && now - d.chat.at < LIVE_MS),
      steps: primary?.steps ?? [],
      blocked,
      validations,
      prs: [...prs.values()],
      workers: [...workers.values()],
      updatedAt,
      closedAt: items.length && !anyOpen ? Math.max(...items.map((t) => t.closedAt ?? 0)) || null : null
    }
  }
}

/** Newest activity first; ties keep a stable order by id. Needs-you pinning is the diagram's (laneSort). */
export const byLastActivity = (a: Pick<LaneRow, 'updatedAt' | 'id'>, b: Pick<LaneRow, 'updatedAt' | 'id'>) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id)

/**
 * When each node of a lane last moved, by flow key ("chat:<id>", "worker:<ref>", …): its newest
 * message either way, or for a chat it opened with no mail, that chat's last activity.
 */
export function nodeActivity(t: Pick<LaneRow, 'flow' | 'members'>): Map<string, number> {
  const out = new Map<string, number>()
  const bump = (key: string, at: number) => out.set(key, Math.max(out.get(key) ?? 0, at))
  for (const m of t.flow) for (const e of [m.from, m.to]) bump(e.key, m.at)
  for (const c of t.members) bump(`chat:${c.id}`, c.at)
  return out
}

export const isActiveWorker = (state: string) => ACTIVE_WORKER.has(state)
