// Orchestration mail -> who sent it, who got it, which task it belongs to, and whether it was
// answered. Pure. Handle formats seen in `orca orchestration inbox --full --json` (Orca 1.4.292):
//   orca_session_id:<uuid>   a bot chat; the uuid is the id `orca bot chats` prints
//   dispatch:ctx_<id>        a worker's Dispatch; items link it as {kind:'dispatch', ref}
//   structworker_<uuid>      a worker's terminal; worker-list maps it to its dispatchId
//   run:run_<id>             a Run's coordinator mailbox
//   orca:items               Orca itself (item updates)
import type { RawChat, RawItem, RawMessage, RawWorker } from './raw'

export type Endpoint =
  | { kind: 'chat'; chatId: string; bot: string | null; title: string | null; home: boolean }
  | { kind: 'dispatch'; ref: string }
  | { kind: 'run'; runId: string }
  | { kind: 'system'; name: string }
  | { kind: 'unknown'; handle: string }

export interface ChatRef {
  bot: string
  title: string | null
  home: boolean
}

export interface Index {
  /** Chat id -> its bot. */
  chats: Map<string, ChatRef>
  /** Dispatch ref (and its `latest`) -> item key. */
  dispatchItem: Map<string, string>
  /** Dispatch ref -> the title an item gave its link. */
  dispatchTitle: Map<string, string>
  /** Worker terminal (structworker_…) -> dispatch ref. */
  terminalDispatch: Map<string, string>
  /** Item key -> item, and the bot that owns it. */
  items: Map<string, { item: RawItem; bot: string }>
}

export const itemKey = (bot: string, number: number) => `${bot}#${number}`

export function buildIndex(items: Record<string, RawItem[]>, chats: Record<string, RawChat[]>, workers: RawWorker[]): Index {
  const index: Index = {
    chats: new Map(),
    dispatchItem: new Map(),
    dispatchTitle: new Map(),
    terminalDispatch: new Map(),
    items: new Map()
  }
  for (const [bot, list] of Object.entries(chats)) {
    for (const c of list) index.chats.set(c.id, { bot, title: c.title, home: Boolean(c.home) })
  }
  for (const [bot, list] of Object.entries(items)) {
    for (const item of list) {
      const key = itemKey(bot, item.number)
      index.items.set(key, { item, bot })
      // An item's own chat is that bot's, even when `bot chats` did not list it (closed chats).
      if (item.chat && !index.chats.has(item.chat.id)) {
        index.chats.set(item.chat.id, { bot, title: item.chat.title ?? null, home: item.chat.kind === 'home' })
      }
      for (const link of item.links ?? []) {
        if (link.kind !== 'dispatch') continue
        for (const ref of [link.ref, link.latest]) if (ref) index.dispatchItem.set(ref, key)
        if (link.title) index.dispatchTitle.set(link.ref, link.title)
      }
    }
  }
  for (const w of workers) if (w.terminal) index.terminalDispatch.set(w.terminal, w.dispatchId)
  return index
}

export function parseHandle(handle: string | null, index: Index): Endpoint {
  if (!handle) return { kind: 'unknown', handle: '' }
  if (handle.startsWith('orca_session_id:')) {
    const chatId = handle.slice('orca_session_id:'.length).toLowerCase()
    const chat = index.chats.get(chatId)
    return { kind: 'chat', chatId, bot: chat?.bot ?? null, title: chat?.title ?? null, home: chat?.home ?? false }
  }
  if (handle.startsWith('dispatch:')) return { kind: 'dispatch', ref: handle.slice('dispatch:'.length) }
  if (handle.startsWith('structworker_')) {
    const ref = index.terminalDispatch.get(handle)
    return ref ? { kind: 'dispatch', ref } : { kind: 'unknown', handle }
  }
  if (handle.startsWith('run:')) return { kind: 'run', runId: handle.slice('run:'.length) }
  if (handle.startsWith('orca:')) return { kind: 'system', name: handle.slice('orca:'.length) }
  return { kind: 'unknown', handle }
}

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

export function payloadDispatch(message: RawMessage): string | null {
  if (!message.payload) return null
  try {
    const parsed = JSON.parse(message.payload) as { dispatchId?: unknown }
    return typeof parsed.dispatchId === 'string' ? parsed.dispatchId : null
  } catch {
    return null
  }
}

export const messageAt = (m: RawMessage): number => {
  const at = Date.parse(m.created_at)
  return Number.isFinite(at) ? at : 0
}

/** Which item each message belongs to (rules in matchMessages), and each run's item. */
export interface Matching {
  byMessage: Map<string, string>
  byRun: Map<string, string>
}

/**
 * Matches each message to at most one item, in this order (README "Matching mail to tasks"):
 *  1. its payload's dispatchId, or a dispatch / worker endpoint, is a dispatch an item links;
 *  2. its run (run_id or a run: endpoint) was matched to an item by rule 1;
 *  3. it replies (thread_id) to a matched message;
 *  4. an endpoint is an item's chat: the only item in that chat, or the one whose Linear key or
 *     linked PR number the subject names (items in the sender's chat first, then the newest).
 */
