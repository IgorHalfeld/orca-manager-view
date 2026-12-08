// The Manager View panel (an html frame): the diagram by default, a compact Details tab. It never
// polls: it holds one `mv.watch` open (the worker polls only then) and applies `mv.changed` deltas.
import { applyDelta } from '../domain/snapshot'
import { STORAGE_KEYS, type LaneRow, type Snapshot } from '../protocol'
import { buildGraph, chipState, DEFAULT_GRAPH_FILTERS, estimate, filterLanes, LANE_LIMIT, laneSort, WINDOWS, type GraphFilters, type LaneLayout, type Measure, type WindowKey } from './model'
import { cardHtml, detailsHtml, esc, legendHtml, renderLanes } from './render'
import { STYLE } from './style'

const FILTERS_KEY = 'graphFilters'
const COLLAPSED_KEY = 'collapsedLanes'
const LAYOUT_KEY = 'laneLayout'

let snapshot: Snapshot | null = null
let filters: GraphFilters = { ...DEFAULT_GRAPH_FILTERS }
/** Task ids whose lane is folded to its header. */
let collapsed = new Set<string>()
/** One row per lane with extra chats folded (default), or wrapped onto more rows. Saved by hand in storage. */
let layout: LaneLayout = 'row'
/** Lanes whose folded chats were clicked open: they wrap even in one-row mode (until the toggle changes). */
const opened = new Set<string>()
let tab: 'diagram' | 'details' = 'diagram'
/** Lanes drawn: LANE_LIMIT, and LANE_LIMIT more per "show more" click. */
let limit = LANE_LIMIT
let note: { tone: 'neutral' | 'danger'; text: string } | null = null
let failure: string | null = null
let loading = false

const isSnapshot = (v: unknown): v is Snapshot =>
  Boolean(v) && typeof v === 'object' && Array.isArray((v as Snapshot).tasks) && Array.isArray((v as Snapshot).lanes) && Array.isArray((v as Snapshot).feed)
const message = (e: unknown) => (e as Error)?.message || 'The worker did not answer.'

function take(next: Snapshot | null): void {
  if (next && (!snapshot || next.fetchedAt >= snapshot.fetchedAt)) snapshot = next
}

const style = document.createElement('style')
style.textContent = STYLE
document.head.appendChild(style)
const app = document.createElement('div')
app.id = 'app'
document.body.appendChild(app)
const card = document.createElement('div')
card.id = 'card'
card.hidden = true
document.body.appendChild(card)

function ago(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 60) return `${s}s`
  const m = Math.round(s / 60)
  return m < 60 ? `${m}m` : `${Math.round(m / 60)}h`
}

const canvas = document.createElement('canvas').getContext('2d')
const fontFamily = () => getComputedStyle(document.body).fontFamily || 'system-ui, sans-serif'
/** Real text widths in the panel's font, at the token's size and weight, so labels fit their slots. */
const measure: Measure = (text, font) => {
  if (!canvas) return estimate(text, font)
  canvas.font = `${font.weight} ${font.px}px ${fontFamily()}`
  return canvas.measureText(text).width
}

