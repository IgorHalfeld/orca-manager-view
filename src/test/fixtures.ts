// CLI output in the shapes Orca 1.4.292 and gh print with --json, trimmed to what the plugin reads,
// with made-up content. `fakeRunner` answers the worker's child processes from it.
import type { RawInputs, RawBot, RawChat, RawGate, RawGhPr, RawItem, RawItemEvent, RawMessage, RawWorker } from '../domain/raw'
import type { Run } from '../worker/exec'

export const NOW = 1_796_700_000_000
const MIN = 60_000
const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z')

export const PO = 'MR Product Owner'
export const BIZ = 'MR QA'
export const CODE = 'MR Code QA'
export const DATA = 'MR Data QA'
export const CHAD = 'Chad PR Review'

export const BOTS: RawBot[] = [
  { id: 'b-po', name: PO, agent: 'claude', paused: false, specialty: 'Keeps the owner on track with the roadmap.' },
  { id: 'b-biz', name: BIZ, agent: 'claude', paused: false, specialty: "Checks every change against the business rules." },
  { id: 'b-code', name: CODE, agent: 'claude', paused: false, specialty: 'Reviews every change as an experienced engineer before its PR opens.' },
  { id: 'b-data', name: DATA, agent: 'claude', paused: false, specialty: 'Checks changes that add DynamoDB records, keys or indexes.' },
  { id: 'b-chad', name: CHAD, agent: 'claude', paused: false, specialty: 'Reviews pull requests and lists risky changes.' }
]

// Chat ids are what inbox handles carry after `orca_session_id:`.
export const CHATS = {
  story: '11111111-0000-4000-8000-000000000001',
  queue: '11111111-0000-4000-8000-000000000002',
  fresh: '11111111-0000-4000-8000-000000000003',
  timeline: '11111111-0000-4000-8000-000000000004',
  planning: '11111111-0000-4000-8000-000000000005',
  old: '11111111-0000-4000-8000-000000000006',
  gone: '11111111-0000-4000-8000-000000000007',
  bizStory: '22222222-0000-4000-8000-000000000001',
  codeQueue: '33333333-0000-4000-8000-000000000001',
  dataOrphan: '44444444-0000-4000-8000-000000000001',
  chadRun: '55555555-0000-4000-8000-000000000001',
  poHome: '11111111-0000-4000-8000-0000000000a0',
  bizHome: '22222222-0000-4000-8000-0000000000a0',
  codeHome: '33333333-0000-4000-8000-0000000000a0',
  dataHome: '44444444-0000-4000-8000-0000000000a0',
  chadHome: '55555555-0000-4000-8000-0000000000a0'
}

const chat = (id: string, title: string | null, home = false, at = NOW - 10 * MIN, extra: Partial<RawChat> = {}): RawChat => ({
  id,
  title,
  lastActivityAt: at,
  home,
  ...(home ? { homeOf: 'owner' } : {}),
  self: false,
  closed: false,
  lastAsked: null,
  lastSaid: 'Done.',
  ...extra
})
const DAY = 24 * 60 * MIN

export const CHAT_LISTS: Record<string, RawChat[]> = {
  [PO]: [
    chat(CHATS.story, 'Story check hand-over'),
    chat(CHATS.queue, 'Queue messages accept unknown fields'),
    chat(CHATS.fresh, 'Sector lead wait'),
    chat(CHATS.timeline, 'Timeline discussion'),
    // No item: a lane of its own, 3 days old (in 7d, not in 24h).
    chat(CHATS.planning, 'Planning the next rows', false, NOW - 3 * DAY),
    // Older than any window: dropped.
    chat(CHATS.old, 'Old planning', false, NOW - 40 * DAY),
    // Closed: only with "closed" on.
    chat(CHATS.gone, 'Closed chat', false, NOW - 60 * MIN, { closed: true }),
    chat(CHATS.poHome, 'Home', true)
  ],
  [BIZ]: [
    chat(CHATS.bizHome, 'Home', true),
    // Opened with --chat new from the story chat: its lastAsked names the sender.
    chat(CHATS.bizStory, 'MR Product Owner: Biz QA: DEV-2699 story hand-over', false, NOW - 30 * MIN, {
      lastAsked: `──── From: MR PRODUCT OWNER (orca_session_id:${'11111111-0000-4000-8000-000000000001'}) (question) ──── Subject: Biz QA: DEV-2699 story hand-over Please check the 17:00 rule`
    })
  ],
  [CODE]: [
    chat(CHATS.codeHome, 'Home', true),
    // No mail or sender: its Linear key and PR number tie it to the queue lane.
    chat(CHATS.codeQueue, 'MR Product Owner: Code QA: DEV-2700 strict on send (#2160)', false, NOW - 2 * 60 * MIN)
  ],
  [DATA]: [
    chat(CHATS.dataHome, null, true),
    // Nothing ties it to a lane: a short lane of its own.
    chat(CHATS.dataOrphan, 'MR Product Owner: Data QA: DEV-2400 marks store', false, NOW - 2 * DAY)
  ],
  [CHAD]: [chat(CHATS.chadHome, 'Home', true), chat(CHATS.chadRun, 'Review requests run 12', false, NOW - 2 * 60 * MIN)]
}

