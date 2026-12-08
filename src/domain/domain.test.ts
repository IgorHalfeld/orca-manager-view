// The derivation rules (src/domain/flow.ts, messages.ts, snapshot.ts) over fixture CLI output.
import { assert, test } from 'orca/testing'
import type { PrInfo, Snapshot, TaskRow, Validation } from '../protocol'
import { BIZ, CHAD, CHATS, inputsOf, NOW, PO, world } from '../test/fixtures'
import { askedByHandle, byLastActivity, nodeActivity, prNumbersIn } from './lanes'
import { blockedReasons, classifyValidator, deriveSteps, waitNote, type FlowInput } from './flow'
import { keysIn, linearKey, linearSlug } from './linear'
import { applyDelta, buildSnapshot, diffSnapshots, rollupChecks } from './snapshot'

const MIN = 60_000
const STALE = 20 * MIN


const snap = (includeClosed = false, w = world()): Snapshot => buildSnapshot(inputsOf(w), { now: NOW, includeClosed, staleMs: STALE })
const task = (s: Snapshot, id: string): TaskRow => {
  const t = s.tasks.find((x) => x.id === id)
  assert.ok(t, `task ${id} is in the snapshot`)
  return t!
}
const states = (t: TaskRow) => Object.fromEntries(t.steps.map((s) => [s.key, s.state]))

const pr = (over: Partial<PrInfo>): PrInfo => ({
  ref: 'a/b#1',
  number: 1,
  url: 'u',
  title: 't',
  state: 'open',
  checks: 'success',
  review: 'APPROVED',
  source: 'orca',
  checkedAt: NOW,
  ...over
})
const flow = (over: Partial<FlowInput>): FlowInput => ({
  open: true,
  status: 'in_progress',
  linearKey: null,
  validations: [],
  prs: [],
  staleMs: STALE,
  now: NOW,
  ...over
})
const validation = (over: Partial<Validation>): Validation => ({
  messageId: 'm',
  bot: 'MR Code QA',
  kind: 'code',
  subject: 's',
  askedAt: NOW - 5 * MIN,
  answeredAt: null,
  ...over
})

test('Linear keys come from links, PR titles and text, skipping look-alikes', () => {
  assert.deepEqual(keysIn('UTF-8 and DEV-2699, then DEV-2699 and OPS-12'), ['DEV-2699', 'OPS-12'])
  const item = world().items[PO][1]
  assert.equal(linearKey(item), 'DEV-2700')
  assert.equal(linearKey({ number: 1, title: 'No key', status: 'planned' }, ['Code QA: DEV-1 x']), 'DEV-1')
  assert.equal(linearSlug(['see https://linear.app/acme/issue/DEV-1/x', 'https://linear.app/acme/issue/DEV-2/y']), 'acme')
})

test('validators are classified by bot name, then subject, then specialty', () => {
  assert.equal(classifyValidator('MR Data QA', '', ''), 'schema')
  assert.equal(classifyValidator('MR Code QA', 'Biz QA: x', ''), 'code')
  assert.equal(classifyValidator('MR QA', '', ''), 'biz')
  assert.equal(classifyValidator('Chad PR Review', '', ''), 'review')
  assert.equal(classifyValidator('Ranger', 'Data QA: new index', ''), 'schema')
  assert.equal(classifyValidator('Ranger', 'hello', 'Checks every change against the business rules.'), 'biz')
  assert.equal(classifyValidator('Ranger', 'hello', 'Writes poems.'), 'other')
})

test('steps: nothing yet is all todo', () => {
  assert.deepEqual(
    deriveSteps(flow({})).map((s) => s.state),
    ['todo', 'todo', 'todo', 'todo', 'todo', 'todo']
  )
})