function render(): void {
  const now = Date.now()
  const s = snapshot
  // Lay out to the panel's real width: sizes stay in px, nothing is stretched.
  // The panel's padding (24) and a card's padding and border (26).
  const width = Math.max(220, (app.clientWidth || document.documentElement.clientWidth) - 24 - 26)
  const graph = s ? buildGraph(s, filters, now, width, measure, collapsed, layout === 'wrap' || opened, limit) : null
  const bots = s?.bots ?? []
  const botOptions = [`<option value="">All bots</option>`, ...bots.map((b) => `<option value="${esc(b.name)}"${b.name === filters.bot ? ' selected' : ''}>${esc(b.name)}</option>`)]
  const errors = s?.errors ?? []
  let view = ''
  if (!s) view = `<p class="muted empty">${loading ? 'Reading bots, items and messages…' : 'Nothing yet.'}</p>`
  else if (tab === 'diagram') {
    view = graph!.lanes.length ? renderLanes(graph!, now) : `<p class="muted empty">${filters.onlyBlocked ? 'Nothing blocked.' : `No chat moved in the last ${filters.window}.`}</p>`
    view +=
      legendHtml(graph!) +
      `<div class="legend"><span><span class="dot you"></span>needs you</span><span><span class="dot blocked"></span>on a bot or CI</span>` +
      `<span><span class="dot running"></span>running</span><span><span class="dot waiting"></span>waiting</span><span><span class="dot idle"></span>idle</span>` +
      (filters.showClosed ? `<span><span class="dot done"></span>done</span>` : '') +
      `<span>- - unanswered</span></div>`
  } else {
    view = detailsHtml(
      filterLanes(s, filters, now)
        .sort(laneSort)
        .slice(0, limit)
        .map((t) => ({ task: t, state: chipState(t) }))
    )
    if (graph!.more) view += `<button class="more-lanes" data-action="more">Show ${graph!.more} more</button>`
  }
  app.innerHTML =
    `<div class="top"><h1>Manager View</h1><button data-action="refresh"${loading ? ' disabled' : ''}>${loading ? 'Refreshing…' : 'Refresh'}</button></div>` +
    `<div class="counts">${
      graph
        ? `<span title="Chats drawn in the lanes these filters keep">${graph.chats} chats shown</span>` +
          `<span class="count-you" title="Lanes waiting for your answer">● ${graph.needsYou} need you</span>` +
          `<span class="count-blocked" title="Lanes waiting on another bot's chat or a worker">${graph.waitingOnBot} waiting on a bot</span>` +
          `<span class="count-running" title="Lanes a bot or worker is working on now">${graph.running} running</span>` +
          `<span>updated ${ago(now - s!.fetchedAt)} ago</span>`
        : ''
    }</div>` +
    `<div class="controls"><select data-action="bot" aria-label="Bot">${botOptions.join('')}</select>` +
    `<select class="window" data-action="window" aria-label="Active within" title="Show chats that moved within">${(Object.keys(WINDOWS) as WindowKey[])
      .map((w) => `<option value="${w}"${w === filters.window ? ' selected' : ''}>${w}</option>`)
      .join('')}</select>` +
    `<label class="toggle"><input type="checkbox" data-action="blocked"${filters.onlyBlocked ? ' checked' : ''}>only blocked</label>` +
    `<label class="toggle"><input type="checkbox" data-action="closed"${filters.showClosed ? ' checked' : ''}>closed</label>` +
    `<label class="toggle" title="Continue long lanes on more rows instead of folding chats"><input type="checkbox" data-action="wrap"${layout === 'wrap' ? ' checked' : ''}>wrap</label>` +
    (tab === 'diagram' && graph?.lanes.length
      ? `<button data-action="fold">${graph.lanes.every((l) => l.collapsed) ? 'Expand all' : 'Collapse all'}</button>`
      : '') +
    `<span class="tabs" role="tablist"><button role="tab" data-tab="diagram" aria-selected="${tab === 'diagram'}">Diagram</button><button role="tab" data-tab="details" aria-selected="${tab === 'details'}">Details</button></span></div>` +
    (failure ? `<div class="error">${esc(failure)}</div>` : '') +
    (errors.length ? `<div class="error" title="${esc(errors.map((e) => e.message).join('\n'))}">${esc(errors[0].message)}${errors.length > 1 ? ` (+${errors.length - 1})` : ''}</div>` : '') +
    view +
    (note ? `<div class="note ${note.tone}">${esc(note.text)}</div>` : '')
}

function task(id: string): LaneRow | undefined {
  return snapshot?.lanes.find((t) => t.id === id)
}

async function openChat(t: LaneRow): Promise<void> {
  if (!t.chat) {
    note = { tone: 'danger', text: `${t.bot} has no chat to open.` }
    return render()
  }
  return openChatOf(t.bot, t.chat.id)
}

async function openChatOf(bot: string, chatId: string): Promise<void> {
  note = { tone: 'neutral', text: `Opening ${bot}'s chat…` }
  render()
  try {
    const answer = await orca.plugin.request('mv.openChat', { bot, chatId })
    note = answer.ok ? null : { tone: 'danger', text: answer.message }
  } catch (e) {
    note = { tone: 'danger', text: message(e) }
  }
  render()
}

async function openUrl(url: string): Promise<void> {
  try {
    if (!orca.shell) throw new Error('Opening links needs the Orca desktop app.')
    const { opened } = await orca.shell.openExternal(url)
    note = opened ? null : { tone: 'neutral', text: 'Not opened.' }
  } catch (e) {
    note = { tone: 'danger', text: message(e) }
  }
  render()
}

