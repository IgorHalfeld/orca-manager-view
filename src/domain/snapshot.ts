// Raw CLI output -> the Snapshot the panel draws, and the deltas the worker posts. Pure.
import type { BotInfo, FeedEntry, FlowEnd, FlowMessage, ItemStatus, LaneRow, PrInfo, Snapshot, SnapshotDelta, TaskRow, Validation, WorkerInfo } from '../protocol'
import { blockedReasons, classifyValidator, deriveSteps, waitNote } from './flow'
import { buildLanes, byLastActivity } from './lanes'
import { itemTexts, linearKey, linearSlug, linearUrl } from './linear'
import {
  answeredAt,
  buildIndex,
  endOf,
  itemKey,
  labelOf,
  matchMessages,
  messageAt,
  parseHandle,
  repliesByThread,
  type Endpoint,
  type Index,
  type Matching
} from './messages'
import type { RawGhPr, RawInputs, RawItem, RawLink, RawMessage, RawPrInfo } from './raw'

export const OPEN_STATUSES: ItemStatus[] = ['needs_you', 'in_progress', 'waiting', 'planned']
/** "Recent" closed items: closed within this window. */
export const RECENT_MS = 3 * 24 * 60 * 60 * 1000
export const FEED_SIZE = 50
/** Messages kept per task for its flow lane. */
export const FLOW_SIZE = 40

export interface BuildOptions {
  now: number
  includeClosed: boolean
  staleMs: number
  /** Linear workspace slug from settings; empty derives it from linear.app URLs seen. */
  linearWorkspace?: string
}

export const isOpen = (status: string) => (OPEN_STATUSES as string[]).includes(status)

/** gh's statusCheckRollup -> failure | pending | success | neutral | null (none). */
export function rollupChecks(rollup: RawGhPr['statusCheckRollup']): string | null {
  if (!rollup || !rollup.length) return null
  const bad = new Set(['FAILURE', 'TIMED_OUT', 'CANCELLED', 'ACTION_REQUIRED', 'STARTUP_FAILURE', 'ERROR'])
  const waiting = new Set(['PENDING', 'EXPECTED', 'QUEUED', 'IN_PROGRESS', 'WAITING', 'REQUESTED'])
  let neutral = false
  let pending = false
  for (const c of rollup) {
    const conclusion = (c.conclusion ?? '').toUpperCase()
    const state = (c.state ?? '').toUpperCase()
    const status = (c.status ?? '').toUpperCase()
    if (bad.has(conclusion) || bad.has(state)) return 'failure'
    if (waiting.has(state) || (status && status !== 'COMPLETED')) pending = true
    if (conclusion === 'NEUTRAL' || conclusion === 'SKIPPED') neutral = true
  }
  if (pending) return 'pending'
  return neutral && !rollup.some((c) => (c.conclusion ?? c.state ?? '').toUpperCase() === 'SUCCESS') ? 'neutral' : 'success'
}

export function fromGh(ref: string, pr: RawGhPr, at: number): PrInfo {
  const state = pr.state === 'MERGED' ? 'merged' : pr.state === 'CLOSED' ? 'closed' : pr.isDraft ? 'draft' : 'open'
  return {
    ref,
    number: pr.number,
    url: pr.url,
    title: pr.title,
    state,
    checks: rollupChecks(pr.statusCheckRollup),
    review: pr.reviewDecision || null,
    source: 'gh',
    checkedAt: at
  }
}

const PR_STATES = new Set(['open', 'draft', 'merged', 'closed'])

function fromOrca(pr: RawPrInfo): PrInfo {
  return {
    ref: pr.ref,
    number: pr.number,
    url: pr.url,
    title: pr.title,
    state: (PR_STATES.has(pr.state) ? pr.state : 'open') as PrInfo['state'],
    checks: pr.checks ?? null,
    review: pr.review ?? null,
    source: 'orca',
    checkedAt: pr.checkedAt ?? null
  }
}

/** Every PR an item links (pr links and its workers' PRs), once each; a newer gh read wins over Orca's. */
export function itemPrs(item: RawItem, gh: RawInputs['gh']): PrInfo[] {
  const seen = new Map<string, PrInfo>()
  for (const link of item.links ?? []) {
    const pr = 'pr' in link ? link.pr : null
    if (!pr || seen.has(pr.ref)) continue
    const fresh = gh[pr.ref]
    seen.set(pr.ref, fresh && fresh.at >= (pr.checkedAt ?? 0) ? fromGh(pr.ref, fresh.pr, fresh.at) : fromOrca(pr))
  }
  return [...seen.values()]
}

