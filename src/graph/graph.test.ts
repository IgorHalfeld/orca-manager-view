// The diagram's layout rules (src/graph/model.ts) and what it draws (render.ts), on the fixture world.
import { assert, test } from 'orca/testing'
import { buildSnapshot } from '../domain/snapshot'
import type { Snapshot } from '../protocol'
import { CHAD, inputsOf, NOW, PO, world } from '../test/fixtures'
import { buildGraph, chipLabel, DEFAULT_GRAPH_FILTERS, MAX_LABELS, sides } from './model'
import { detailsHtml, renderSvg } from './render'

const MIN = 60_000
const snap = (includeClosed = false): Snapshot => buildSnapshot(inputsOf(world()), { now: NOW, includeClosed, staleMs: 20 * MIN })
const graph = (f = DEFAULT_GRAPH_FILTERS, s = snap(true)) => buildGraph(s, f, NOW)

test('the product owner is on the left, validators and reviewers on the right', () => {
  const side = sides(snap())
  assert.equal(side.get(PO), 'left')
  for (const bot of ['MR QA', 'MR Code QA', 'MR Data QA']) assert.equal(side.get(bot), 'right', bot)
  // Chad owns an open task but is asked more often than that: right.
  assert.equal(side.get(CHAD), 'right')
})

test('chips sit on whoever holds the task', () => {
  const g = graph()
  const at = (id: string) => g.chips.find((c) => c.taskId === id)?.node
  // Waiting on Code QA's answer: on Code QA.
  assert.equal(at(`${PO}#241`), 'bot:MR Code QA')
  // Waiting on Data QA: on Data QA.
  assert.equal(at(`${PO}#242`), 'bot:MR Data QA')
  // Its worker finished and nothing is pending: back on its bot.
  assert.equal(at(`${PO}#240`), `bot:${PO}`)
  assert.equal(g.chips.find((c) => c.taskId === `${PO}#240`)?.state, 'you')
  assert.equal(g.chips.find((c) => c.taskId === `${PO}#241`)?.state, 'blocked')
  assert.equal(g.chips.find((c) => c.taskId === `${PO}#242`)?.state, 'running')
  assert.equal(g.chips.find((c) => c.taskId === `${PO}#243`)?.state, 'waiting')
  assert.equal(g.needsYou, 1)
  // The running worker of 241 is a satellite of its bot.
  assert.ok(g.nodes.some((n) => n.id === 'worker:ctx_queue' && n.kind === 'worker' && n.bot === PO))
})

test('closed tasks are hidden unless asked for; filters narrow the chips', () => {
  assert.ok(!graph().chips.some((c) => c.state === 'done'))
  assert.ok(graph({ ...DEFAULT_GRAPH_FILTERS, showClosed: true }).chips.some((c) => c.taskId === `${PO}#200` && c.state === 'done'))
  assert.deepEqual(
    graph({ ...DEFAULT_GRAPH_FILTERS, onlyBlocked: true }).chips.map((c) => c.taskId).sort(),
    [`${CHAD}#300`, `${PO}#240`, `${PO}#241`, `${PO}#243`]
  )
  assert.deepEqual(
    graph({ ...DEFAULT_GRAPH_FILTERS, bot: 'MR Data QA' }).chips.map((c) => c.taskId),
    [`${PO}#242`]
  )
})

test('edges: recent ones move, unanswered ones are dashed with their age', () => {
  const g = graph()
  const edge = (a: string, b: string) => g.edges.find((e) => [e.from, e.to].sort().join('|') === [a, b].sort().join('|'))
  const data = edge(`bot:${PO}`, 'bot:MR Data QA')!
  assert.ok(data)
  assert.equal(data.waitingSince, NOW - 5 * MIN)
  assert.equal(data.recent, false)
  const code = edge('worker:ctx_queue', 'bot:MR Code QA')!
  assert.equal(code.waitingSince, NOW - 45 * MIN)
  const biz = edge('worker:ctx_queue', 'bot:MR QA')!
  assert.equal(biz.waitingSince, null)
  assert.equal(biz.count, 2)
  const recent = buildGraph(snap(), DEFAULT_GRAPH_FILTERS, NOW - 5 * MIN + 60_000).edges.find((e) => e.id === data.id)!
  assert.equal(recent.recent, true)
})

test('only a handful of chips carry labels', () => {
  const s = snap()
  const many: Snapshot = { ...s, tasks: Array.from({ length: 30 }, (_, i) => ({ ...s.tasks[i % s.tasks.length], id: `t${i}` })) }
  const g = buildGraph(many, DEFAULT_GRAPH_FILTERS, NOW)
  assert.ok(g.chips.filter((c) => c.labeled).length <= MAX_LABELS)
  assert.ok(Object.values(g.overflow).reduce((a, b) => a + b, 0) > 0)
  assert.equal(chipLabel({ ...s.tasks[0], linearKey: null, title: 'Decide: shared series pipeline' }), 'Decide sh…')
})

test('what is drawn never spells out the owner’s question, and clicks name the task', () => {
  const g = graph()
  const svg = renderSvg(g, NOW)
  assert.ok(svg.includes(`data-task="${PO}#240"`))
  assert.ok(svg.includes('needs you'))
  assert.ok(!svg.includes('Re-send the 17:00'))
  assert.ok(svg.includes('⏳ 45m'))
  assert.ok(svg.includes('animateMotion') === g.edges.some((e) => e.recent))
  const details = detailsHtml(g.chips.map((c) => ({ task: c.task, state: c.state })))
  assert.ok(details.includes('data-url="https://github.com/acme/backend/pull/2160"'))
  assert.ok(details.includes(`data-open-chat="${PO}#241"`))
  assert.ok(!details.includes('Re-send the 17:00'))
  assert.ok(!svg.includes('<script'))
})