function saveCollapsed(next: Set<string>): void {
  // Only ids still in the snapshot are kept, so closed tasks do not pile up.
  const live = new Set(snapshot?.lanes.map((t) => t.id) ?? [])
  collapsed = new Set([...next].filter((id) => live.has(id)))
  void orca.storage.set(COLLAPSED_KEY, [...collapsed] as never).catch(() => {})
  render()
}

function toggleLane(id: string): void {
  const next = new Set(collapsed)
  if (!next.delete(id)) next.add(id)
  saveCollapsed(next)
}

function saveLayout(next: LaneLayout): void {
  layout = next
  opened.clear()
  // Written by hand: the storage call is the one that persists across reloads in this Orca.
  void orca.storage.set(LAYOUT_KEY, next as never).catch(() => {})
  render()
}

/** The folded chats of one lane, clicked: that lane wraps so every chat shows. */
function openFolded(id: string): void {
  opened.add(id)
  render()
}

function saveFilters(next: GraphFilters): void {
  const scopeChanged = next.showClosed !== filters.showClosed
  filters = next
  limit = LANE_LIMIT
  void orca.storage.set(FILTERS_KEY, filters as never).catch(() => {})
  render()
  if (scopeChanged) {
    watchAbort?.abort()
    void refresh()
  }
}

async function refresh(): Promise<void> {
  loading = true
  render()
  try {
    const answer = await orca.plugin.request('mv.refresh', { includeClosed: filters.showClosed }, { timeoutMs: 90_000 })
    take(answer.snapshot)
    failure = null
  } catch (e) {
    failure = message(e)
  } finally {
    loading = false
    render()
  }
}

app.addEventListener('click', (ev) => {
  const el = ev.target as Element
  const chip = el.closest('[data-task]')
  const openChatEl = el.closest('[data-open-chat]')
  const url = el.closest('[data-url]')
  const action = el.closest('[data-action]')?.getAttribute('data-action')
  const tabEl = el.closest('[data-tab]')
  if (url) return void openUrl(url.getAttribute('data-url')!)
  if (openChatEl) {
    const t = task(openChatEl.getAttribute('data-open-chat')!)
    if (t) void openChat(t)
    return
  }
  const expand = el.closest('svg [data-expand]')
  if (expand) return openFolded(expand.getAttribute('data-expand')!)
  const toggle = el.closest('[data-toggle]')
  if (toggle) return toggleLane(toggle.getAttribute('data-toggle')!)
  const chatNode = el.closest('svg [data-chat]')
  if (chatNode) return void openChatOf(chatNode.getAttribute('data-bot')!, chatNode.getAttribute('data-chat')!)
  const prNode = el.closest('svg [data-pr]')
  if (prNode) {
    const t = task(prNode.getAttribute('data-pr')!)
    const pr = t?.prs.find((p) => p.state === 'open' || p.state === 'draft') ?? t?.prs[0]
    if (pr) void openUrl(pr.url)
    return
  }
  if (chip && chip.closest('svg')) {
    const t = task(chip.getAttribute('data-task')!)
    if (t) void openChat(t)
    return
  }
  if (tabEl) {
    tab = tabEl.getAttribute('data-tab') === 'details' ? 'details' : 'diagram'
    card.hidden = true
    return render()
  }
  if (action === 'refresh') void refresh()
  if (action === 'more') {
    limit += LANE_LIMIT
    return render()
  }
  if (action === 'fold') {
    const ids = snapshot ? filterLanes(snapshot, filters, Date.now()).map((t) => t.id) : []
    const allFolded = ids.every((id) => collapsed.has(id))
    const next = new Set(collapsed)
    for (const id of ids) allFolded ? next.delete(id) : next.add(id)
    saveCollapsed(next)
  }
})

app.addEventListener('change', (ev) => {
  const el = ev.target as HTMLInputElement & HTMLSelectElement
  const action = el.getAttribute('data-action')
  if (action === 'bot') saveFilters({ ...filters, bot: el.value })
  if (action === 'window' && el.value in WINDOWS) saveFilters({ ...filters, window: el.value as WindowKey })
  if (action === 'blocked') saveFilters({ ...filters, onlyBlocked: el.checked })
  if (action === 'closed') saveFilters({ ...filters, showClosed: el.checked })
  if (action === 'wrap') saveLayout(el.checked ? 'wrap' : 'row')
})

