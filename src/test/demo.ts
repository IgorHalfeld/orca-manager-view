// A made-up world for the README screenshot (`docs/screenshot.png`, drawn by `scripts/screenshot`).
// The bots, chats, tickets, PRs and messages are invented; nothing here comes from a real Orca.
// It shows one of each thing the diagram draws: a full fan-out to validators with a PR and a
// review asking for changes, a task that needs the owner, a running worker, a PR waiting on CI,
// an unanswered question with its wait, and two short lanes.
import { buildSnapshot } from '../domain/snapshot'
import type { RawBot, RawChat, RawGhPr, RawInputs, RawItem, RawLink, RawMessage, RawPrInfo, RawWorker } from '../domain/raw'
import type { Snapshot } from '../protocol'
import { NOW } from './fixtures'

export const DEMO_NOW = NOW
const MIN = 60_000
const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z')

export const LEAD = 'Roadmap Lead'
const RULES = 'Rules Check'
const CODE = 'Code Check'
const SCHEMA = 'Schema Check'
const REVIEW = 'Review Desk'
const DOCS = 'Docs Writer'
const REPO = 'northwind/web'

const BOTS: RawBot[] = [
  { id: 'd-lead', name: LEAD, agent: 'claude', paused: false, specialty: 'Turns the roadmap into tasks and follows them to merge.' },
  { id: 'd-rules', name: RULES, agent: 'claude', paused: false, specialty: 'Checks each change against the business rules.' },
  { id: 'd-code', name: CODE, agent: 'claude', paused: false, specialty: 'Reads each change as a senior engineer before its PR opens.' },
  { id: 'd-schema', name: SCHEMA, agent: 'claude', paused: false, specialty: 'Checks new tables, columns and indexes.' },
  { id: 'd-review', name: REVIEW, agent: 'claude', paused: false, specialty: 'Reviews pull requests.' },
  { id: 'd-docs', name: DOCS, agent: 'claude', paused: false, specialty: 'Keeps the help center in step with releases.' }
]

const id = (n: number) => `d0000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const C = {
  invoice: id(1),
  trial: id(2),
  invites: id(3),
  search: id(4),
  referral: id(5),
  archive: id(6),
  billing: id(7),
  leadHome: id(100),
  rulesHome: id(101),
  codeHome: id(102),
  schemaHome: id(103),
  reviewHome: id(104),
  docsHome: id(105)
}
const s = (chat: string) => `orca_session_id:${chat}`
const chat = (chatId: string, title: string, home = false): RawChat => ({ id: chatId, title, lastActivityAt: NOW - 5 * MIN, home, closed: false })

const CHATS: Record<string, RawChat[]> = {
  [LEAD]: [
    chat(C.invoice, 'Invoice export currency'),
    chat(C.trial, 'Trial reminder copy'),
    chat(C.invites, 'Invite expiry'),
    chat(C.search, 'Orders search speed'),
    chat(C.referral, 'Referral source'),
    chat(C.archive, 'Notification settings cleanup'),
    chat(C.billing, 'Billing provider switch'),
    chat(C.leadHome, 'Home', true)
  ],
  [RULES]: [chat(C.rulesHome, 'Home', true)],
  [CODE]: [chat(C.codeHome, 'Home', true)],
  [SCHEMA]: [chat(C.schemaHome, 'Home', true)],
  [REVIEW]: [chat(C.reviewHome, 'Home', true)],
  [DOCS]: [chat(C.docsHome, 'Home', true)]
}

const pr = (n: number, state: string, checks: string | null, review: string | null, title: string): RawPrInfo => ({
  shown: true,
  ref: `${REPO}#${n}`,
  number: n,
  url: `https://github.com/${REPO}/pull/${n}`,
  state,
  checks,
  review,
  title,
  checkedAt: NOW - 2 * MIN
})

const dispatch = (ref: string, title: string, state: string, startedAt: number, settledAt: number | null): RawLink => ({
  kind: 'dispatch',
  ref,
  latest: null,
  title,
  state,
  agent: 'claude',
  startedAt,
  settledAt,
  report: null,
  pr: null
})

