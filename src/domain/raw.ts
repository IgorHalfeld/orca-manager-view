// What the orca and gh CLIs print with --json, as far as this plugin reads it. Shapes were taken
// from Orca 1.4.292 output; fields marked "unseen" never appeared in real output, so their
// parsing is defensive.

export interface RawBot {
  id?: string
  name: string
  agent?: string
  paused?: boolean
  specialty?: string
}

export interface RawPrInfo {
  shown?: boolean
  ref: string
  number: number
  url: string
  /** open | draft | merged | closed */
  state: string
  checks: string | null
  review: string | null
  title: string
  checkedAt?: number
}

export type RawLink =
  | { kind: 'pr'; ref: string; pr?: RawPrInfo | null }
  | { kind: 'url'; ref: string }
  | { kind: 'file'; ref: string }
  | {
      kind: 'dispatch'
      ref: string
      latest?: string | null
      title?: string
      state?: string
      agent?: string | null
      startedAt?: number | null
      settledAt?: number | null
      report?: { subject?: string; body?: string } | null
      pr?: RawPrInfo | null
    }

export interface RawItem {
  uid?: string
  number: number
  owner?: { botId?: string; name?: string }
  assignee?: { kind?: string; name?: string }
  title: string
  description?: string | null
  doneMeans?: string | null
  status: string
  chat?: { id: string; kind?: string; title?: string | null } | null
  question?: { eventId?: string; text?: string; gist?: string } | null
  closeNote?: string | null
  /** unseen: always null in real output. Read as a string or an object with a note. */
  wait?: unknown
  links?: RawLink[]
  lastEventId?: string
  lastActivityAt?: number
  createdAt?: number
  updatedAt?: number
  closedAt?: number | null
}

export interface RawItemEvent {
  id: string
  kind: string
  actor?: { kind?: string; botId?: string; chatId?: string }
  data?: { text?: string; from?: string; to?: string; links?: string[] } & Record<string, unknown>
  at: number
}

export interface RawChat {
  id: string
  title: string | null
  lastActivityAt?: number
  home?: boolean
  /** Whose Home it is ("owner"). */
  homeOf?: string | null
  /** The chat the command ran from. */
  self?: boolean
  closed?: boolean
  /** The last message the chat was asked, headed "From: <name> (<handle>) (<type>)". Only its handle is read. */
  lastAsked?: string | null
  lastSaid?: string | null
  /** The handle from lastAsked, parsed once by the worker; lastAsked and lastSaid are then dropped. */
  askedBy?: string | null
}

/** `orca orchestration inbox --full --json` message. */
export interface RawMessage {
  id: string
  run_id?: string | null
  from_handle: string | null
  to_handle: string | null
  subject: string
  body?: string
  type: string
  priority?: string
  thread_id: string | null
  /** A JSON string such as {"taskId":..,"dispatchId":..}. */
  payload?: string | null
  read?: number
  created_at: string
}

/** `orca orchestration worker-list --json` row. */
export interface RawWorker {
  dispatchId: string
  taskId?: string
  state?: string
  terminal?: string | null
  agent?: string | null
}

/** unseen: no gate existed while this was written. Read defensively. */
export interface RawGate {
  id?: string
  status?: string
  question?: string
  task_id?: string
  taskId?: string
  created_at?: string | number
  createdAt?: string | number
}

/** `gh pr view --json state,isDraft,reviewDecision,statusCheckRollup,...`. */
export interface RawGhPr {
  number: number
  url: string
  title: string
  state: 'OPEN' | 'CLOSED' | 'MERGED'
  isDraft: boolean
  reviewDecision: string | null
  statusCheckRollup: { status?: string; conclusion?: string | null; state?: string }[] | null
  mergedAt?: string | null
}

/** Everything one poll read, per source. A source that failed is missing and named in `errors`. */
export interface RawInputs {
  bots: RawBot[]
  /** By bot name. */
  items: Record<string, RawItem[]>
  /** By bot name. */
  chats: Record<string, RawChat[]>
  /** By item key `<bot>#<number>`: the newest events `item show` gave. */
  events: Record<string, RawItemEvent[]>
  messages: RawMessage[]
  workers: RawWorker[]
  /** By run id. */
  gates: Record<string, RawGate[]>
  /** By PR ref `owner/repo#n`. */
  gh: Record<string, { pr: RawGhPr; at: number }>
  /** Live agent states by chat (session) id. */
  agentStates: Record<string, 'working' | 'blocked' | 'waiting' | 'done'>
  errors: { source: string; message: string }[]
}
