// The flow diagram's layout rules (src/graph/model.ts) and what it draws (render.ts), on the fixture world.
import { assert, test } from 'orca/testing'
import { buildSnapshot } from '../domain/snapshot'
import type { LaneRow, Snapshot } from '../protocol'
import { DEMO_NOW, demoSnapshot } from '../test/demo'
import { CHAD, CHATS, inputsOf, NOW, PO, world } from '../test/fixtures'
import { buildGraph, chipState, DEFAULT_GRAPH_FILTERS, estimate, fit, SIZE, type Graph, type Lane } from './model'
const L = (chat: string) => `chat:${chat}`
import { TYPE } from './tokens'
import { nodeActivity } from '../domain/lanes'
import { detailsHtml, legendHtml, renderLanes } from './render'

const MIN = 60_000
const snap = (includeClosed = false): Snapshot => buildSnapshot(inputsOf(world()), { now: NOW, includeClosed, staleMs: 20 * MIN })
const graph = (f = DEFAULT_GRAPH_FILTERS, s = snap(true), width = 420) => buildGraph(s, f, NOW, width, estimate)
const lane = (g: ReturnType<typeof graph>, id: string): Lane => g.lanes.find((l) => l.task.id === id)!

test('one lane per task chat, needs-you first, then newest activity', () => {
  const s = snap(true)
  const g = graph()
  // Item chats, Chad's Home (its item), Chad's itemless chat, the orphan Data QA chat, the planning chat.
  assert.deepEqual(
    g.lanes.map((l) => l.task.id).sort(),
    [CHATS.story, CHATS.fresh, CHATS.queue, CHATS.timeline, CHATS.chadHome, CHATS.chadRun, CHATS.dataOrphan, CHATS.planning].map(L).sort()
  )
  assert.equal(g.lanes[0].task.id, L(CHATS.story), 'needs you comes first')
  const at = g.lanes.slice(1).map((l) => l.head.lastAt)
  assert.deepEqual(at, [...at].sort((a, b) => b - a))
  // Two items in one chat are one lane with a count.
  const timeline = lane(g, L(CHATS.timeline))
  assert.equal(timeline.head.count, 2)
  assert.ok(renderLanes(g, NOW).includes('2 items'))
  // Older than 30 days: gone. Closed: only in the closed scope. Home of a validator: drawn inside the lanes.
  assert.ok(!s.lanes.some((l) => l.id === L(CHATS.old)))
  assert.ok(!snap(false).lanes.some((l) => l.id === L(CHATS.gone)))
  assert.ok(s.lanes.some((l) => l.id === L(CHATS.gone)))
  assert.ok(!g.lanes.some((l) => l.task.id === L(CHATS.codeHome)))
  for (let i = 1; i < g.lanes.length; i++) assert.ok(g.lanes[i].top >= g.lanes[i - 1].top + g.lanes[i - 1].height)
})

test('QA chats join the lane that opened them: by sender, then by Linear key and PR number; else a lane of their own', () => {
  const s = snap()
  const of = (id: string) => s.lanes.find((l) => l.members.some((m) => m.id === id))!
  assert.equal(of(CHATS.bizStory).id, L(CHATS.story), 'lastAsked names the story chat')
  assert.equal(of(CHATS.codeQueue).id, L(CHATS.queue), 'DEV-2700 and #2160 name the queue lane')
  const orphan = of(CHATS.dataOrphan)
  assert.equal(orphan.id, L(CHATS.dataOrphan))
  assert.equal(orphan.kind, 'qa')
  assert.equal(orphan.bot, 'MR Data QA')
  assert.equal(orphan.askedBy, PO)
  assert.equal(orphan.title, 'Data QA: DEV-2400 marks store')
  assert.equal(orphan.linearKey, 'DEV-2400')
  // The lane title comes from the item, else the chat.
  assert.equal(of(CHATS.queue).title, 'Queue messages accept unknown fields')
  assert.equal(of(CHATS.planning).title, 'Planning the next rows')
  // An attached chat with no mail is still a node, after the chats it mailed.
  const l = lane(graph(DEFAULT_GRAPH_FILTERS, s, 1400), L(CHATS.story))
  assert.ok(l.nodes.some((n) => n.chat?.id === CHATS.bizStory))
})

