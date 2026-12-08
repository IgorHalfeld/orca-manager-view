// The flow diagram's layout rules (src/graph/model.ts) and what it draws (render.ts), on the fixture world.
import { assert, test } from 'orca/testing'
import { buildSnapshot } from '../domain/snapshot'
import type { Snapshot, TaskRow } from '../protocol'
import { DEMO_NOW, demoSnapshot } from '../test/demo'
import { CHAD, CHATS, inputsOf, NOW, PO, world } from '../test/fixtures'
import { buildGraph, chipState, DEFAULT_GRAPH_FILTERS, estimate, fit, type Lane } from './model'
import { TYPE } from './tokens'
import { detailsHtml, legendHtml, renderLanes } from './render'

const MIN = 60_000
const snap = (includeClosed = false): Snapshot => buildSnapshot(inputsOf(world()), { now: NOW, includeClosed, staleMs: 20 * MIN })
const graph = (f = DEFAULT_GRAPH_FILTERS, s = snap(true), width = 420) => buildGraph(s, f, NOW, width, estimate)
const lane = (g: ReturnType<typeof graph>, id: string): Lane => g.lanes.find((l) => l.task.id === id)!

test('one lane per open task, newest activity first', () => {
  const g = graph()
  assert.equal(g.lanes.length, 6)
  const at = g.lanes.map((l) => l.head.lastAt)
  assert.deepEqual(at, [...at].sort((a, b) => b - a))
  assert.equal(g.lanes[0].task.id, `${PO}#242`)
  // Lanes stack without overlapping.
  for (let i = 1; i < g.lanes.length; i++) assert.ok(g.lanes[i].top >= g.lanes[i - 1].top + g.lanes[i - 1].height)
})

test('a lane reads Home -> task chat -> the chats it asked -> PR -> review -> merged', () => {
  const l = lane(graph(DEFAULT_GRAPH_FILTERS, snap(), 900), `${PO}#241`)
  assert.deepEqual(
    l.nodes.map((n) => n.kind),
    ['origin', 'chat', 'worker', 'chat', 'chat', 'pr', 'review', 'merged']
  )
  assert.equal(l.nodes[0].chat?.id, CHATS.poHome)
  assert.equal(l.nodes[1].chat?.id, CHATS.queue)
  assert.deepEqual(l.nodes.slice(3, 5).map((n) => n.chat?.id), [CHATS.bizHome, CHATS.codeHome])
  // Nodes are coloured by their bot: the origin and task chat share the product owner's colour.
  assert.equal(l.nodes[0].color, l.nodes[1].color)
  assert.notEqual(l.nodes[1].color, l.nodes[4].color)
  // x grows left to right.
  for (let i = 1; i < l.nodes.length; i++) assert.ok(l.nodes[i].x > l.nodes[i - 1].x)
  // The open PR is a pill with its number and checks; review and merged are dots.
  assert.equal(l.nodes[5].pill?.text, '#2160 ✗')
  assert.equal(l.nodes[7].pill, null)
})

test('the node where the task waits has a ring in its state colour', () => {
  const g = graph(DEFAULT_GRAPH_FILTERS, snap(), 900)
  const ring = (id: string) => lane(g, id).nodes.filter((n) => n.ring).map((n) => [n.key, n.ring])
  // Waiting on Code QA's answer for 45 minutes: amber on Code QA.
  assert.deepEqual(ring(`${PO}#241`), [[`chat:${CHATS.codeHome}`, 'blocked']])
  // Needs the owner: red on its own chat.
  assert.deepEqual(ring(`${PO}#240`), [[`chat:${CHATS.story}`, 'you']])
  // Asked Data QA 5 minutes ago: amber on Data QA, the lane itself is running.
  assert.deepEqual(ring(`${PO}#242`), [[`chat:${CHATS.dataHome}`, 'blocked']])
  assert.equal(lane(g, `${PO}#242`).state, 'running')
  assert.equal(chipState(lane(g, `${PO}#243`).task), 'waiting')
})