test('steps: validation is active, then blocked once stale, then done', () => {
  const active = deriveSteps(flow({ validations: [validation({ askedAt: NOW - 5 * MIN })] }))[1]
  assert.equal(active.state, 'active')
  assert.equal(active.detail, 'MR Code QA checking code · 5m')
  assert.equal(active.since, NOW - 5 * MIN)
  const stale = deriveSteps(flow({ validations: [validation({ askedAt: NOW - 45 * MIN }), validation({ askedAt: NOW - 2 * MIN })] }))[1]
  assert.equal(stale.state, 'blocked')
  assert.equal(stale.detail, 'MR Code QA checking code · 45m (+1)')
  const done = deriveSteps(
    flow({ validations: [validation({ answeredAt: NOW - MIN }), validation({ kind: 'biz', bot: 'MR QA', answeredAt: NOW - 3 * MIN })] })
  )[1]
  assert.equal(done.state, 'done')
  assert.equal(done.detail, 'code · biz rules')
  // A PR without any validation seen: skipped, not todo.
  assert.equal(deriveSteps(flow({ prs: [pr({})] }))[1].state, 'skipped')
})

test('steps: PR, checks, review and merge follow the PR states', () => {
  const s = (prs: PrInfo[]) => deriveSteps(flow({ linearKey: 'DEV-1', prs })).map((x) => x.state)
  assert.deepEqual(s([pr({ state: 'draft', checks: 'pending', review: 'REVIEW_REQUIRED' })]), ['done', 'skipped', 'active', 'active', 'active', 'todo'])
  assert.deepEqual(s([pr({ checks: 'failure', review: 'CHANGES_REQUESTED' })]), ['done', 'skipped', 'done', 'blocked', 'blocked', 'todo'])
  assert.deepEqual(s([pr({ checks: null, review: null })]), ['done', 'skipped', 'done', 'todo', 'skipped', 'todo'])
  assert.deepEqual(s([pr({ checks: 'neutral' })]), ['done', 'skipped', 'done', 'done', 'done', 'todo'])
  assert.deepEqual(s([pr({ state: 'merged' })]), ['done', 'skipped', 'done', 'done', 'done', 'done'])
  assert.deepEqual(s([pr({ state: 'merged' }), pr({ ref: 'a/b#2', number: 2 })]), ['done', 'skipped', 'done', 'done', 'done', 'active'])
  assert.deepEqual(s([pr({ state: 'closed' })]), ['done', 'skipped', 'skipped', 'todo', 'todo', 'todo'])
  assert.equal(deriveSteps(flow({ prs: [pr({})] }))[0].state, 'skipped')
})

test('blocked reasons: owner, wait note, gate, stale question, escalation, checks, changes; none when closed', () => {
  const input = {
    open: true,
    status: 'needs_you',
    waitNote: null,
    updatedAt: NOW,
    questions: [
      { from: 'a', to: 'b', subject: 'old', at: NOW - 30 * MIN },
      { from: 'a', to: 'b', subject: 'new', at: NOW - MIN }
    ],
    escalations: [{ from: 'worker x', subject: 'Worker stopped without reporting', at: NOW }],
    gates: [{ question: 'Deploy?', at: null }],
    prs: [pr({ number: 7, checks: 'failure', review: 'CHANGES_REQUESTED' }), pr({ number: 8, state: 'merged', checks: 'failure' })],
    staleMs: STALE,
    now: NOW
  }
  assert.deepEqual(
    blockedReasons(input).map((b) => b.text),
    [
      'Needs you',
      'Gate: Deploy?',
      'No answer for 30m: a → b: old',
      'Escalation from worker x: Worker stopped without reporting',
      'Checks failing on #7',
      'Changes requested on #7'
    ]
  )
  assert.deepEqual(blockedReasons({ ...input, open: false }), [])
  assert.deepEqual(blockedReasons({ ...input, status: 'waiting', waitNote: 'Friday', questions: [], escalations: [], gates: [], prs: [] }), [
    { kind: 'waiting', text: 'Waiting: Friday', since: NOW }
  ])
  assert.equal(waitNote({ note: 'x' }), 'x')
  assert.equal(waitNote('y'), 'y')
  assert.equal(waitNote(null), null)
})

test('gh check rollups', () => {
  assert.equal(rollupChecks([]), null)
  assert.equal(rollupChecks([{ status: 'COMPLETED', conclusion: 'SUCCESS' }, { status: 'IN_PROGRESS', conclusion: null }]), 'pending')
  assert.equal(rollupChecks([{ status: 'COMPLETED', conclusion: 'SUCCESS' }, { status: 'COMPLETED', conclusion: 'TIMED_OUT' }]), 'failure')
  assert.equal(rollupChecks([{ status: 'COMPLETED', conclusion: 'SKIPPED' }]), 'neutral')
  assert.equal(rollupChecks([{ state: 'SUCCESS' }, { status: 'COMPLETED', conclusion: 'NEUTRAL' }]), 'success')
})