const pr = (n: number, state: string, checks: string | null, review: string | null, title: string, checkedAt = NOW - 30 * MIN) => ({
  shown: true,
  ref: `acme/backend#${n}`,
  number: n,
  url: `https://github.com/acme/backend/pull/${n}`,
  state,
  checks,
  review,
  title,
  checkedAt
})

const base = (number: number, title: string, status: string, chatId: string | null, chatTitle = 'Chat'): RawItem => ({
  uid: `uid-${number}`,
  number,
  owner: { name: PO },
  assignee: { kind: 'bot', name: PO },
  title,
  description: '',
  doneMeans: '',
  status,
  chat: chatId ? { id: chatId, kind: chatId.endsWith('a0') ? 'home' : 'chat', title: chatTitle } : null,
  question: null,
  closeNote: null,
  wait: null,
  links: [],
  lastEventId: `e${number}0`,
  lastActivityAt: NOW - 20 * MIN,
  createdAt: NOW - 120 * MIN,
  updatedAt: NOW - 20 * MIN,
  closedAt: null
})

export const PO_ITEMS: RawItem[] = [
  {
    // Needs the owner's answer; its PR waits for review.
    ...base(240, 'Copilot fixes and review on the story check PR (#2159)', 'needs_you', CHATS.story, 'Story check hand-over'),
    description: 'Roadmap row 47, DEV-2699.',
    question: { eventId: 'e2032', text: 'Re-send the 17:00 alert when it skips?\n - Leave it\n - Add it', gist: 'Re-send the 17:00 alert when it skips?' },
    links: [
      {
        kind: 'dispatch',
        ref: 'ctx_story',
        latest: null,
        title: 'Rebase #2159 and fix Copilot comments',
        state: 'completed',
        agent: 'claude',
        startedAt: NOW - 100 * MIN,
        settledAt: NOW - 60 * MIN,
        report: { subject: '#2159 rebased, fixes pushed' },
        pr: pr(2159, 'open', 'success', 'REVIEW_REQUIRED', 'DEV-2699 - Story Check Hand-Over')
      }
    ]
  },
  {
    // Checks fail, and Code QA has not answered for 45 minutes; Biz QA answered.
    ...base(241, 'Queue messages accept unknown fields', 'in_progress', CHATS.queue, 'Queue messages accept unknown fields'),
    description: 'DEV-2700, see https://linear.app/acme/issue/DEV-2700/queue-messages',
    links: [
      { kind: 'url', ref: 'https://linear.app/acme/issue/DEV-2700/queue-messages' },
      {
        kind: 'dispatch',
        ref: 'ctx_queue',
        latest: null,
        title: 'Make queue messages strict on send',
        state: 'working',
        agent: 'claude',
        startedAt: NOW - 90 * MIN,
        settledAt: null,
        report: null,
        pr: null
      },
      { kind: 'pr', ref: 'acme/backend#2160', pr: pr(2160, 'open', 'failure', null, 'DEV-2700 - Queue Messages Accept Unknown Fields') }
    ]
  },
  {
    // No ticket or PR yet; Data QA was asked 5 minutes ago from the chat itself.
    ...base(242, 'Sector lead waits for its group piece', 'in_progress', CHATS.fresh, 'Sector lead wait'),
    updatedAt: NOW - 5 * MIN
  },
  {
    ...base(243, 'Deploy the env vars', 'waiting', CHATS.timeline, 'Timeline discussion'),
    description: 'DEV-2698',
    wait: { note: 'Owner creates the 6 secrets in GitHub' }
  },
  {
    ...base(244, 'Decide the shared series pipeline', 'planned', CHATS.timeline, 'Timeline discussion'),
    updatedAt: NOW - 300 * MIN
  },
  {
    // Closed yesterday: shown with "recently closed".
    ...base(200, 'Scan uses the clock for the day', 'done', CHATS.poHome, 'Home'),
    closeNote: 'Merged',
    closedAt: NOW - 24 * 60 * MIN,
    updatedAt: NOW - 24 * 60 * MIN,
    links: [{ kind: 'pr', ref: 'acme/backend#2150', pr: pr(2150, 'merged', 'success', 'APPROVED', 'DEV-2643 - Scan Uses the Clock') }]
  },
  {
    // Closed ten days ago: never shown.
    ...base(150, 'Old work', 'done', CHATS.poHome, 'Home'),
    closedAt: NOW - 10 * 24 * 60 * MIN
  }
]