test('edges are the task’s messages: unanswered ones carry their wait, arcs skip over nodes', () => {
  const g = graph(DEFAULT_GRAPH_FILTERS, snap(), 900)
  const l = lane(g, `${PO}#241`)
  const idx = (key: string) => l.nodes.findIndex((n) => n.key === key)
  const edge = (a: string, b: string) => l.edges.find((e) => e.from === Math.min(idx(a), idx(b)) && e.to === Math.max(idx(a), idx(b)))
  const code = edge('worker:ctx_queue', `chat:${CHATS.codeHome}`)!
  assert.equal(code.waitingSince, NOW - 45 * MIN)
  assert.ok(code.path.includes('C'), 'a non-adjacent pair is an arc')
  const biz = edge('worker:ctx_queue', `chat:${CHATS.bizHome}`)!
  assert.equal(biz.waitingSince, null)
  assert.ok(biz.path.includes('L'), 'neighbours are a straight line')
  assert.equal(biz.forward, false, 'the newest message went from Biz QA back to the worker')
  // The run's coordinator is the task's own chat.
  assert.ok(edge(`chat:${CHATS.queue}`, 'worker:ctx_queue'))
  const later = buildGraph(snap(), DEFAULT_GRAPH_FILTERS, NOW - 5 * MIN + MIN, 900, estimate)
  assert.ok(lane(later, `${PO}#242`).edges.some((e) => e.recent))
})

test('a task with no traffic is a short lane; narrow panels fold extra chats into +N', () => {
  const g = graph()
  assert.deepEqual(lane(g, `${PO}#244`).nodes.map((n) => n.kind), ['origin', 'chat', 'pr', 'review', 'merged'])
  const l = lane(g, `${PO}#241`)
  const more = l.nodes.find((n) => n.kind === 'more')!
  assert.ok(more, '420px has no room for every chat')
  assert.equal(more.line1, `+${5 - l.nodes.filter((n) => ['origin', 'chat', 'worker'].includes(n.kind)).length}`)
  // Its edges go to +N, and it carries the ring of a hidden node.
  assert.equal(more.ring, 'blocked')
  assert.ok(l.edges.some((e) => e.to === l.nodes.indexOf(more)))
  // Nothing passes the right edge.
  for (const ln of g.lanes) for (const n of ln.nodes) assert.ok(n.x + (n.pill ? n.pill.w / 2 : n.r) <= 420 - 8, `${ln.task.id} ${n.key}`)
})

test('labels fit their slots and are cut on whole words', () => {
  assert.equal(fit('Decide: shared series pipeline', estimate('Decide: shared…', TYPE.body), TYPE.body, estimate), 'Decide: shared…')
  for (const l of graph().lanes) {
    for (const n of l.nodes) assert.ok(!/\w…\w/.test(n.line2))
    assert.ok(!l.head.title.endsWith(' …'))
  }
})

test('filters: closed lanes, one bot, only blocked; counts keep needs-you out of blocked', () => {
  assert.ok(!graph().lanes.some((l) => !l.task.open))
  assert.ok(graph({ ...DEFAULT_GRAPH_FILTERS, showClosed: true }).lanes.some((l) => l.task.id === `${PO}#200`))
  assert.deepEqual(
    graph({ ...DEFAULT_GRAPH_FILTERS, onlyBlocked: true }).lanes.map((l) => l.task.id).sort(),
    // 243 waits on its own wait note only: waiting, not blocked.
    [`${CHAD}#300`, `${PO}#240`, `${PO}#241`]
  )
  assert.deepEqual(graph({ ...DEFAULT_GRAPH_FILTERS, bot: 'MR Data QA' }).lanes.map((l) => l.task.id), [`${PO}#242`])
  const g = graph()
  assert.equal(g.needsYou, 1)
  assert.equal(g.blocked, g.lanes.filter((l) => l.state === 'blocked').length)
})

test('bots with no open task sit in one compact row', () => {
  const s = snap()
  const quiet: Snapshot = { ...s, bots: [...s.bots, { name: 'Idle bot', specialty: '', paused: false, open: 0 }] }
  const g = buildGraph(quiet, DEFAULT_GRAPH_FILTERS, NOW, 420, estimate)
  assert.deepEqual(g.idle, ['Idle bot'])
  assert.ok(legendHtml(g).includes('No open tasks: Idle bot'))
})