test('snapshot: the needs-you task with a PR whose review now requests changes', () => {
  const t = task(snap(), `${PO}#240`)
  assert.equal(t.linearKey, 'DEV-2699')
  assert.equal(t.linearUrl, 'https://linear.app/acme/issue/DEV-2699')
  assert.deepEqual(t.chat, { id: '11111111-0000-4000-8000-000000000001', title: 'Story check hand-over', home: false })
  assert.deepEqual(states(t), { ticket: 'done', validation: 'done', pr: 'done', checks: 'done', review: 'blocked', merged: 'todo' })
  // Matched by the PR number in a chat-to-chat subject, answered in its thread.
  assert.deepEqual(
    t.validations.map((v) => [v.bot, v.kind, v.answeredAt]),
    [[CHAD, 'review', NOW - 55 * MIN]]
  )
  assert.deepEqual(
    t.blocked.map((b) => b.kind),
    ['needs_you', 'changes']
  )
  // The question itself never leaves the item: the panel opens the chat instead.
  assert.equal(t.blocked[0].text, 'Needs you')
  assert.ok(!JSON.stringify(t).includes('Re-send the 17:00'))
  assert.equal(t.prs[0].source, 'gh')
  assert.deepEqual(
    t.comments.map((c) => c.text),
    ['Copilot: fix 5 of 6 comments.', 'Chad: safe to merge once tests are green.']
  )
})

test('snapshot: worker mail, a stale validator, a gate and failing checks', () => {
  const t = task(snap(), `${PO}#241`)
  assert.equal(t.linearUrl, 'https://linear.app/acme/issue/DEV-2700')
  assert.deepEqual(states(t), { ticket: 'done', validation: 'blocked', pr: 'done', checks: 'blocked', review: 'skipped', merged: 'todo' })
  assert.deepEqual(
    t.validations.map((v) => [v.bot, v.kind, v.answeredAt !== null]),
    [
      ['MR QA', 'biz', true],
      ['MR Code QA', 'code', false]
    ]
  )
  assert.equal(t.steps[1].detail, 'MR Code QA checking code · 45m')
  assert.deepEqual(
    t.blocked.map((b) => b.text),
    [
      'Gate: Ship strict-on-send before the deploy freeze?',
      'No answer for 45m: worker: Make queue messages strict on s… → MR Code QA: Code QA: DEV-2700 strict on send (#2160)',
      'Checks failing on #2160'
    ]
  )
})

test('snapshot: a fresh chat validating with Data QA, a waiting item, and the validator bot’s own item', () => {
  const s = snap()
  const fresh = task(s, `${PO}#242`)
  assert.deepEqual(states(fresh), { ticket: 'todo', validation: 'active', pr: 'todo', checks: 'todo', review: 'todo', merged: 'todo' })
  assert.equal(fresh.steps[1].detail, 'MR Data QA checking schema · 5m')
  assert.deepEqual(fresh.blocked, [])
  assert.deepEqual(
    task(s, `${PO}#243`).blocked.map((b) => b.text),
    ['Waiting: Owner creates the 6 secrets in GitHub']
  )
  const chad = task(s, `${CHAD}#300`)
  assert.equal(chad.linearKey, 'DEV-2699')
  assert.deepEqual(
    chad.blocked.map((b) => b.kind),
    ['changes']
  )
})

test('snapshot: closed items only with recent scope, and only the last 3 days', () => {
  assert.equal(snap().tasks.some((t) => !t.open), false)
  const ids = snap(true).tasks.map((t) => t.id)
  assert.ok(ids.includes(`${PO}#200`))
  assert.ok(!ids.includes(`${PO}#150`))
  // Open first, blocked before the rest, newest change first.
  assert.deepEqual(ids, [`${PO}#240`, `${PO}#241`, `${PO}#243`, `${CHAD}#300`, `${PO}#242`, `${PO}#244`, `${PO}#200`])
})

