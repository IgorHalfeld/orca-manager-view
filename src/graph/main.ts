// The Manager View panel (an html frame): the diagram by default, a compact Details tab. It never
// polls: it holds one `mv.watch` open (the worker polls only then) and applies `mv.changed` deltas.
import { applyDelta } from '../domain/snapshot'
import { STORAGE_KEYS, type Snapshot, type TaskRow } from '../protocol'
import { buildGraph, chipState, DEFAULT_GRAPH_FILTERS, filterTasks, type GraphFilters } from './model'
import { cardHtml, detailsHtml, esc, renderSvg } from './render'
import { STYLE } from './style'

const FILTERS_KEY = 'graphFilters'

let snapshot: Snapshot | null = null
let filters: GraphFilters = { ...DEFAULT_GRAPH_FILTERS }
let tab: 'diagram' | 'details' = 'diagram'
let note: { tone: 'neutral' | 'danger'; text: string } | null = null
let failure: string | null = null
let loading = false

const isSnapshot = (v: unknown): v is Snapshot =>
  Boolean(v) && typeof v === 'object' && Array.isArray((v as Snapshot).tasks) && Array.isArray((v as Snapshot).feed)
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

function render(): void {
  const now = Date.now()
  const s = snapshot
  const graph = s ? buildGraph(s, filters, now) : null
  const bots = s?.bots ?? []
  const botOptions = [`<option value="">All bots</option>`, ...bots.map((b) => `<option value="${esc(b.name)}"${b.name === filters.bot ? ' selected' : ''}>${esc(b.name)}</option>`)]
  const errors = s?.errors ?? []
  let view = ''
  if (!s) view = `<p class="muted empty">${loading ? 'Reading bots, items and messages…' : 'Nothing yet.'}</p>`
  else if (tab === 'diagram') {
    view = graph!.chips.length || graph!.edges.length || graph!.nodes.length ? renderSvg(graph!, now) : '<p class="muted empty">No bots.</p>'
    if (!graph!.chips.length) view += `<p class="muted empty">${filters.onlyBlocked ? 'Nothing blocked.' : 'No open tasks.'}</p>`
    view +=
      `<div class="legend"><span><span class="dot you"></span>needs you</span><span><span class="dot blocked"></span>blocked</span>` +
      `<span><span class="dot running"></span>running</span><span><span class="dot waiting"></span>waiting</span>` +
      (filters.showClosed ? `<span><span class="dot done"></span>done</span>` : '') +
      `<span>- - unanswered</span></div>`
  } else {
    view = detailsHtml(filterTasks(s, filters).map((t) => ({ task: t, state: chipState(t) })))
  }
  app.innerHTML =
    `<div class="top"><h1>Manager View</h1><button data-action="refresh"${loading ? ' disabled' : ''}>${loading ? 'Refreshing…' : 'Refresh'}</button></div>` +
    `<div class="counts">${
      graph
        ? `<span class="count-you" title="Tasks waiting for your answer">● ${graph.needsYou} need you</span><span class="count-blocked">${graph.blocked} blocked</span><span>${s!.tasks.filter((t) => t.open).length} open</span><span>updated ${ago(now - s!.fetchedAt)} ago</span>`
        : ''
    }</div>` +
    `<div class="controls"><select data-action="bot" aria-label="Bot">${botOptions.join('')}</select>` +
    `<label class="toggle"><input type="checkbox" data-action="blocked"${filters.onlyBlocked ? ' checked' : ''}>only blocked</label>` +
    `<label class="toggle"><input type="checkbox" data-action="closed"${filters.showClosed ? ' checked' : ''}>closed</label>` +
    `<span class="tabs" role="tablist"><button role="tab" data-tab="diagram" aria-selected="${tab === 'diagram'}">Diagram</button><button role="tab" data-tab="details" aria-selected="${tab === 'details'}">Details</button></span></div>` +
    (failure ? `<div class="error">${esc(failure)}</div>` : '') +
    (errors.length ? `<div class="error" title="${esc(errors.map((e) => e.message).join('\n'))}">${esc(errors[0].message)}${errors.length > 1 ? ` (+${errors.length - 1})` : ''}</div>` : '') +
    view +
    (note ? `<div class="note ${note.tone}">${esc(note.text)}</div>` : '')
}

function task(id: string): TaskRow | undefined {
  return snapshot?.tasks.find((t) => t.id === id)
}

async function openChat(t: TaskRow): Promise<void> {
  if (!t.chat) {
    note = { tone: 'danger', text: `${t.bot} has no chat to open.` }
    return render()
  }
  note = { tone: 'neutral', text: `Opening ${t.bot}'s chat…` }
  render()
  try {
    const answer = await orca.plugin.request('mv.openChat', { bot: t.bot, chatId: t.chat.id })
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

function saveFilters(next: GraphFilters): void {
  const scopeChanged = next.showClosed !== filters.showClosed
  filters = next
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
  const node = el.closest('[data-node]')
  const action = el.closest('[data-action]')?.getAttribute('data-action')
  const tabEl = el.closest('[data-tab]')
  if (url) return void openUrl(url.getAttribute('data-url')!)
  if (openChatEl) {
    const t = task(openChatEl.getAttribute('data-open-chat')!)
    if (t) void openChat(t)
    return
  }
  if (chip && chip.closest('svg')) {
    const t = task(chip.getAttribute('data-task')!)
    if (t) void openChat(t)
    return
  }
  if (node && node.getAttribute('data-node')!.startsWith('bot:')) {
    const bot = node.getAttribute('data-node')!.slice(4)
    return saveFilters({ ...filters, bot: filters.bot === bot ? '' : bot })
  }
  if (tabEl) {
    tab = tabEl.getAttribute('data-tab') === 'details' ? 'details' : 'diagram'
    card.hidden = true
    return render()
  }
  if (action === 'refresh') void refresh()
})

app.addEventListener('change', (ev) => {
  const el = ev.target as HTMLInputElement & HTMLSelectElement
  const action = el.getAttribute('data-action')
  if (action === 'bot') saveFilters({ ...filters, bot: el.value })
  if (action === 'blocked') saveFilters({ ...filters, onlyBlocked: el.checked })
  if (action === 'closed') saveFilters({ ...filters, showClosed: el.checked })
})

app.addEventListener('keydown', (ev) => {
  if (ev.key !== 'Enter' && ev.key !== ' ') return
  const el = (ev.target as Element).closest('[data-task],[data-open-chat]')
  if (!el) return
  ev.preventDefault()
  const t = task(el.getAttribute('data-task') ?? el.getAttribute('data-open-chat')!)
  if (t) void openChat(t)
})

// The hover card: secondary detail, never the owner's question.
app.addEventListener('mouseover', (ev) => {
  const chip = (ev.target as Element).closest('svg [data-task]')
  const t = chip ? task(chip.getAttribute('data-task')!) : undefined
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
  const [cached, saved] = await Promise.all([
    orca.storage.get(STORAGE_KEYS.snapshot).catch(() => null),
    orca.storage.get(FILTERS_KEY).catch(() => null)
  ])
  if (saved && typeof saved === 'object' && !Array.isArray(saved)) filters = { ...DEFAULT_GRAPH_FILTERS, ...(saved as Partial<GraphFilters>) }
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
  void watch()
}

void start()