test('what is drawn never spells out the owner’s question; chat nodes open their chat', () => {
  const g = graph(DEFAULT_GRAPH_FILTERS, snap(), 900)
  const svg = renderLanes(g, NOW)
  assert.ok(svg.includes(`data-open-chat="${PO}#240"`))
  assert.ok(svg.includes(`data-chat="${CHATS.codeHome}" data-bot="MR Code QA"`))
  assert.ok(svg.includes('⏳ 45m'))
  assert.ok(!svg.includes('Re-send the 17:00'))
  assert.ok(!svg.includes('Code QA: DEV-2700'), 'message subjects stay in the chats')
  assert.ok(!svg.includes('<script'))
  const tasks: TaskRow[] = g.lanes.map((l) => l.task)
  const details = detailsHtml(tasks.map((t) => ({ task: t, state: chipState(t) })))
  assert.ok(details.includes('data-url="https://github.com/acme/backend/pull/2160"'))
  assert.ok(details.includes(`data-open-chat="${PO}#241"`))
  assert.ok(!details.includes('Re-send the 17:00'))
})

test('a collapsed lane is just its header, and the lanes under it move up', () => {
  const s = snap()
  const open = buildGraph(s, DEFAULT_GRAPH_FILTERS, NOW, 420, estimate)
  const id = open.lanes[0].task.id
  const folded = buildGraph(s, DEFAULT_GRAPH_FILTERS, NOW, 420, estimate, new Set([id]))
  assert.equal(folded.lanes[0].collapsed, true)
  assert.equal(folded.lanes[0].height, 20)
  assert.equal(folded.lanes[1].top, open.lanes[1].top - (open.lanes[0].height - 20))
  const svg = renderLanes(folded, NOW)
  assert.ok(svg.includes(`data-toggle="${id}"`) && svg.includes('aria-expanded="false"'))
  // Its title still opens the chat; its flow is one summary line, not drawn.
  const lane = svg.slice(svg.indexOf(`data-lane="${id}"`), svg.indexOf(`data-lane="${folded.lanes[1].task.id}"`))
  assert.ok(lane.includes(`data-open-chat="${id}"`))
  assert.ok(lane.includes('class="lane-summary"') && lane.includes(' → '))
  assert.ok(!lane.includes('class="node'))
  assert.ok(!svg.slice(svg.indexOf(`data-lane="${folded.lanes[1].task.id}"`)).split('</section>')[0].includes('lane-summary'), 'open lanes have no summary')
})

test('a card’s meta line names where it waits, even when that chat is folded into +N', () => {
  const html = renderLanes(graph(), NOW)
  const card = html.slice(html.indexOf(`data-lane="${PO}#241"`)).split('</section>')[0]
  assert.ok(card.includes('waits on MR Code QA'), card)
})

test('the README demo shows one of each thing the diagram draws', () => {
  const g = buildGraph(demoSnapshot(), DEFAULT_GRAPH_FILTERS, DEMO_NOW, 908, estimate)
  const byKey = (key: string) => g.lanes.find((l) => l.head.key === key)!
  const ring = (l: Lane) => l.nodes.filter((n) => n.ring).map((n) => `${n.kind}:${n.ring}`)
  // Full fan-out first: Home, task chat, worker, three validators and a reviewer, then PR and review.
  const fan = g.lanes[0]
  assert.equal(fan.head.key, 'APP-311')
  assert.deepEqual(fan.nodes.map((n) => n.kind), ['origin', 'chat', 'worker', 'chat', 'chat', 'chat', 'chat', 'pr', 'review', 'merged'])
  assert.equal(fan.nodes[7].pill?.text, '#482 ✓')
  assert.equal(fan.nodes[8].pill?.text, 'changes')
  assert.deepEqual(ring(byKey('APP-318')), ['chat:you'])
  assert.deepEqual(ring(byKey('APP-322')), ['worker:running'])
  assert.deepEqual(ring(byKey('APP-326')), ['pr:blocked'])
  const unanswered = byKey('APP-329')
  assert.deepEqual(ring(unanswered), ['chat:blocked'])
  assert.equal(unanswered.edges.filter((e) => e.waitingSince !== null).length, 1)
  assert.equal(g.lanes.filter((l) => l.edges.length === 0).length, 2)
  assert.deepEqual([g.needsYou, g.blocked, g.open], [1, 2, 7])
})
