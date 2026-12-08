// Runs src/worker.ts's activate(orca) over a mock host. The orca and gh CLIs are replaced with
// a runner that answers from src/test/fixtures.ts, so nothing leaves the test.
import { afterEach, assert, mockHost, mountWorker, test, type TestWorker } from 'orca/testing'
import type { Snapshot, SnapshotDelta } from './protocol'
import { fakeRunner, missingCli, PO, world } from './test/fixtures'
import * as main from './worker'
import { setRunner } from './worker/exec'
import { splitDelta } from './worker/poller'

let worker: TestWorker | undefined
afterEach(async () => {
  await worker?.deactivate()
  worker = undefined
  setRunner(null)
})

const deltas = (w: TestWorker) => w.posts.filter((p) => p.event === 'mv.changed').map((p) => p.payload as SnapshotDelta)

test('refresh reads every source once and builds the snapshot', async () => {
  const fake = fakeRunner(world())
  setRunner(fake.run)
  const host = mockHost()
  worker = await mountWorker(main, { host })
  const { snapshot } = (await worker.request('mv.refresh', { includeClosed: false })) as { snapshot: Snapshot }

  assert.equal(snapshot.tasks.length, 6)
  assert.deepEqual(snapshot.errors, [])
  assert.equal(snapshot.bots.find((b) => b.name === PO)?.open, 5)
  const commands = fake.calls.map((c) => c.replace(/^\S+ /, ''))
  assert.ok(commands.includes('bot list --json'))
  assert.ok(commands.includes(`bot item list --bot ${PO} --limit 100 --json`))
  assert.ok(commands.includes(`bot chats --bot ${PO} --json`))
  assert.ok(commands.includes('orchestration inbox --limit 200 --full --json'))
  assert.ok(commands.includes('orchestration worker-list --limit 100 --json'))
  assert.ok(commands.includes('orchestration gate-list --run run_queue --json'))
  assert.ok(commands.includes('bot item show 240 --json'))
  assert.ok(commands.includes('pr view 2159 -R acme/backend --json number,url,title,state,isDraft,reviewDecision,statusCheckRollup,mergedAt'))
  // Stored for the next panel, and posted to the open ones.
  assert.equal((host.data().storage.snapshot as unknown as Snapshot).tasks.length, 6)
  assert.equal(deltas(worker)[0].upserts.length, 6)
  assert.equal(deltas(worker)[0].laneUpserts.length, snapshot.lanes.length)
  // Only the sender's handle of lastAsked is kept; its text and lastSaid never leave the worker.
  const stored = JSON.stringify(host.data().storage.snapshot)
  assert.ok(!stored.includes('17:00 rule') && !stored.includes('Done.'))
  assert.deepEqual(worker.refusals, [])
})

test('a second poll reuses cached sources and posts only what changed', async () => {
  const w = world()
  const fake = fakeRunner(w)
  setRunner(fake.run)
  worker = await mountWorker(main, { host: mockHost() })
  await worker.request('mv.refresh', { includeClosed: false })
  const before = fake.calls.length

  // Item 240 got a comment and its owner answered: only that row changes.
  w.items[PO][0] = { ...w.items[PO][0], status: 'in_progress', question: null, lastEventId: 'e2401' }
  w.events[240].push({ id: 'e2401', kind: 'commented', data: { text: 'Merging after tests.' }, at: Date.now() })
  await (worker as unknown as { request(n: string, i: unknown): Promise<unknown> }).request('mv.snapshot', { includeClosed: false })
  await worker.request('mv.refresh', { includeClosed: false })
  const again = fake.calls.slice(before).map((c) => c.replace(/^\S+ /, ''))
  assert.ok(again.includes('bot item show 240 --after e2400 --json'))
  assert.ok(!again.some((c) => c.startsWith('bot item show 241')))
  const last = deltas(worker).at(-1)!
  assert.deepEqual(
    last.upserts.map((t) => t.id),
    [`${PO}#240`]
  )
  assert.equal(last.upserts[0].comments.at(-1)?.text, 'Merging after tests.')
  assert.deepEqual(last.upserts[0].blocked.map((b) => b.kind), ['changes'])
})

test('recent scope asks for closed items too', async () => {
  const fake = fakeRunner(world())
  setRunner(fake.run)
  worker = await mountWorker(main, { host: mockHost() })
  const { snapshot } = (await worker.request('mv.refresh', { includeClosed: true })) as { snapshot: Snapshot }
  assert.ok(fake.calls.some((c) => c.includes(`bot item list --bot ${PO} --limit 100 --all`)))
  // Closed chats and earlier Home chats too.
  assert.ok(fake.calls.some((c) => c.includes(`bot chats --bot ${PO} --all`)))
  assert.ok(snapshot.lanes.some((l) => l.id === 'chat:11111111-0000-4000-8000-000000000007' && !l.open))
  assert.ok(snapshot.includeClosed)
  assert.ok(snapshot.tasks.some((t) => t.id === `${PO}#200` && !t.open))
})