/** Refs of the open or draft PRs the items link: what the worker asks gh about. */
export function livePrRefs(items: RawItem[]): string[] {
  const refs = new Set<string>()
  for (const item of items) {
    if (!isOpen(item.status)) continue
    for (const link of item.links ?? []) {
      const pr = 'pr' in link ? link.pr : null
      if (pr && (pr.state === 'open' || pr.state === 'draft')) refs.add(pr.ref)
    }
  }
  return [...refs]
}

function workersOf(item: RawItem): WorkerInfo[] {
  return (item.links ?? [])
    .filter((l): l is Extract<RawLink, { kind: 'dispatch' }> => l.kind === 'dispatch')
    .map((l) => ({ ref: l.ref, title: l.report?.subject || l.title || l.ref, state: l.state ?? 'unknown', agent: l.agent ?? null }))
}

interface TaskMail {
  messages: RawMessage[]
  runs: string[]
}

function mailByTask(messages: RawMessage[], matching: Matching): Map<string, TaskMail> {
  const out = new Map<string, TaskMail>()
  for (const m of messages) {
    const key = matching.byMessage.get(m.id)
    if (!key) continue
    const mail = out.get(key) ?? { messages: [], runs: [] }
    mail.messages.push(m)
    out.set(key, mail)
  }
  for (const [run, key] of matching.byRun) {
    const mail = out.get(key) ?? { messages: [], runs: [] }
    mail.runs.push(run)
    out.set(key, mail)
  }
  return out
}

function buildTask(
  key: string,
  bot: string,
  item: RawItem,
  mail: TaskMail,
  ctx: { inputs: RawInputs; index: Index; matching: Matching; replies: Map<string, number>; specialty: Map<string, string>; slug: string | null; opts: BuildOptions }
): TaskRow {
  const { inputs, index, matching, replies, opts } = ctx
  const open = isOpen(item.status)
  const sorted = [...mail.messages].sort((a, b) => messageAt(a) - messageAt(b))
  const label = (h: string | null) => labelOf(parseHandle(h, index), index, matching)

  const validations: Validation[] = []
  const questions: { from: string; to: string; subject: string; at: number }[] = []
  for (const m of sorted) {
    if (m.type !== 'question' && m.type !== 'handoff') continue
    const to = parseHandle(m.to_handle, index)
    const answered = answeredAt(m, inputs.messages, replies, index)
    if (to.kind === 'chat' && to.bot && to.bot !== bot) {
      validations.push({
        messageId: m.id,
        bot: to.bot,
        kind: classifyValidator(to.bot, m.subject, ctx.specialty.get(to.bot) ?? ''),
        subject: m.subject,
        askedAt: messageAt(m),
        answeredAt: answered
      })
    }
    // A handoff to a worker is its job, not a question: the worker is busy with it, not stuck.
    if (answered === null && !(m.type === 'handoff' && to.kind === 'dispatch')) {
      questions.push({ from: label(m.from_handle), to: label(m.to_handle), subject: m.subject, at: messageAt(m) })
    }
  }
  const last = sorted[sorted.length - 1]
  const escalations = last && last.type === 'escalation' ? [{ from: label(last.from_handle), subject: last.subject, at: messageAt(last) }] : []
  const gates = mail.runs.flatMap((run) =>
    (inputs.gates[run] ?? [])
      .filter((g) => !g.status || g.status === 'pending')
      .map((g) => {
        const raw = g.created_at ?? g.createdAt
        const at = typeof raw === 'number' ? raw : raw ? Date.parse(raw) : NaN
        return { question: g.question || 'decision pending', at: Number.isFinite(at) ? at : null }
      })
  )

  const texts = itemTexts(item)
  const key2 = linearKey(item, sorted.map((m) => m.subject))
  const prs = itemPrs(item, inputs.gh)
  const flow = { open, status: item.status, linearKey: key2, validations, prs, staleMs: opts.staleMs, now: opts.now }
  const events = inputs.events[key] ?? []
  // The item's chat, else its bot's Home chat: where a click on the task goes.
  const home = (inputs.chats[bot] ?? []).find((c) => c.home && !c.closed)
  const chat = item.chat
    ? { id: item.chat.id, title: item.chat.title || 'Chat', home: item.chat.kind === 'home' }
    : home
      ? { id: home.id, title: home.title || 'Home', home: true }
      : null
  const end = (h: string | null): FlowEnd => flowEnd(parseHandle(h, index), key, index, matching)
  const flowMessages: FlowMessage[] = sorted.slice(-FLOW_SIZE).map((m) => ({
    id: m.id,
    type: m.type,
    at: messageAt(m),
    from: end(m.from_handle),
    to: end(m.to_handle),
    ...(m.type === 'question' || m.type === 'handoff' ? { answeredAt: answeredAt(m, inputs.messages, replies, index) } : {})
  }))
  return {
    id: key,
    number: item.number,
    bot,
    title: item.title,
    status: item.status as ItemStatus,
    open,
    linearKey: key2,
    linearUrl: linearUrl(key2, texts, ctx.slug),
    chat,
    chatState: chat ? inputs.agentStates[chat.id] ?? null : null,
    origin: item.chat && item.chat.kind !== 'home' && home && home.id !== item.chat.id ? { id: home.id, title: home.title || 'Home' } : null,
    flow: flowMessages,
    steps: deriveSteps(flow),
    blocked: blockedReasons({
      open,
      status: item.status,
      waitNote: waitNote(item.wait),
      updatedAt: item.updatedAt ?? null,
      questions,
      escalations,
      gates,
      prs,
      staleMs: opts.staleMs,
      now: opts.now
    }),
    validations,
    prs,
    workers: workersOf(item),
    comments: events
      .filter((e) => e.kind === 'commented' && typeof e.data?.text === 'string')
      .slice(-3)
      .map((e) => ({ at: e.at, text: String(e.data!.text) })),
    // Its last activity: whichever of the two Orca moved last.
    updatedAt: Math.max(item.updatedAt ?? 0, item.lastActivityAt ?? 0),
    closedAt: item.closedAt ?? null
  }
}