const item = (number: number, key: string, title: string, status: string, chatId: string, updatedAgo: number, extra: Partial<RawItem> = {}): RawItem => ({
  uid: `demo-${number}`,
  number,
  owner: { name: LEAD },
  assignee: { kind: 'bot', name: LEAD },
  title,
  description: `${key}: ${title}.`,
  doneMeans: '',
  status,
  chat: { id: chatId, kind: 'chat', title },
  question: null,
  closeNote: null,
  wait: null,
  links: [],
  lastEventId: `de${number}`,
  lastActivityAt: NOW - updatedAgo * MIN,
  createdAt: NOW - 300 * MIN,
  updatedAt: NOW - updatedAgo * MIN,
  closedAt: null,
  ...extra
})

const ITEMS: RawItem[] = [
  // The full fan-out: started from Home, a worker asks all three validators, the chat asks for a
  // review of the PR, and the review asks for changes.
  item(51, 'APP-311', 'Invoice export keeps the customer’s currency', 'in_progress', C.invoice, 1, {
    links: [
      dispatch('ctx_invoice', 'Keep the currency in invoice exports', 'completed', NOW - 140 * MIN, NOW - 60 * MIN),
      { kind: 'pr', ref: `${REPO}#482`, pr: pr(482, 'open', 'success', 'CHANGES_REQUESTED', 'APP-311 Invoice export keeps currency') }
    ]
  }),
  // Needs the owner: a draft PR is up, the question sits in the chat.
  item(52, 'APP-318', 'Trial reminder email copy', 'needs_you', C.trial, 9, {
    question: { eventId: 'dq52', text: 'Which subject line?', gist: 'Which subject line?' },
    links: [{ kind: 'pr', ref: `${REPO}#491`, pr: pr(491, 'draft', 'success', null, 'APP-318 Trial reminder copy') }]
  }),
  // A worker is running it now.
  item(53, 'APP-322', 'Team invites expire after seven days', 'in_progress', C.invites, 30, {
    links: [dispatch('ctx_invites', 'Expire team invites after 7 days', 'working', NOW - 35 * MIN, null)]
  }),
  // Validated; the PR waits on CI.
  item(54, 'APP-326', 'Faster search on the orders page', 'in_progress', C.search, 6, {
    links: [{ kind: 'pr', ref: `${REPO}#489`, pr: pr(489, 'open', 'pending', null, 'APP-326 Faster orders search') }]
  }),
  // Schema Check has not answered for 34 minutes.
  item(55, 'APP-329', 'Store the referral source on sign-up', 'in_progress', C.referral, 34),
  // Two short lanes: planned, and waiting on its own note.
  item(56, 'APP-333', 'Archive old notification settings', 'planned', C.archive, 200),
  item(57, 'APP-301', 'Switch to the new billing provider', 'waiting', C.billing, 240, { wait: { note: 'Owner adds the API keys' } })
]

let seq = 0
const msg = (type: string, from: string, to: string, subject: string, ago: number, extra: Partial<RawMessage> = {}): RawMessage => ({
  id: `dm${++seq}`,
  run_id: null,
  from_handle: from,
  to_handle: to,
  subject,
  body: '',
  type,
  priority: 'normal',
  thread_id: null,
  payload: null,
  read: 1,
  created_at: iso(NOW - ago * MIN),
  ...extra
})

/** A question and, unless `answerAgo` is null, its reply. */
function ask(from: string, to: string, subject: string, ago: number, answerAgo: number | null, run: string | null = null): RawMessage[] {
  const q = msg('question', from, to, subject, ago, { run_id: run })
  if (answerAgo === null) return [q]
  return [q, msg('status', to, from, `Re: ${subject}`, answerAgo, { run_id: run, thread_id: q.id })]
}