export const CHAD_ITEMS: RawItem[] = [
  {
    ...base(300, 'Review acme/backend #2159', 'in_progress', CHATS.chadHome, 'Home'),
    owner: { name: CHAD },
    assignee: { kind: 'bot', name: CHAD },
    links: [{ kind: 'pr', ref: 'acme/backend#2159', pr: pr(2159, 'open', 'success', 'REVIEW_REQUIRED', 'DEV-2699 - Story Check Hand-Over') }]
  }
]

export const ITEMS: Record<string, RawItem[]> = { [PO]: PO_ITEMS, [BIZ]: [], [CODE]: [], [DATA]: [], [CHAD]: CHAD_ITEMS }

const msg = (id: string, type: string, from: string, to: string, subject: string, at: number, extra: Partial<RawMessage> = {}): RawMessage => ({
  id,
  run_id: 'run_unbound',
  from_handle: from,
  to_handle: to,
  subject,
  body: '',
  type,
  priority: 'normal',
  thread_id: null,
  payload: null,
  read: 1,
  created_at: iso(at),
  ...extra
})

const s = (chatId: string) => `orca_session_id:${chatId}`

/** Newest first, as inbox prints them. */
export const MESSAGES: RawMessage[] = [
  // 242: the chat asks Data QA directly, 5 minutes ago: validation under way.
  msg('m9', 'question', s(CHATS.fresh), s(CHATS.dataHome), 'Data QA: sector lead wait record', NOW - 5 * MIN),
  // 241: a worker asks the coordinator, which answers.
  msg('m8', 'status', 'run:run_queue', 'dispatch:ctx_queue', 'Re: Question', NOW - 15 * MIN, { run_id: 'run_queue', thread_id: 'm7' }),
  msg('m7', 'question', 'dispatch:ctx_queue', 'run:run_queue', 'Question', NOW - 16 * MIN, { run_id: 'run_queue' }),
  // 241: Biz QA answered, Code QA did not (45 minutes).
  msg('m6', 'status', s(CHATS.bizHome), 'structworker_q1', 'Re: Biz QA: DEV-2700', NOW - 40 * MIN, { run_id: 'run_queue', thread_id: 'm4' }),
  msg('m5', 'question', 'structworker_q1', s(CHATS.codeHome), 'Code QA: DEV-2700 strict on send (#2160)', NOW - 45 * MIN, { run_id: 'run_queue' }),
  msg('m4', 'question', 'structworker_q1', s(CHATS.bizHome), 'Biz QA: DEV-2700 queue messages', NOW - 50 * MIN, { run_id: 'run_queue' }),
  // 240: the worker finished.
  msg('m3', 'worker_done', 'structworker_s1', 'run:run_story', '#2159 rebased, fixes pushed', NOW - 60 * MIN, {
    run_id: 'run_story',
    payload: JSON.stringify({ taskId: 'task_1', dispatchId: 'ctx_story', outcome: 'succeeded' })
  }),
  // Chat to chat about #2159, no run: matched by the PR number in the subject.
  msg('m2', 'question', s(CHATS.story), s(CHATS.chadHome), 'Review acme/backend #2159 (report to me only)', NOW - 70 * MIN),
  msg('m1', 'status', s(CHATS.chadHome), s(CHATS.story), 'Re: Review acme/backend #2159', NOW - 55 * MIN, { thread_id: 'm2' })
]

export const WORKERS: RawWorker[] = [
  { dispatchId: 'ctx_queue', taskId: 'task_2', state: 'ready', terminal: 'structworker_q1', agent: 'claude' },
  { dispatchId: 'ctx_story', taskId: 'task_1', state: 'completed', terminal: 'structworker_s1', agent: 'claude' }
]

export const GATES: Record<string, RawGate[]> = {
  run_queue: [{ id: 'gate_1', status: 'pending', question: 'Ship strict-on-send before the deploy freeze?', created_at: iso(NOW - 10 * MIN) }],
  run_story: []
}

export const EVENTS: Record<number, RawItemEvent[]> = {
  240: [
    { id: 'e2017', kind: 'commented', actor: { kind: 'bot' }, data: { text: 'Copilot: fix 5 of 6 comments.' }, at: NOW - 95 * MIN },
    { id: 'e2033', kind: 'status', actor: { kind: 'bot' }, data: { from: 'in_progress', to: 'needs_you' }, at: NOW - 21 * MIN },
    { id: 'e2400', kind: 'commented', actor: { kind: 'bot' }, data: { text: 'Chad: safe to merge once tests are green.' }, at: NOW - 20 * MIN }
  ]
}