/** A message end as a flow node. A run's coordinator mailbox is the task's own chat when the run is this task's. */
export function flowEnd(e: Endpoint, key: string, index: Index, matching: Matching): FlowEnd {
  switch (e.kind) {
    case 'chat':
      return { key: `chat:${e.chatId}`, kind: 'chat', bot: e.bot, label: e.home ? 'Home' : e.title || 'Chat', chatId: e.chatId, home: e.home }
    case 'dispatch': {
      const owner = index.dispatchItem.get(e.ref)
      return { key: `worker:${e.ref}`, kind: 'worker', bot: owner ? index.items.get(owner)?.bot ?? null : null, label: index.dispatchTitle.get(e.ref) ?? 'worker', chatId: null, home: false }
    }
    case 'run': {
      const owner = matching.byRun.get(e.runId)
      const chat = owner ? index.items.get(owner)?.item.chat : undefined
      if (owner === key && chat) {
        const ref = index.chats.get(chat.id)
        return { key: `chat:${chat.id}`, kind: 'chat', bot: ref?.bot ?? null, label: ref?.home ? 'Home' : ref?.title || 'Chat', chatId: chat.id, home: ref?.home ?? false }
      }
      const label = labelOf(e, index, matching)
      return { key: `other:${label}`, kind: 'other', bot: owner ? index.items.get(owner)?.bot ?? null : null, label, chatId: null, home: false }
    }
    default: {
      const label = labelOf(e, index, matching)
      return { key: `other:${label}`, kind: 'other', bot: null, label, chatId: null, home: false }
    }
  }
}

/** Open first, then blocked, then newest change. */
export const taskOrder = (a: TaskRow, b: TaskRow) =>
  Number(b.open) - Number(a.open) || Number(b.blocked.length > 0) - Number(a.blocked.length > 0) || b.updatedAt - a.updatedAt