test('snapshot: feed is newest first with readable endpoints and the matched task', () => {
  const feed = snap().feed
  assert.equal(feed.length, 9)
  assert.deepEqual(feed[0], {
    id: 'm9',
    type: 'question',
    from: 'MR Product Owner · Sector lead wait',
    to: 'MR Data QA',
    fromBot: PO,
    toBot: 'MR Data QA',
    fromWorker: null,
    toWorker: null,
    subject: 'Data QA: sector lead wait record',
    at: NOW - 5 * MIN,
    taskId: `${PO}#242`,
    answered: false
  })
  const byId = Object.fromEntries(feed.map((e) => [e.id, e]))
  assert.equal(byId.m7.to, 'MR Product Owner (coordinator)')
  assert.deepEqual([byId.m7.fromBot, byId.m7.fromWorker, byId.m7.toBot], [PO, 'ctx_queue', PO])
  assert.equal(byId.m3.taskId, `${PO}#240`)
  assert.equal(byId.m2.answered, true)
})

test('snapshot: without gh, Orca’s cached PR state is used', () => {
  const s = buildSnapshot(inputsOf(world(), false), { now: NOW, includeClosed: false, staleMs: STALE })
  const t = task(s, `${PO}#240`)
  assert.equal(t.prs[0].source, 'orca')
  assert.equal(t.steps[4].state, 'active')
})

test('deltas carry only what changed and rebuild the same snapshot', () => {
  const a = snap()
  assert.equal(diffSnapshots(a, { ...a }), null)
  const w = world()
  w.items[PO] = w.items[PO].filter((i) => i.number !== 244)
  w.items[PO][0] = { ...w.items[PO][0], status: 'in_progress', question: null }
  const b = buildSnapshot(inputsOf(w), { now: NOW, includeClosed: false, staleMs: STALE })
  const delta = diffSnapshots(a, b)!
  assert.deepEqual(
    delta.upserts.map((t) => t.id),
    [`${PO}#240`]
  )
  assert.deepEqual(delta.removed, [`${PO}#244`])
  assert.equal(delta.feed, null)
  assert.deepEqual(applyDelta(a, delta), b)
})

test('the Linear workspace also comes from mail bodies', () => {
  const w = world()
  for (const list of Object.values(w.items)) for (const i of list) {
    i.description = (i.description ?? '').replace(/https:\/\/linear\S+/g, '')
    i.links = (i.links ?? []).filter((l) => l.kind !== 'url')
  }
  w.messages[0] = { ...w.messages[0], body: 'Spec: https://linear.app/zeta/issue/DEV-9/x' }
  const s = buildSnapshot(inputsOf(w), { now: NOW, includeClosed: false, staleMs: STALE })
  assert.equal(task(s, `${PO}#240`).linearUrl, 'https://linear.app/zeta/issue/DEV-2699')
})

test('a task without a chat points at its bot’s Home chat', () => {
  const w = world()
  w.items[PO][4] = { ...w.items[PO][4], chat: null }
  const s = buildSnapshot(inputsOf(w), { now: NOW, includeClosed: false, staleMs: STALE })
  assert.deepEqual(task(s, `${PO}#244`).chat, { id: '11111111-0000-4000-8000-0000000000a0', title: 'Home', home: true })
})

test('a chat’s lastAsked is read for its sender’s handle only; PR numbers in titles', () => {
  assert.equal(askedByHandle('──── From: MR PRODUCT OWNER (orca_session_id:ABD763B5-E9F4) (question) ──── Subject: x (y)'), 'orca_session_id:abd763b5-e9f4')
  assert.equal(askedByHandle('──── From: STRUCTWORKER_CB7A (structworker_cb7a-46e8) (question) ────'), 'structworker_cb7a-46e8')
  assert.equal(askedByHandle('Just a note'), null)
  assert.equal(askedByHandle(null), null)
  assert.deepEqual(prNumbersIn('Code QA: #2124 MadePiece, PR 2163 and https://github.com/a/b/pull/2160'), ['#2124', '#2163', '#2160'])
})