test('stats: chats shown, need you, waiting on a bot, running; the window hides chats that did not move', () => {
  const g = graph(DEFAULT_GRAPH_FILTERS, snap())
  // PO: story, queue, fresh, timeline, planning, Home (origin); a Home and a QA chat for each validator; Chad: Home and its run chat.
  assert.equal(g.chats, 14)
  assert.deepEqual(g.chatsByBot, { [PO]: 6, 'MR QA': 2, 'MR Code QA': 2, 'MR Data QA': 2, [CHAD]: 2 })
  assert.equal(g.needsYou, 1)
  assert.equal(g.waitingOnBot, 1, 'the queue lane waits on Code QA')
  assert.equal(g.running, 1)
  const day = graph({ ...DEFAULT_GRAPH_FILTERS, window: '24h' }, snap())
  assert.ok(!day.lanes.some((l) => l.task.id === L(CHATS.planning) || l.task.id === L(CHATS.dataOrphan)))
  assert.ok(day.lanes.some((l) => l.task.id === L(CHATS.chadRun)))
  // An idle chat has no ring and no PR stages.
  const idle = lane(g, L(CHATS.chadRun))
  assert.equal(idle.state, 'idle')
  assert.deepEqual(idle.nodes.map((n) => [n.kind, n.ring]), [['chat', null]])
})

test('old lanes wait behind "show N more"', () => {
  const s = snap()
  const g = buildGraph(s, DEFAULT_GRAPH_FILTERS, NOW, 420, estimate, new Set(), false, 3)
  assert.equal(g.lanes.length, 3)
  assert.equal(g.more, 5)
  assert.equal(g.shown, 8)
  assert.ok(renderLanes(g, NOW).includes('Show 5 more'))
})

test('a lane reads Home -> task chat -> the chats it reached -> PR -> review -> merged', () => {
  const l = lane(graph(DEFAULT_GRAPH_FILTERS, snap(), 1100), L(CHATS.queue))
  assert.deepEqual(
    l.nodes.map((n) => n.kind),
    ['origin', 'chat', 'worker', 'chat', 'chat', 'chat', 'pr', 'review', 'merged']
  )
  assert.equal(l.nodes[0].chat?.id, CHATS.poHome)
  assert.equal(l.nodes[1].chat?.id, CHATS.queue)
  assert.deepEqual(l.nodes.slice(3, 6).map((n) => n.chat?.id), [CHATS.bizHome, CHATS.codeHome, CHATS.codeQueue])
  // Nodes are coloured by their bot: the origin and task chat share the product owner's colour.
  assert.equal(l.nodes[0].color, l.nodes[1].color)
  assert.notEqual(l.nodes[1].color, l.nodes[4].color)
  for (let i = 1; i < l.nodes.length; i++) assert.ok(l.nodes[i].x > l.nodes[i - 1].x)
  assert.equal(l.nodes[6].pill?.text, '#2160 ✗')
  assert.equal(l.nodes[8].pill, null)
})

test('the node where the lane waits has a ring in its state colour', () => {
  const g = graph(DEFAULT_GRAPH_FILTERS, snap(), 1100)
  const ring = (id: string) => lane(g, id).nodes.filter((n) => n.ring).map((n) => [n.key, n.ring])
  assert.deepEqual(ring(L(CHATS.queue)), [[`chat:${CHATS.codeHome}`, 'blocked']])
  assert.deepEqual(ring(L(CHATS.story)), [[`chat:${CHATS.story}`, 'you']])
  assert.deepEqual(ring(L(CHATS.fresh)), [[`chat:${CHATS.dataHome}`, 'blocked']])
  assert.equal(lane(g, L(CHATS.fresh)).state, 'running')
  assert.equal(chipState(lane(g, L(CHATS.timeline)).task), 'waiting')
})