/** gh is newer than Orca's cache for #2159: review now requests changes. */
export const GH: Record<string, RawGhPr> = {
  'acme/backend#2159': {
    number: 2159,
    url: 'https://github.com/acme/backend/pull/2159',
    title: 'DEV-2699 - Story Check Hand-Over',
    state: 'OPEN',
    isDraft: false,
    reviewDecision: 'CHANGES_REQUESTED',
    statusCheckRollup: [{ status: 'COMPLETED', conclusion: 'SUCCESS' }]
  },
  'acme/backend#2160': {
    number: 2160,
    url: 'https://github.com/acme/backend/pull/2160',
    title: 'DEV-2700 - Queue Messages Accept Unknown Fields',
    state: 'OPEN',
    isDraft: false,
    reviewDecision: null,
    statusCheckRollup: [
      { status: 'COMPLETED', conclusion: 'SUCCESS' },
      { status: 'COMPLETED', conclusion: 'FAILURE' }
    ]
  }
}

const ok = (result: unknown) => JSON.stringify({ id: 'x', ok: true, result })

export interface FakeWorld {
  bots: RawBot[]
  items: Record<string, RawItem[]>
  chats: Record<string, RawChat[]>
  messages: RawMessage[]
  workers: RawWorker[]
  gates: Record<string, RawGate[]>
  events: Record<number, RawItemEvent[]>
  gh: Record<string, RawGhPr>
}

export const world = (): FakeWorld =>
  structuredClone({ bots: BOTS, items: ITEMS, chats: CHAT_LISTS, messages: MESSAGES, workers: WORKERS, gates: GATES, events: EVENTS, gh: GH })

const argOf = (args: string[], flag: string) => {
  const i = args.indexOf(flag)
  return i >= 0 ? args[i + 1] : undefined
}

/**
 * A child-process runner that answers the orca and gh commands the worker runs from `w`, and
 * records each call. `fail` makes matching commands fail as the real CLI does.
 */
export function fakeRunner(w: FakeWorld, options: { fail?: (file: string, args: string[]) => Error | null } = {}) {
  const calls: string[] = []
  const run: Run = async (file, args) => {
    calls.push(`${file.split('/').pop()} ${args.join(' ')}`)
    const failure = options.fail?.(file, args)
    if (failure) throw failure
    if (file.endsWith('gh')) {
      const ref = `${argOf(args, '-R')}#${args[2]}`
      const found = w.gh[ref]
      if (!found) throw Object.assign(new Error('not found'), { code: 1, stderr: 'GraphQL: Could not resolve to a PullRequest' })
      return JSON.stringify(found)
    }
    const cmd = args.filter((a) => !a.startsWith('--')).slice(0, 3).join(' ')
    if (cmd.startsWith('bot list')) return ok({ bots: w.bots, unreachable: [] })
    if (cmd.startsWith('bot item list')) {
      const bot = argOf(args, '--bot')!
      const all = args.includes('--all')
      const items = (w.items[bot] ?? []).filter((i) => all || !['done', 'canceled'].includes(i.status))
      return ok({ botName: bot, items, counts: {} })
    }
    if (cmd.startsWith('bot item show')) {
      const n = Number(args[3])
      const after = argOf(args, '--after')
      const events = w.events[n] ?? []
      const from = after ? events.findIndex((e) => e.id === after) + 1 : 0
      return ok({ item: {}, events: events.slice(from) })
    }
    if (cmd.startsWith('bot chats open')) return ok({ opened: true })
    if (cmd.startsWith('bot chats')) return ok({ bot: argOf(args, '--bot'), chats: w.chats[argOf(args, '--bot')!] ?? [] })
    if (cmd.startsWith('orchestration inbox')) return ok({ messages: w.messages, count: w.messages.length })
    if (cmd.startsWith('orchestration worker-list')) return ok({ workers: w.workers, scope: { source: 'all' } })
    if (cmd.startsWith('orchestration gate-list')) return ok({ runId: argOf(args, '--run'), gates: w.gates[argOf(args, '--run')!] ?? [] })
    throw Object.assign(new Error(`unexpected command: ${args.join(' ')}`), { code: 1, stderr: 'unknown command' })
  }
  return { run, calls }
}

/** A runner where no CLI exists at all. */
export const missingCli: Run = async () => {
  throw Object.assign(new Error('spawn orca ENOENT'), { code: 'ENOENT' })
}

/** The fixture world as one poll would read it, gh answers included unless `withGh` is false. */
export function inputsOf(w: FakeWorld, withGh = true): RawInputs {
  const events: RawInputs['events'] = {}
  for (const [n, list] of Object.entries(w.events)) events[`${PO}#${n}`] = list
  return {
    bots: w.bots,
    items: w.items,
    chats: w.chats,
    events,
    messages: w.messages,
    workers: w.workers,
    gates: w.gates,
    gh: withGh ? Object.fromEntries(Object.entries(w.gh).map(([ref, pr]) => [ref, { pr, at: NOW }])) : {},
    agentStates: {},
    errors: []
  }
}