test('without the orca CLI the stored snapshot stays, with the error', async () => {
  setRunner(fakeRunner(world()).run)
  const host = mockHost()
  worker = await mountWorker(main, { host })
  await worker.request('mv.refresh', { includeClosed: false })
  await worker.deactivate()

  setRunner(missingCli)
  worker = await mountWorker(main, { host })
  const { snapshot: cached } = (await worker.request('mv.snapshot', { includeClosed: false })) as { snapshot: Snapshot }
  assert.equal(cached.tasks.length, 6)
  const { snapshot } = (await worker.request('mv.refresh', { includeClosed: false })) as { snapshot: Snapshot }
  assert.equal(snapshot.tasks.length, 6)
  assert.equal(snapshot.errors.length, 1)
  assert.match(snapshot.errors[0].message, /orca CLI was not found/)
})

test('a failing source is named and the rest still draws; gh errors once', async () => {
  const fake = fakeRunner(world(), {
    fail: (file, args) =>
      file.endsWith('gh')
        ? Object.assign(new Error('exit 4'), { code: 4, stderr: 'To get started, please run:  gh auth login' })
        : args.includes('inbox')
          ? Object.assign(new Error('exit 1'), {
              code: 1,
              stdout: JSON.stringify({ ok: false, error: { code: 'runtime_unavailable', message: 'Orca is not running.' } })
            })
          : null
  })
  setRunner(fake.run)
  worker = await mountWorker(main, { host: mockHost() })
  const { snapshot } = (await worker.request('mv.refresh', { includeClosed: false })) as { snapshot: Snapshot }
  assert.deepEqual(
    snapshot.errors.map((e) => e.source),
    ['inbox', 'gh']
  )
  assert.equal(snapshot.errors[0].message, 'orca orchestration inbox --limit failed: Orca is not running.')
  assert.match(snapshot.errors[1].message, /signed out/)
  assert.equal(snapshot.tasks.length, 6)
  assert.equal(snapshot.feed.length, 0)
})

test('a watch holds until its time is up, and the worker polls meanwhile', async () => {
  const fake = fakeRunner(world())
  setRunner(fake.run)
  worker = await mountWorker(main, { host: mockHost() })
  assert.deepEqual(await worker.request('mv.watch', { includeClosed: false, holdMs: 50 }), { renew: true })
  assert.ok(fake.calls.some((c) => c.includes('bot list')), 'polled while the watch was held')
})

test('open chat runs orca bot chats open with focus', async () => {
  const fake = fakeRunner(world())
  setRunner(fake.run)
  worker = await mountWorker(main, { host: mockHost() })
  const answer = await worker.request('mv.openChat', { bot: PO, chatId: 'abc' })
  assert.deepEqual(answer, { ok: true, message: `Opened the chat in ${PO}.` })
  assert.ok(fake.calls.some((c) => c.endsWith(`bot chats open abc --bot ${PO} --focus --json`)))
  setRunner(missingCli)
  const failed = (await worker.request('mv.openChat', { bot: PO, chatId: 'abc' })) as { ok: boolean }
  assert.equal(failed.ok, false)
})

test('agent status for a chat shows on its task', async () => {
  setRunner(fakeRunner(world()).run)
  worker = await mountWorker(main, { host: mockHost() })
  await worker.emit('agent.status.changed', {
    workspaceId: null,
    paneKey: 'p',
    state: 'working',
    receivedAt: Date.now(),
    sessionId: '11111111-0000-4000-8000-000000000002'
  })
  const { snapshot } = (await worker.request('mv.refresh', { includeClosed: false })) as { snapshot: Snapshot }
  assert.equal(snapshot.tasks.find((t) => t.id === `${PO}#241`)?.chatState, 'working')
})

test('big deltas are split under the post size cap', () => {
  const w = world()
  const fake = { tasks: Array.from({ length: 40 }, (_, i) => ({ id: `t${i}`, title: 'x'.repeat(10_000) })) }
  const delta = { fetchedAt: 1, includeClosed: false, upserts: fake.tasks as never, laneUpserts: [], laneRemoved: [], removed: ['gone'], feed: [], bots: [], errors: [] }
  const parts = splitDelta(delta, 100_000)
  assert.ok(parts.length > 1)
  assert.ok(parts.every((p) => JSON.stringify(p).length < 100_000))
  assert.equal(parts.flatMap((p) => p.upserts).length, 40)
  assert.deepEqual(parts.flatMap((p) => p.removed), ['gone'])
  assert.ok(w)
})