test('edges are the lane’s messages: unanswered ones carry their wait, arcs skip over nodes', () => {
  const g = graph(DEFAULT_GRAPH_FILTERS, snap(), 1100)
  const l = lane(g, L(CHATS.queue))
  const idx = (key: string) => l.nodes.findIndex((n) => n.key === key)
  const edge = (a: string, b: string) => l.edges.find((e) => e.from === Math.min(idx(a), idx(b)) && e.to === Math.max(idx(a), idx(b)))
  const code = edge('worker:ctx_queue', `chat:${CHATS.codeHome}`)!
  assert.equal(code.waitingSince, NOW - 45 * MIN)
  assert.ok(code.path.includes('C'), 'a non-adjacent pair is an arc')
  const biz = edge('worker:ctx_queue', `chat:${CHATS.bizHome}`)!
  assert.equal(biz.waitingSince, null)
  assert.ok(biz.path.includes('L'), 'neighbours are a straight line')
  assert.equal(biz.forward, false, 'the newest message went from Biz QA back to the worker')
  // The run's coordinator is the lane's own chat.
  assert.ok(edge(`chat:${CHATS.queue}`, 'worker:ctx_queue'))
  const later = buildGraph(snap(), DEFAULT_GRAPH_FILTERS, NOW - 5 * MIN + MIN, 1100, estimate)
  assert.ok(lane(later, L(CHATS.fresh)).edges.some((e) => e.recent))
})

test('a lane with no traffic is short; narrow panels fold extra chats into coloured dots', () => {
  const g = graph(DEFAULT_GRAPH_FILTERS, snap())
  assert.deepEqual(lane(g, L(CHATS.timeline)).nodes.map((n) => n.kind), ['origin', 'chat', 'pr', 'review', 'merged'])
  const l = lane(g, L(CHATS.queue))
  const more = l.nodes.find((n) => n.kind === 'more')!
  assert.ok(more, '420px has no room for every chat')
  const hidden = 6 - l.nodes.filter((n) => ['origin', 'chat', 'worker'].includes(n.kind)).length
  assert.equal(l.folded, hidden)
  assert.match(`${more.line1} ${more.line2}`, new RegExp(`^\\+${hidden} (bots?|chats?|workers?)`))
  assert.equal(more.dots?.length, hidden)
  assert.ok(more.dots!.every((d) => d.color >= 0))
  assert.equal(more.dots!.filter((d) => d.ring === 'blocked').length, 1)
  assert.ok(more.tip.includes('MR Code QA') && more.tip.includes('Click to show them all'))
  const svg = renderLanes(g, NOW)
  assert.ok(svg.includes(`data-expand="${L(CHATS.queue)}"`))
  assert.equal(svg.split('class="fold-dot').length - 1, g.lanes.reduce((a, ln) => a + ln.folded, 0))
  for (const d of more.dots!) assert.ok(g.bots.some(([, i]) => i === d.color))
  assert.equal(more.ring, 'blocked')
  assert.ok(l.edges.some((e) => e.to === l.nodes.indexOf(more)))
  for (const ln of g.lanes) for (const n of ln.nodes) assert.ok(n.x + (n.pill ? n.pill.w / 2 : n.r) <= 420 - 8, `${ln.task.id} ${n.key}`)
})

test('labels fit their slots and are cut on whole words', () => {
  assert.equal(fit('Decide: shared series pipeline', estimate('Decide: shared…', TYPE.body), TYPE.body, estimate), 'Decide: shared…')
  for (const l of graph().lanes) {
    for (const n of l.nodes) assert.ok(!/\w…\w/.test(n.line2))
    assert.ok(!l.head.title.endsWith(' …'))
  }
})