test('lanes: one per task chat with its items joined, QA chats attached; deltas carry the lanes that moved', () => {
  const s = snap()
  const lane = (chat: string) => s.lanes.find((l) => l.id === `chat:${chat}`)!
  assert.deepEqual(lane(CHATS.timeline).items.map((i) => i.number).sort(), [243, 244])
  assert.equal(lane(CHATS.timeline).status, 'waiting', 'its most urgent item')
  assert.deepEqual(lane(CHATS.story).members.map((m) => m.id), [CHATS.story, CHATS.bizStory])
  assert.equal(lane(CHATS.chadHome).items[0].number, 300)
  assert.equal(lane(CHATS.planning).status, 'idle')
  assert.ok(!JSON.stringify(s.lanes).includes('17:00 rule'), 'what a chat was asked stays in the chat')
  const w = world()
  w.chats['MR Data QA'][1].lastActivityAt = NOW - 60_000
  const next = snap(false, w)
  const delta = diffSnapshots(s, next)!
  assert.deepEqual(delta.laneUpserts.map((l) => l.id), [`chat:${CHATS.dataOrphan}`])
  assert.deepEqual(delta.upserts, [])
  assert.deepEqual(applyDelta(s, delta).lanes, next.lanes)
})

test('lanes: newest activity first, a lane’s last activity is the latest of its chats, items and mail', () => {
  const ids = (x: Snapshot) => x.lanes.map((l) => l.id)
  const base = snap()
  assert.deepEqual(base.lanes.map((l) => l.updatedAt), [...base.lanes].sort(byLastActivity).map((l) => l.updatedAt))
  assert.notEqual(base.lanes[0].id, `chat:${CHATS.planning}`, 'the 3-day-old planning chat starts low')
  // Its chat moved.
  let w = world()
  w.chats[PO].find((c) => c.id === CHATS.planning)!.lastActivityAt = NOW - 1000
  assert.equal(ids(snap(false, w))[0], `chat:${CHATS.planning}`)
  // Mail reached it (the chat itself did not move).
  w = world()
  w.messages.unshift({ ...w.messages[0], id: 'm-new', type: 'status', from_handle: `orca_session_id:${CHATS.dataHome}`, to_handle: `orca_session_id:${CHATS.planning}`, subject: 'Planning note', created_at: new Date(NOW - 1000).toISOString() })
  const byMail = snap(false, w)
  assert.equal(ids(byMail)[0], `chat:${CHATS.planning}`)
  assert.equal(byMail.lanes[0].updatedAt, NOW - 1000)
  // An item's lastActivityAt moved past its updatedAt.
  w = world()
  const item = w.items[PO].find((i) => i.number === 243)!
  item.lastActivityAt = NOW - 1000
  const byItem = snap(false, w)
  assert.equal(ids(byItem)[0], `chat:${CHATS.timeline}`)
  assert.equal(task(byItem, byItem.tasks.find((t) => t.number === 243)!.id).updatedAt, NOW - 1000)
  // Ties keep a stable order.
  assert.equal(byLastActivity({ id: 'a', updatedAt: 1 }, { id: 'b', updatedAt: 1 }), -1)
  assert.ok(byLastActivity({ id: 'b', updatedAt: 2 }, { id: 'a', updatedAt: 1 }) < 0)
})

test('lanes: the chats a lane opened are listed newest first, and each node knows when it last moved', () => {
  const w = world()
  const asked = w.chats[BIZ].find((c) => c.id === CHATS.bizStory)!
  const second = { ...asked, id: '22222222-0000-4000-8000-000000000002', title: 'MR Product Owner: Biz QA: DEV-2699 second look', lastActivityAt: NOW - 2 * MIN }
  w.chats[BIZ].push(second)
  const lane = snap(false, w).lanes.find((l) => l.id === `chat:${CHATS.story}`)!
  assert.deepEqual(lane.members.map((m) => m.id), [CHATS.story, second.id, CHATS.bizStory])
  const moved = nodeActivity(lane)
  assert.equal(moved.get(`chat:${second.id}`), NOW - 2 * MIN)
  for (const m of lane.flow) for (const e of [m.from, m.to]) assert.ok(moved.get(e.key)! >= m.at)
})
