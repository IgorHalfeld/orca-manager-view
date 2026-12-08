// Polls the CLIs while a panel holds a watch lease, builds the snapshot, and posts what changed.
// Items and mail have no plugin events, so they are read every POLL_MS; slower sources are cached
// for their TTL. Nothing runs while no panel is open.
import { askedByHandle } from '../domain/lanes'
import { buildSnapshot, diffSnapshots, isOpen, livePrRefs } from '../domain/snapshot'
import { itemKey } from '../domain/messages'
import type { RawBot, RawChat, RawGate, RawGhPr, RawInputs, RawItem, RawItemEvent, RawMessage, RawWorker } from '../domain/raw'
import type { Snapshot, SnapshotDelta, SourceError } from '../protocol'
import * as cli from './orca-cli'

export const POLL_MS = 5_000
/** After the last lease ends, keep polling this long so a renewing panel sees no gap. */
export const GRACE_MS = 10_000
export const TTL = { bots: 60_000, chats: 15_000, workers: 30_000, gates: 30_000, gh: 60_000 }
const EVENTS_KEPT = 10

export interface Sources {
  bots(): Promise<RawBot[]>
  items(bot: string, all: boolean): Promise<RawItem[]>
  chats(bot: string, all: boolean): Promise<RawChat[]>
  itemEvents(number: number, after?: string): Promise<RawItemEvent[]>
  inbox(): Promise<RawMessage[]>
  workers(): Promise<RawWorker[]>
  gates(run: string): Promise<RawGate[]>
  pr(ref: string): Promise<RawGhPr>
}

export const cliSources: Sources = {
  bots: cli.fetchBots,
  items: cli.fetchItems,
  chats: cli.fetchChats,
  itemEvents: cli.fetchItemEvents,
  inbox: cli.fetchInbox,
  workers: cli.fetchWorkers,
  gates: cli.fetchGates,
  pr: cli.fetchPr
}

export interface PollerDeps {
  sources: Sources
  now: () => number
  loadSnapshot: () => Promise<Snapshot | null>
  saveSnapshot: (s: Snapshot) => Promise<void>
  post: (delta: SnapshotDelta) => void
  settings: () => Promise<{ staleMinutes: number; linearWorkspace: string }>
  log: (message: string) => void
}

interface Cached<T> {
  at: number
  value: T
}

const errorText = (e: unknown) => String((e as Error)?.message ?? e)
const sourceOf = (e: unknown, fallback: string) => (e instanceof cli.CliError ? e.source : fallback)

export class Poller {
  private leases = new Map<number, boolean>()
  private graceUntil = 0
  private timer: ReturnType<typeof setTimeout> | null = null
  private inflight: Promise<Snapshot> | null = null
  private last: Snapshot | null = null
  private loaded = false
  private stopped = false
  private wantClosed = false
  private bots: Cached<RawBot[]> | null = null
  private items = new Map<string, RawItem[]>()
  private chats = new Map<string, Cached<RawChat[]>>()
  /** Per chat, what was read from it at its lastActivityAt: only chats that moved are read again. */
  private chatMemo = new Map<string, { at: number; chat: RawChat }>()
  private workers: Cached<RawWorker[]> | null = null
  private gates = new Map<string, Cached<RawGate[]>>()
  private gh = new Map<string, Cached<RawGhPr>>()
  private events = new Map<string, { lastEventId: string; events: RawItemEvent[] }>()
  private messages: RawMessage[] = []
  readonly agentStates: Record<string, 'working' | 'blocked' | 'waiting' | 'done'> = {}

  constructor(private deps: PollerDeps) {}

  get active(): boolean {
    return !this.stopped && (this.leases.size > 0 || this.deps.now() < this.graceUntil)
  }

  /** The snapshot polled last, or the one storage kept. */
  async current(): Promise<Snapshot | null> {
    if (!this.loaded) {
      this.loaded = true
      this.last ??= await this.deps.loadSnapshot().catch(() => null)
    }
    return this.last
  }

  attach(id: number, includeClosed: boolean): void {
    this.leases.set(id, includeClosed)
    this.wantClosed = [...this.leases.values()].some(Boolean)
    if (!this.timer && !this.inflight) this.schedule(0)
  }

  detach(id: number): void {
    this.leases.delete(id)
    if (!this.leases.size) this.graceUntil = this.deps.now() + GRACE_MS
    else this.wantClosed = [...this.leases.values()].some(Boolean)
  }

  /** An agent changed state: poll soon instead of waiting for the next tick. */
  nudge(): void {
    if (!this.active || this.inflight) return
    this.schedule(1_000)
  }