function messages(): RawMessage[] {
  seq = 0
  const invoiceWorker = 'structworker_invoice'
  const invitesWorker = 'structworker_invites'
  const list: RawMessage[] = [
    // APP-311
    ...ask(s(C.leadHome), s(C.invoice), 'APP-311: pick up invoice currency', 150, 148),
    msg('handoff', s(C.invoice), 'dispatch:ctx_invoice', 'APP-311: keep the currency in exports', 140, { run_id: 'run_invoice' }),
    ...ask(invoiceWorker, s(C.rulesHome), 'Biz QA: APP-311 currency rules', 130, 121, 'run_invoice'),
    ...ask(invoiceWorker, s(C.codeHome), 'Code QA: APP-311 export writer', 127, 109, 'run_invoice'),
    ...ask(invoiceWorker, s(C.schemaHome), 'Data QA: APP-311 currency column', 125, 114, 'run_invoice'),
    msg('worker_done', invoiceWorker, s(C.invoice), 'APP-311 PR #482 opened', 60, {
      run_id: 'run_invoice',
      payload: JSON.stringify({ taskId: 'task_invoice', dispatchId: 'ctx_invoice', outcome: 'succeeded' })
    }),
    ...ask(s(C.invoice), s(C.reviewHome), `Review ${REPO} #482 (APP-311)`, 40, 0.5),
    // APP-318
    ...ask(s(C.trial), s(C.rulesHome), 'Biz QA: APP-318 reminder timing', 70, 62),
    // APP-322: the worker asked Code Check, and just reported progress.
    msg('handoff', s(C.invites), 'dispatch:ctx_invites', 'APP-322: expire invites', 35, { run_id: 'run_invites' }),
    ...ask(invitesWorker, s(C.codeHome), 'Code QA: APP-322 expiry job', 22, 16, 'run_invites'),
    msg('status', invitesWorker, s(C.invites), 'APP-322: tests written, wiring the job', 1, { run_id: 'run_invites' }),
    // APP-326
    ...ask(s(C.search), s(C.codeHome), 'Code QA: APP-326 query plan', 95, 82),
    ...ask(s(C.search), s(C.schemaHome), 'Data QA: APP-326 orders index', 93, 78),
    // APP-329: Rules Check answered, Schema Check has not.
    ...ask(s(C.referral), s(C.rulesHome), 'Biz QA: APP-329 referral rules', 50, 44),
    ...ask(s(C.referral), s(C.schemaHome), 'Data QA: APP-329 referral column', 34, null)
  ]
  // Newest first, as inbox prints them.
  return list.sort((a, b) => b.created_at.localeCompare(a.created_at))
}

const WORKERS: RawWorker[] = [
  { dispatchId: 'ctx_invoice', taskId: 'task_invoice', state: 'completed', terminal: 'structworker_invoice', agent: 'claude' },
  { dispatchId: 'ctx_invites', taskId: 'task_invites', state: 'working', terminal: 'structworker_invites', agent: 'claude' }
]

const gh = (n: number, title: string, draft: boolean, review: string | null, checks: RawGhPr['statusCheckRollup']): RawGhPr => ({
  number: n,
  url: `https://github.com/${REPO}/pull/${n}`,
  title,
  state: 'OPEN',
  isDraft: draft,
  reviewDecision: review,
  statusCheckRollup: checks
})
const pass = { status: 'COMPLETED', conclusion: 'SUCCESS' }

export function demoInputs(): RawInputs {
  const GH: Record<string, RawGhPr> = {
    [`${REPO}#482`]: gh(482, 'APP-311 Invoice export keeps currency', false, 'CHANGES_REQUESTED', [pass, pass]),
    [`${REPO}#489`]: gh(489, 'APP-326 Faster orders search', false, null, [pass, { status: 'IN_PROGRESS', conclusion: null }]),
    [`${REPO}#491`]: gh(491, 'APP-318 Trial reminder copy', true, null, [pass])
  }
  return {
    bots: structuredClone(BOTS),
    items: { [LEAD]: structuredClone(ITEMS), [RULES]: [], [CODE]: [], [SCHEMA]: [], [REVIEW]: [], [DOCS]: [] },
    chats: structuredClone(CHATS),
    events: {},
    messages: messages(),
    workers: structuredClone(WORKERS),
    gates: {},
    gh: Object.fromEntries(Object.entries(GH).map(([ref, p]) => [ref, { pr: p, at: NOW }])),
    agentStates: {},
    errors: []
  }
}

/** The demo as the panel receives it. */
export const demoSnapshot = (): Snapshot => buildSnapshot(demoInputs(), { now: NOW, includeClosed: false, staleMs: 20 * MIN })