export function matchMessages(messages: RawMessage[], index: Index, keyOf: (itemKey: string) => string | null): Matching {
  const byMessage = new Map<string, string>()
  const byRun = new Map<string, string>()
  const runOf = (m: RawMessage, from: Endpoint, to: Endpoint): string | null => {
    if (m.run_id && m.run_id !== 'run_unbound') return m.run_id
    if (from.kind === 'run') return from.runId
    if (to.kind === 'run') return to.runId
    return null
  }
  const parsed = messages.map((m) => ({ m, from: parseHandle(m.from_handle, index), to: parseHandle(m.to_handle, index) }))

  // Rule 1, and the runs it reveals.
  for (const { m, from, to } of parsed) {
    const refs = [payloadDispatch(m), from.kind === 'dispatch' ? from.ref : null, to.kind === 'dispatch' ? to.ref : null]
    const hit = refs.map((r) => (r ? index.dispatchItem.get(r) : undefined)).find(Boolean)
    if (!hit) continue
    byMessage.set(m.id, hit)
    const run = runOf(m, from, to)
    if (run && !byRun.has(run)) byRun.set(run, hit)
  }
  // Rules 2-4, oldest first so a thread root is matched before its replies.
  const ordered = [...parsed].sort((a, b) => messageAt(a.m) - messageAt(b.m))
  for (const { m, from, to } of ordered) {
    if (byMessage.has(m.id)) continue
    const run = runOf(m, from, to)
    const viaRun = run ? byRun.get(run) : undefined
    const viaThread = m.thread_id ? byMessage.get(m.thread_id) : undefined
    const hit = viaRun ?? viaThread ?? byChat(m, from, to, index, keyOf)
    if (hit) byMessage.set(m.id, hit)
  }
  return { byMessage, byRun }
}

function byChat(m: RawMessage, from: Endpoint, to: Endpoint, index: Index, keyOf: (k: string) => string | null): string | undefined {
  const chatIds = [from, to].filter((e): e is Extract<Endpoint, { kind: 'chat' }> => e.kind === 'chat').map((e) => e.chatId)
  if (!chatIds.length) return undefined
  const inChat = (chatId: string) =>
    [...index.items.entries()].filter(([, v]) => v.item.chat?.id === chatId && v.item.chat?.kind !== 'home')
  const candidates = chatIds.flatMap(inChat)
  const mentioned = candidates.filter(([key, v]) => mentions(m.subject, keyOf(key), v.item))
  if (mentioned.length) {
    const fromChat = from.kind === 'chat' ? from.chatId : null
    return [...mentioned].sort(
      (a, b) =>
        Number(b[1].item.chat?.id === fromChat) - Number(a[1].item.chat?.id === fromChat) ||
        (b[1].item.updatedAt ?? 0) - (a[1].item.updatedAt ?? 0)
    )[0][0]
  }
  // A dedicated chat with exactly one item: everything said there is about it.
  for (const chatId of chatIds) {
    const only = inChat(chatId)
    if (only.length === 1) return only[0][0]
  }
  return undefined
}

function mentions(subject: string, key: string | null, item: RawItem): boolean {
  if (key && subject.includes(key)) return true
  for (const link of item.links ?? []) {
    const pr = 'pr' in link ? link.pr : null
    if (pr && new RegExp(`#${pr.number}\\b`).test(subject)) return true
  }
  return false
}

/** A short name for an endpoint: the bot (and chat when not its Home), the worker, the run. */
export function labelOf(e: Endpoint, index: Index, matching: Matching): string {
  switch (e.kind) {
    case 'chat':
      if (!e.bot) return `chat ${e.chatId.slice(0, 8)}`
      return e.home || !e.title ? e.bot : `${e.bot} · ${cut(e.title, 32)}`
    case 'dispatch': {
      const title = index.dispatchTitle.get(e.ref)
      return title ? `worker: ${cut(title, 32)}` : `worker ${e.ref}`
    }
    case 'run': {
      const key = matching.byRun.get(e.runId)
      const owner = key ? index.items.get(key)?.bot : undefined
      return owner ? `${owner} (coordinator)` : `run ${e.runId}`
    }
    case 'system':
      return `Orca ${e.name}`
    default:
      return e.handle ? cut(e.handle, 24) : 'unknown'
  }
}

/** First reply in a message's thread (thread_id), by time. */
export function repliesByThread(messages: RawMessage[]): Map<string, number> {
  const first = new Map<string, number>()
  for (const m of messages) {
    if (!m.thread_id) continue
    const at = messageAt(m)
    const prev = first.get(m.thread_id)
    if (prev === undefined || at < prev) first.set(m.thread_id, at)
  }
  return first
}

/**
 * When a question or handoff was answered: the first reply in its thread; for a handoff to a
 * Dispatch, also the first later message that Dispatch sent (its worker_done or status). Null: not yet.
 */
export function answeredAt(m: RawMessage, all: RawMessage[], replies: Map<string, number>, index: Index): number | null {
  const reply = replies.get(m.id) ?? null
  const to = parseHandle(m.to_handle, index)
  if (to.kind !== 'dispatch') return reply
  const at = messageAt(m)
  let later: number | null = null
  for (const other of all) {
    const from = parseHandle(other.from_handle, index)
    const sent = (from.kind === 'dispatch' && from.ref === to.ref) || payloadDispatch(other) === to.ref
    const t = messageAt(other)
    if (sent && other.id !== m.id && t >= at && (later === null || t < later)) later = t
  }
  if (reply === null) return later
  return later === null ? reply : Math.min(reply, later)
}

/** The bot behind an endpoint (a chat's bot; for a worker or run, the bot whose task it serves) and the worker ref. */
export function endOf(e: Endpoint, index: Index, matching: Matching): { bot: string | null; worker: string | null } {
  switch (e.kind) {
    case 'chat':
      return { bot: e.bot, worker: null }
    case 'dispatch': {
      const key = index.dispatchItem.get(e.ref)
      return { bot: key ? index.items.get(key)?.bot ?? null : null, worker: e.ref }
    }
    case 'run': {
      const key = matching.byRun.get(e.runId)
      return { bot: key ? index.items.get(key)?.bot ?? null : null, worker: null }
    }
    default:
      return { bot: null, worker: null }
  }
}