test('filters: closed lanes, one bot, only blocked', () => {
  assert.ok(!graph().lanes.some((l) => !l.task.open))
  assert.ok(graph({ ...DEFAULT_GRAPH_FILTERS, showClosed: true }).lanes.some((l) => l.task.id === L(CHATS.poHome) && l.state === 'done'))
  assert.deepEqual(
    graph({ ...DEFAULT_GRAPH_FILTERS, onlyBlocked: true }).lanes.map((l) => l.task.id).sort(),
    // The timeline lane waits on its own wait note only: waiting, not blocked.
    [L(CHATS.chadHome), L(CHATS.story), L(CHATS.queue)].sort()
  )
  assert.deepEqual(graph({ ...DEFAULT_GRAPH_FILTERS, bot: 'MR Data QA' }).lanes.map((l) => l.task.id).sort(), [L(CHATS.fresh), L(CHATS.dataOrphan)].sort())
})

test('bots with no chat in the window sit in one compact row', () => {
  const s = snap()
  const quiet: Snapshot = { ...s, bots: [...s.bots, { name: 'Idle bot', specialty: '', paused: false, open: 0 }] }
  const g = buildGraph(quiet, DEFAULT_GRAPH_FILTERS, NOW, 420, estimate)
  assert.deepEqual(g.idle, ['Idle bot'])
  assert.ok(legendHtml(g).includes('No chats in this window: Idle bot'))
})