  stop(): void {
    this.stopped = true
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }

  private schedule(ms: number): void {
    if (this.stopped) return
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.timer = null
      if (!this.active) return
      void this.poll()
        .catch((e) => this.deps.log(`poll failed: ${errorText(e)}`))
        .finally(() => {
          if (this.active && !this.timer) this.schedule(POLL_MS)
        })
    }, ms)
  }

  /** One poll; concurrent callers share it. `force` skips the TTL caches. */
  poll(options: { force?: boolean; includeClosed?: boolean } = {}): Promise<Snapshot> {
    if (options.includeClosed) this.wantClosed = true
    this.inflight ??= this.run(Boolean(options.force)).finally(() => {
      this.inflight = null
    })
    return this.inflight
  }

  private fresh<T>(c: Cached<T> | null | undefined, ttl: number, force: boolean): c is Cached<T> {
    return Boolean(c) && !force && this.deps.now() - c!.at < ttl
  }

  private async run(force: boolean): Promise<Snapshot> {
    const prev = await this.current()
    const now = this.deps.now()
    const errors: SourceError[] = []
    const fail = (fallback: string) => (e: unknown) => {
      errors.push({ source: sourceOf(e, fallback), message: errorText(e) })
    }
    const includeClosed = this.wantClosed
    const { sources } = this.deps

    if (!this.fresh(this.bots, TTL.bots, force)) {
      await sources.bots().then((value) => (this.bots = { at: now, value }), fail('bots'))
    }
    const bots = this.bots?.value ?? []
    if (!bots.length && errors.length) {
      // Nothing to show without bots: keep the last snapshot, with the error.
      const kept: Snapshot = prev ? { ...prev, errors } : { fetchedAt: now, includeClosed, bots: [], tasks: [], lanes: [], feed: [], errors }
      return this.publish(prev, kept)
    }

    await Promise.all([
      ...bots.map((b) => sources.items(b.name, includeClosed).then((v) => this.items.set(b.name, v), fail(`items of ${b.name}`))),
      ...bots.map((b) =>
        this.fresh(this.chats.get(`${b.name}|${includeClosed}`), TTL.chats, force)
          ? null
          : sources.chats(b.name, includeClosed).then((v) => this.chats.set(`${b.name}|${includeClosed}`, { at: now, value: v.map((c) => this.readChat(c)) }), fail(`chats of ${b.name}`))
      ),
      sources.inbox().then((v) => (this.messages = v), fail('inbox')),
      this.fresh(this.workers, TTL.workers, force) ? null : sources.workers().then((v) => (this.workers = { at: now, value: v }), fail('workers'))
    ])
    const items: Record<string, RawItem[]> = {}
    for (const b of bots) items[b.name] = this.items.get(b.name) ?? []
    const openItems = Object.values(items).flat().filter((i) => isOpen(i.status))

    await Promise.all([this.refreshEvents(items, fail), this.refreshPrs(openItems, now, force, fail), this.refreshGates(items, now, force, fail)])

    const settings = await this.deps.settings()
    const inputs: RawInputs = {
      bots,
      items,
      chats: Object.fromEntries(bots.map((b) => [b.name, this.chats.get(`${b.name}|${includeClosed}`)?.value ?? []])),
      events: Object.fromEntries([...this.events].map(([k, v]) => [k, v.events])),
      messages: this.messages,
      workers: this.workers?.value ?? [],
      gates: Object.fromEntries([...this.gates].map(([k, v]) => [k, v.value])),
      gh: Object.fromEntries([...this.gh].map(([k, v]) => [k, { pr: v.value, at: v.at }])),
      agentStates: { ...this.agentStates },
      errors
    }
    const next = buildSnapshot(inputs, {
      now,
      includeClosed,
      staleMs: Math.max(1, settings.staleMinutes) * 60_000,
      linearWorkspace: settings.linearWorkspace
    })
    return this.publish(prev, next)
  }

  /**
   * A chat as the snapshot needs it: lastAsked is read for its sender's handle only, and its text
   * (and lastSaid) is dropped. A chat whose lastActivityAt did not move is not read again.
   */
  private readChat(c: RawChat): RawChat {
    const at = c.lastActivityAt ?? 0
    const memo = this.chatMemo.get(c.id)
    if (memo && memo.at === at && memo.chat.closed === c.closed && memo.chat.title === c.title) return memo.chat
    const { lastAsked, lastSaid: _said, ...rest } = c
    const chat: RawChat = { ...rest, askedBy: askedByHandle(lastAsked) }
    this.chatMemo.set(c.id, { at, chat })
    return chat
  }

  private async publish(prev: Snapshot | null, next: Snapshot): Promise<Snapshot> {
    this.last = next
    const delta = diffSnapshots(prev, next)
    if (delta) {
      await this.deps.saveSnapshot(next).catch((e) => this.deps.log(`could not store the snapshot: ${errorText(e)}`))
      for (const part of splitDelta(delta)) this.deps.post(part)
    }
    return next
  }

  /** `item show` only for open items whose lastEventId moved, with --after the one we have. */
  private async refreshEvents(items: Record<string, RawItem[]>, fail: (s: string) => (e: unknown) => void): Promise<void> {
    const jobs: Promise<unknown>[] = []
    for (const [bot, list] of Object.entries(items)) {
      for (const item of list) {
        if (!isOpen(item.status) || !item.lastEventId) continue
        const key = itemKey(bot, item.number)
        const cached = this.events.get(key)
        if (cached?.lastEventId === item.lastEventId) continue
        jobs.push(
          this.deps.sources.itemEvents(item.number, cached?.lastEventId).then((events) => {
            const all = cached ? [...cached.events, ...events] : events
            this.events.set(key, { lastEventId: item.lastEventId!, events: all.slice(-EVENTS_KEPT) })
          }, fail(`item ${item.number}`))
        )
      }
    }
    await Promise.all(jobs)
  }

  /** `gh pr view` for open or draft PRs of open items, at most once per TTL.gh each. */
  private async refreshPrs(openItems: RawItem[], now: number, force: boolean, fail: (s: string) => (e: unknown) => void): Promise<void> {
    let ghFailed = false
    await Promise.all(
      livePrRefs(openItems).map((ref) =>
        this.fresh(this.gh.get(ref), TTL.gh, force)
          ? null
          : this.deps.sources.pr(ref).then(
              (value) => this.gh.set(ref, { at: now, value }),
              (e) => {
                // One gh error says it all (missing, signed out); keep the rest quiet.
                if (!ghFailed) fail('gh')(e)
                ghFailed = true
              }
            )
      )
    )
  }

  /** Gates for the runs mail ties to open items (fetched by run: the worker has no terminal). */
  private async refreshGates(items: Record<string, RawItem[]>, now: number, force: boolean, fail: (s: string) => (e: unknown) => void): Promise<void> {
    const dispatches = new Set<string>()
    for (const item of Object.values(items).flat()) {
      if (!isOpen(item.status)) continue
      for (const l of item.links ?? []) if (l.kind === 'dispatch') dispatches.add(l.ref)
    }
    const runs = new Set<string>()
    for (const m of this.messages) {
      if (!m.run_id || m.run_id === 'run_unbound') continue
      const text = `${m.from_handle} ${m.to_handle} ${m.payload ?? ''}`
      for (const d of dispatches) if (text.includes(d)) runs.add(m.run_id)
    }
    await Promise.all(
      [...runs].map((run) =>
        this.fresh(this.gates.get(run), TTL.gates, force)
          ? null
          : this.deps.sources.gates(run).then((value) => this.gates.set(run, { at: now, value }), fail(`gates of ${run}`))
      )
    )
  }
}

/** Posts are capped at 256 KiB: send big deltas as several, each under ~200 KB. */
export function splitDelta(delta: SnapshotDelta, budget = 200_000): SnapshotDelta[] {
  if (JSON.stringify(delta).length <= budget) return [delta]
  const parts: SnapshotDelta[] = []
  let tasks: SnapshotDelta['upserts'] = []
  let lanes: SnapshotDelta['laneUpserts'] = []
  let size = 0
  const flush = () => {
    const first = parts.length === 0
    parts.push({
      ...delta,
      upserts: tasks,
      removed: first ? delta.removed : [],
      laneUpserts: lanes,
      laneRemoved: first ? delta.laneRemoved : [],
      feed: first ? delta.feed : null,
      bots: first ? delta.bots : null
    })
    tasks = []
    lanes = []
    size = 0
  }
  const rows = [...delta.upserts.map((row) => ({ task: row })), ...delta.laneUpserts.map((row) => ({ lane: row }))]
  for (const row of rows) {
    const n = JSON.stringify(row).length
    if ((tasks.length || lanes.length) && size + n > budget / 2) flush()
    if ('task' in row) tasks.push(row.task)
    else lanes.push(row.lane)
    size += n
  }
  flush()
  return parts
}