export function buildSnapshot(inputs: RawInputs, opts: BuildOptions): Snapshot {
  const visible: Record<string, RawItem[]> = {}
  for (const [bot, list] of Object.entries(inputs.items)) {
    visible[bot] = list.filter((i) => isOpen(i.status) || (opts.includeClosed && i.closedAt && opts.now - i.closedAt <= RECENT_MS))
  }
  const index = buildIndex(visible, inputs.chats, inputs.workers)
  const keyOf = (k: string) => {
    const entry = index.items.get(k)
    return entry ? linearKey(entry.item) : null
  }
  const matching = matchMessages(inputs.messages, index, keyOf)
  const replies = repliesByThread(inputs.messages)
  const specialty = new Map(inputs.bots.map((b) => [b.name, b.specialty ?? '']))
  // Linear URLs are rare on open items: closed items and mail bodies (run objectives, handoffs) name the workspace too.
  const allTexts = [...Object.values(inputs.items).flatMap((l) => l.flatMap(itemTexts)), ...inputs.messages.map((m) => `${m.subject} ${m.body ?? ''}`)]
  const slug = opts.linearWorkspace?.trim() || linearSlug(allTexts)
  const mail = mailByTask(inputs.messages, matching)
  const ctx = { inputs, index, matching, replies, specialty, slug, opts }

  const tasks: TaskRow[] = []
  for (const [key, { item, bot }] of index.items) {
    tasks.push(buildTask(key, bot, item, mail.get(key) ?? { messages: [], runs: [] }, ctx))
  }
  tasks.sort(taskOrder)
  const lanes = buildLanes({ inputs, index, tasks, replies, slug, now: opts.now, includeClosed: opts.includeClosed }).sort(laneOrder)

  const feed: FeedEntry[] = [...inputs.messages]
    .sort((a, b) => messageAt(b) - messageAt(a))
    .slice(0, FEED_SIZE)
    .map((m) => {
      const from = parseHandle(m.from_handle, index)
      const to = parseHandle(m.to_handle, index)
      const a = endOf(from, index, matching)
      const b = endOf(to, index, matching)
      return {
      id: m.id,
      type: m.type,
      from: labelOf(from, index, matching),
      to: labelOf(to, index, matching),
      fromBot: a.bot,
      toBot: b.bot,
      fromWorker: a.worker,
      toWorker: b.worker,
      subject: m.subject,
      at: messageAt(m),
      taskId: matching.byMessage.get(m.id) ?? null,
      answered: m.type === 'question' || m.type === 'handoff' ? answeredAt(m, inputs.messages, replies, index) !== null : null
      }
    })

  const bots: BotInfo[] = inputs.bots.map((b) => ({
    name: b.name,
    specialty: b.specialty ?? '',
    paused: Boolean(b.paused),
    open: (inputs.items[b.name] ?? []).filter((i) => isOpen(i.status)).length
  }))

  return { fetchedAt: opts.now, includeClosed: opts.includeClosed, bots, tasks, lanes, feed, errors: inputs.errors }
}

/** Newest activity first. */
export const laneOrder = byLastActivity

function diffRows<T extends { id: string }>(prev: T[], next: T[]): { upserts: T[]; removed: string[] } {
  const before = new Map(prev.map((t) => [t.id, JSON.stringify(t)]))
  const upserts = next.filter((t) => before.get(t.id) !== JSON.stringify(t))
  const ids = new Set(next.map((t) => t.id))
  return { upserts, removed: [...before.keys()].filter((id) => !ids.has(id)) }
}

/** What changed between two snapshots; null when nothing did (fetchedAt aside). */
export function diffSnapshots(prev: Snapshot | null, next: Snapshot): SnapshotDelta | null {
  const { upserts, removed } = diffRows(prev?.tasks ?? [], next.tasks)
  const lanes = diffRows(prev?.lanes ?? [], next.lanes)
  const feed = JSON.stringify(prev?.feed) === JSON.stringify(next.feed) ? null : next.feed
  const bots = JSON.stringify(prev?.bots) === JSON.stringify(next.bots) ? null : next.bots
  const errorsChanged = JSON.stringify(prev?.errors ?? []) !== JSON.stringify(next.errors)
  const scopeChanged = prev?.includeClosed !== next.includeClosed
  if (!upserts.length && !removed.length && !lanes.upserts.length && !lanes.removed.length && !feed && !bots && !errorsChanged && !scopeChanged) return null
  return {
    fetchedAt: next.fetchedAt,
    includeClosed: next.includeClosed,
    upserts,
    removed,
    laneUpserts: lanes.upserts,
    laneRemoved: lanes.removed,
    feed,
    bots,
    errors: next.errors
  }
}

/** The panel's side of diffSnapshots: the snapshot after a delta, in task order. */
export function applyDelta(prev: Snapshot | null, delta: SnapshotDelta): Snapshot {
  const tasks = new Map((prev?.tasks ?? []).map((t) => [t.id, t]))
  for (const id of delta.removed) tasks.delete(id)
  for (const t of delta.upserts) tasks.set(t.id, t)
  const lanes = new Map((prev?.lanes ?? []).map((l) => [l.id, l]))
  for (const id of delta.laneRemoved ?? []) lanes.delete(id)
  for (const l of delta.laneUpserts ?? []) lanes.set(l.id, l)
  return {
    fetchedAt: delta.fetchedAt,
    includeClosed: delta.includeClosed,
    bots: delta.bots ?? prev?.bots ?? [],
    tasks: [...tasks.values()].sort(taskOrder),
    lanes: [...lanes.values()].sort(laneOrder),
    feed: delta.feed ?? prev?.feed ?? [],
    errors: delta.errors
  }
}

export { itemKey }