test('what is drawn never spells out the owner’s question; chat nodes open their chat', () => {
  const g = graph(DEFAULT_GRAPH_FILTERS, snap(), 1100)
  const svg = renderLanes(g, NOW)
  assert.ok(svg.includes(`data-open-chat="${L(CHATS.story)}"`))
  assert.ok(svg.includes(`data-chat="${CHATS.codeHome}" data-bot="MR Code QA"`))
  assert.ok(svg.includes('⏳ 45m'))
  assert.ok(!svg.includes('Re-send the 17:00'))
  // Chat titles are drawn; message subjects stay in the chats.
  assert.ok(svg.includes('Code QA: DEV-2700'))
  assert.ok(!svg.includes('Biz QA: DEV-2700 queue messages'), 'message subjects stay in the chats')
  assert.ok(!svg.includes('<script'))
  const tasks: LaneRow[] = g.lanes.map((l) => l.task)
  const details = detailsHtml(tasks.map((t) => ({ task: t, state: chipState(t) })))
  assert.ok(details.includes('data-url="https://github.com/acme/backend/pull/2160"'))
  assert.ok(details.includes(`data-open-chat="${L(CHATS.queue)}"`))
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

test('a card’s meta line names where it waits, even when that chat is folded', () => {
  const html = renderLanes(graph(), NOW)
  const card = html.slice(html.indexOf(`data-lane="${L(CHATS.queue)}"`)).split('</section>')[0]
  assert.ok(card.includes('waits on MR Code QA'), card)
})

test('the README demo shows one of each thing the diagram draws', () => {
  const g = buildGraph(demoSnapshot(), DEFAULT_GRAPH_FILTERS, DEMO_NOW, 908, estimate)
  const byKey = (key: string) => g.lanes.find((l) => l.head.key === key && l.task.kind !== 'qa')!
  const ring = (l: Lane) => l.nodes.filter((n) => n.ring).map((n) => `${n.kind}:${n.ring}`)
  // Needs-you first, then newest activity first.
  assert.equal(g.lanes[0].head.key, 'APP-318')
  const rest = g.lanes.slice(1).map((l) => l.head.lastAt)
  assert.deepEqual(rest, [...rest].sort((a, b) => b - a))
  // The full fan-out: Home, task chat, then the reviewer, worker and three validators, the one that moved last first; then PR and review.
  const fan = g.lanes[1]
  assert.equal(fan.head.key, 'APP-311')
  assert.deepEqual(fan.nodes.map((n) => n.kind), ['origin', 'chat', 'chat', 'worker', 'chat', 'chat', 'chat', 'pr', 'review', 'merged'])
  assert.deepEqual(fan.nodes.slice(2, 7).map((n) => n.line1), ['Review Desk', 'Roadmap Lead', 'Code Check', 'Schema Check', 'Rules Check'])
  assert.equal(fan.nodes[7].pill?.text, '#482 ✓')
  assert.equal(fan.nodes[8].pill?.text, 'changes')
  assert.deepEqual(ring(byKey('APP-318')), ['chat:you'])
  assert.deepEqual(ring(byKey('APP-322')), ['worker:running'])
  assert.deepEqual(ring(byKey('APP-326')), ['pr:blocked'])
  // The unanswered question went to a QA chat the task opened: that chat is in its lane.
  const unanswered = byKey('APP-329')
  assert.deepEqual(ring(unanswered), ['chat:blocked'])
  assert.ok(unanswered.nodes.some((n) => n.line2.startsWith('Data QA: APP-329')))
  assert.equal(unanswered.edges.filter((e) => e.waitingSince !== null).length, 1)
  // Review Desk's two items share its Home lane; a chat with no item and an unclaimed QA chat are lanes too.
  assert.equal(byKey('Home').head.count, 2)
  assert.equal(g.lanes.filter((l) => l.task.kind === 'qa').length, 1)
  assert.equal(g.lanes.filter((l) => l.state === 'idle').length, 2)
  assert.deepEqual([g.lanes.length, g.chats, g.needsYou, g.waitingOnBot, g.running], [10, 15, 1, 1, 3])
})

/** Nothing passes the panel's edges, rows sit one under another, and lanes do not overlap. */
function assertWrapped(g: Graph, width: number): void {
  for (let i = 1; i < g.lanes.length; i++) assert.ok(g.lanes[i].top >= g.lanes[i - 1].top + g.lanes[i - 1].height)
  for (const l of g.lanes) {
    assert.equal(l.folded, 0, `${l.task.id} folds nothing in wrap mode`)
    assert.ok(!l.nodes.some((n) => n.kind === 'more'))
    for (const n of l.nodes) {
      assert.ok(n.x - n.hw >= SIZE.pad - 0.5 && n.x + n.hw <= width - SIZE.pad + 0.5, `${l.task.id} ${n.key} at ${n.x}`)
      assert.ok(n.y > l.top && n.y < l.top + l.height)
    }
    // Reading order: left to right in a row, then down a row.
    for (let i = 1; i < l.nodes.length; i++) {
      const [a, b] = [l.nodes[i - 1], l.nodes[i]]
      assert.ok(b.row === a.row ? b.x > a.x && b.y === a.y : b.row === a.row + 1 && b.y > a.y + SIZE.chatR * 2 + SIZE.labelsH, `${l.task.id} ${a.key}@${a.row},${a.x},${a.y} ${b.key}@${b.row},${b.x},${b.y}`)
    }
    assert.equal(l.rows, new Set(l.nodes.map((n) => n.row)).size)
  }
}

test('wrap mode: no chat folds, a long lane continues on more rows, at any width', () => {
  for (const width of [204, 300, 420, 640, 960]) {
    const s = snap()
    const all = new Set(s.tasks.map((t) => t.id))
    const g = buildGraph(s, DEFAULT_GRAPH_FILTERS, NOW, width, estimate, new Set(), true)
    assertWrapped(g, width)
    const l = lane(g, L(CHATS.queue))
    // Every chat it reached is drawn: origin, task chat, worker, Biz QA, Code QA, the Code QA chat it opened.
    assert.equal(l.nodes.filter((n) => ['origin', 'chat', 'worker'].includes(n.kind)).length, 6)
    if (width <= 420) assert.ok(l.rows > 1, `${width}px wraps`)
    // A set of ids wraps only those lanes.
    const one = buildGraph(s, DEFAULT_GRAPH_FILTERS, NOW, width, estimate, new Set(), new Set([L(CHATS.queue)]))
    assert.equal(lane(one, L(CHATS.queue)).wrapped, true)
    assert.ok(one.lanes.filter((x) => x.task.id !== L(CHATS.queue)).every((x) => !x.wrapped))
    assert.ok(all.size > 1)
  }
  const demo = buildGraph(demoSnapshot(), DEFAULT_GRAPH_FILTERS, DEMO_NOW, 396, estimate, new Set(), true)
  assertWrapped(demo, 396)
})

test('wrap mode: the connector and the edges that cross rows run from the end of a row to the start of the next', () => {
  const g = buildGraph(snap(), DEFAULT_GRAPH_FILTERS, NOW, 300, estimate, new Set(), true)
  const l = lane(g, L(CHATS.queue))
  assert.ok(l.rows > 1)
  // The spine turns once per row break: down the right margin, across, down the left margin.
  assert.equal((l.spine.match(/V/g) ?? []).length, (l.rows - 1) * 2)
  const across = l.edges.filter((e) => l.nodes[e.from].row !== l.nodes[e.to].row)
  assert.ok(across.length > 0)
  for (const e of across) {
    // Down the right margin (x 297), left across the gap (to x 9), down the left margin (x 3).
    assert.ok(/ 297 /.test(e.path) && e.path.includes('H9') && e.path.includes(' 3 '), e.path)
    // Its wait label sits in the gap under the row it leaves.
    if (e.waitingSince !== null) assert.ok(e.labelAt.y > l.nodes[e.from].y + SIZE.chatR + SIZE.labelsH)
  }
  // A one-row lane in wrap mode is laid out exactly as in one-row mode.
  const wide = buildGraph(snap(), DEFAULT_GRAPH_FILTERS, NOW, 900, estimate, new Set(), true)
  const row = buildGraph(snap(), DEFAULT_GRAPH_FILTERS, NOW, 900, estimate)
  for (const ln of row.lanes) {
    const w = lane(wide, ln.task.id)
    assert.equal(w.rows, 1)
    assert.deepEqual(w.nodes.map((n) => [n.key, n.x, n.y]), ln.nodes.map((n) => [n.key, n.x, n.y]))
    assert.deepEqual(w.edges.map((e) => e.path), ln.edges.map((e) => e.path))
  }
})

test('lanes and the chats in them follow last activity in every window, wrapped or not, and past the lane limit', () => {
  const s = snap()
  for (const window of ['24h', '7d', '30d'] as const) {
    for (const wrap of [false, true]) {
      const f = { ...DEFAULT_GRAPH_FILTERS, window }
      const all = buildGraph(s, f, NOW, 640, estimate, new Set(), wrap)
      const at = all.lanes.filter((l) => l.state !== 'you').map((l) => l.head.lastAt)
      assert.deepEqual(at, [...at].sort((a, b) => b - a), `${window} wrap=${wrap}`)
      // The lane limit keeps the first lanes of that order: the most recently active.
      const cut = buildGraph(s, f, NOW, 640, estimate, new Set(), wrap, 3)
      assert.deepEqual(cut.lanes.map((l) => l.task.id), all.lanes.slice(0, 3).map((l) => l.task.id))
    }
  }
  // Inside a lane, after the origin and its chat: the node that moved last first; folding hides the stalest.
  const wide = lane(buildGraph(s, DEFAULT_GRAPH_FILTERS, NOW, 1100, estimate), L(CHATS.queue))
  const moved = nodeActivity(wide.task)
  const order = wide.nodes.slice(2).filter((n) => ['chat', 'worker'].includes(n.kind)).map((n) => moved.get(n.key) ?? 0)
  assert.deepEqual(order, [...order].sort((a, b) => b - a))
  const narrow = lane(buildGraph(s, DEFAULT_GRAPH_FILTERS, NOW, 420, estimate), L(CHATS.queue))
  const kept = narrow.nodes.filter((n) => ['origin', 'chat', 'worker'].includes(n.kind)).map((n) => n.key)
  assert.ok(narrow.folded > 0)
  assert.deepEqual(kept, wide.nodes.slice(0, kept.length).map((n) => n.key))
})