app.addEventListener('keydown', (ev) => {
  if (ev.key !== 'Enter' && ev.key !== ' ') return
  const expand = (ev.target as Element).closest('svg [data-expand]')
  if (expand) {
    ev.preventDefault()
    return openFolded(expand.getAttribute('data-expand')!)
  }
  const chatNode = (ev.target as Element).closest('svg [data-chat]')
  if (chatNode) {
    ev.preventDefault()
    return void openChatOf(chatNode.getAttribute('data-bot')!, chatNode.getAttribute('data-chat')!)
  }
  const el = (ev.target as Element).closest('[data-task],[data-open-chat]')
  if (!el) return
  ev.preventDefault()
  const t = task(el.getAttribute('data-task') ?? el.getAttribute('data-open-chat')!)
  if (t) void openChat(t)
})

// The hover card on a lane's title: secondary detail, never the owner's question.
app.addEventListener('mouseover', (ev) => {
  const chip = (ev.target as Element).closest('[data-task-head]')
  const t = chip ? task(chip.getAttribute('data-task-head')!) : undefined
  if (!t) return void (card.hidden = true)
  card.innerHTML = cardHtml(t, chipState(t))
  const box = chip!.getBoundingClientRect()
  card.hidden = false
  const left = Math.min(box.left, window.innerWidth - card.offsetWidth - 8)
  card.style.left = `${Math.max(4, left)}px`
  card.style.top = `${box.bottom + 6}px`
})
app.addEventListener('mouseleave', () => (card.hidden = true))

let watchAbort: AbortController | null = null

/** One `mv.watch` pending for the frame's life; the worker answers every ~100 s and it asks again. */
async function watch(): Promise<void> {
  let failures = 0
  let quick = 0
  for (;;) {
    const controller = new AbortController()
    watchAbort = controller
    const started = Date.now()
    try {
      await orca.plugin.request('mv.watch', { includeClosed: filters.showClosed }, { signal: controller.signal, timeoutMs: 120_000 })
      failures = 0
      // A worker that answers at once is not holding the watch: stop rather than spin.
      if (Date.now() - started < 1_000 && !controller.signal.aborted && ++quick >= 3) return
    } catch (e) {
      if (!controller.signal.aborted && ++failures >= 3) {
        failure = `Live updates stopped: ${message(e)}. Press Refresh to try again.`
        return render()
      }
    }
  }
}

async function start(): Promise<void> {
  orca.plugin.on('mv.changed', (delta) => {
    snapshot = applyDelta(snapshot, delta)
    render()
  })
  orca.on('theme', () => render())
  const [cached, saved, folded, savedLayout] = await Promise.all([
    orca.storage.get(STORAGE_KEYS.snapshot).catch(() => null),
    orca.storage.get(FILTERS_KEY).catch(() => null),
    orca.storage.get(COLLAPSED_KEY).catch(() => null),
    orca.storage.get(LAYOUT_KEY).catch(() => null)
  ])
  if (savedLayout === 'wrap') layout = 'wrap'
  if (Array.isArray(folded)) collapsed = new Set(folded.filter((id): id is string => typeof id === 'string'))
  if (saved && typeof saved === 'object' && !Array.isArray(saved)) filters = { ...DEFAULT_GRAPH_FILTERS, ...(saved as Partial<GraphFilters>) }
  if (!(filters.window in WINDOWS)) filters.window = DEFAULT_GRAPH_FILTERS.window
  if (isSnapshot(cached)) take(cached)
  loading = !snapshot
  render()
  try {
    const answer = await orca.plugin.request('mv.snapshot', { includeClosed: filters.showClosed })
    take(answer.snapshot)
  } catch (e) {
    failure = message(e)
  }
  loading = false
  render()
  // Ages and the "unanswered for" labels move with the clock: redraw, no data is fetched.
  setInterval(render, 30_000)
  let lastWidth = app.clientWidth
  new ResizeObserver(() => {
    if (app.clientWidth !== lastWidth) {
      lastWidth = app.clientWidth
      render()
    }
  }).observe(app)
  void watch()
}

void start()
