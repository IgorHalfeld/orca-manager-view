// The panel <-> worker contract and the snapshot the panel draws, declared once: src/panel.tsx and
// src/worker.ts both read it.

/** Item statuses `orca bot item list --json` returns. */
export type ItemStatus = 'needs_you' | 'in_progress' | 'waiting' | 'planned' | 'done' | 'canceled'

export type StepKey = 'ticket' | 'validation' | 'pr' | 'checks' | 'review' | 'merged'
/** done: met; active: under way; blocked: stuck on something; todo: not reached; skipped: not seen and not needed any more. */
export type StepState = 'done' | 'active' | 'blocked' | 'todo' | 'skipped'

export interface Step {
  key: StepKey
  label: string
  state: StepState
  /** One short line: "DEV-2699", "MR Code QA checking code · 12m", "#2159 failing". */
  detail: string
  /** When the current state started, if known (ms). */
  since: number | null
}

export type ValidationKind = 'biz' | 'code' | 'schema' | 'review' | 'other'

/** One request a task's chat or workers sent to another bot, and whether it came back. */
export interface Validation {
  messageId: string
  bot: string
  kind: ValidationKind
  subject: string
  askedAt: number
  answeredAt: number | null
}

export interface PrInfo {
  ref: string
  number: number
  url: string
  title: string
  state: 'open' | 'draft' | 'merged' | 'closed'
  /** success | failure | pending | neutral, or null when no checks reported. */
  checks: string | null
  /** APPROVED | CHANGES_REQUESTED | REVIEW_REQUIRED, or null when no review is required. */
  review: string | null
  /** Where these values came from: Orca's own link cache, or a fresh `gh pr view`. */
  source: 'orca' | 'gh'
  checkedAt: number | null
}

export type BlockKind = 'needs_you' | 'waiting' | 'question' | 'gate' | 'checks' | 'changes' | 'escalation'

export interface BlockReason {
  kind: BlockKind
  text: string
  since: number | null
}

export interface WorkerInfo {
  ref: string
  title: string
  state: string
  agent: string | null
}

/** One end of a message in a task's flow: a bot chat, a worker, or something else (a run, Orca). */
export interface FlowEnd {
  /** `chat:<id>`, `worker:<ref>`, or `other:<label>`. A run of this task is its own chat. */
  key: string
  kind: 'chat' | 'worker' | 'other'
  bot: string | null
  /** Chat title (Home for a Home chat), the worker's title, or a short label. */
  label: string
  chatId: string | null
  home: boolean
}

/** A message matched to a task, oldest first. Only the type and ends: subjects stay in the chats. */
export interface FlowMessage {
  id: string
  type: string
  at: number
  from: FlowEnd
  to: FlowEnd
  /** For a question or handoff: when it was answered, or null while it waits. Undefined for other types. */
  answeredAt?: number | null
}

export interface TaskRow {
  /** `<bot>#<number>`: item numbers are per Orca, but the bot keeps it readable. */
  id: string
  number: number
  bot: string
  title: string
  status: ItemStatus
  open: boolean
  linearKey: string | null
  linearUrl: string | null
  chat: { id: string; title: string; home: boolean } | null
  /** Where the task started: its bot's Home chat, when the task has a chat of its own. */
  origin: { id: string; title: string } | null
  /** Its messages between chats and workers, oldest first (the newest FLOW_SIZE). */
  flow: FlowMessage[]
  /** Live agent state of the chat's terminal, from agent.status.changed, when Orca tied it to this chat. */
  chatState: 'working' | 'blocked' | 'waiting' | 'done' | null
  steps: Step[]
  blocked: BlockReason[]
  validations: Validation[]
  prs: PrInfo[]
  workers: WorkerInfo[]
  comments: { at: number; text: string }[]
  updatedAt: number
  closedAt: number | null
}

export interface FeedEntry {
  id: string
  type: string
  from: string
  to: string
  subject: string
  at: number
  /** The bot at each end: the chat's bot, or the bot whose task the worker or run serves. */
  fromBot: string | null
  toBot: string | null
  /** The worker (dispatch ref) at each end, when it is one. */
  fromWorker: string | null
  toWorker: string | null
  /** The task the message was matched to, if any. */
  taskId: string | null
  answered: boolean | null
}

export interface BotInfo {
  name: string
  specialty: string
  paused: boolean
  open: number
}

export interface SourceError {
  source: string
  message: string
}

export interface Snapshot {
  fetchedAt: number
  includeClosed: boolean
  bots: BotInfo[]
  tasks: TaskRow[]
  feed: FeedEntry[]
  errors: SourceError[]
}

/** What the worker posts after a poll that changed something. */
export interface SnapshotDelta {
  fetchedAt: number
  includeClosed: boolean
  upserts: TaskRow[]
  removed: string[]
  /** The whole feed when it changed, else null. */
  feed: FeedEntry[] | null
  bots: BotInfo[] | null
  errors: SourceError[]
}

export type Scope = 'open' | 'recent'

export interface Filters {
  bot: string
  onlyBlocked: boolean
  scope: Scope
}

export const DEFAULT_FILTERS: Filters = { bot: '', onlyBlocked: false, scope: 'open' }

export const STORAGE_KEYS = {
  snapshot: 'snapshot',
  filters: 'filters'
} as const

declare module 'orca' {
  interface PluginRequests {
    /** The last snapshot (storage), and a poll starts in the background. */
    'mv.snapshot': { input: { includeClosed: boolean }; output: { snapshot: Snapshot | null } }
    /**
     * Held open while the panel is: the worker polls only while one is pending, and answers after
     * `holdMs` so the panel renews it (a request may last at most 120 s). Its signal aborts when the panel closes.
     */
    'mv.watch': { input: { includeClosed: boolean; holdMs?: number }; output: { renew: true } }
    /** Polls now and answers the fresh snapshot. */
    'mv.refresh': { input: { includeClosed: boolean }; output: { snapshot: Snapshot } }
    /** `orca bot chats open <chat> --bot <bot> --focus`. */
    'mv.openChat': { input: { bot: string; chatId: string }; output: { ok: boolean; message: string } }
  }
  interface PluginPanelEvents {
    'mv.changed': SnapshotDelta
  }
}
