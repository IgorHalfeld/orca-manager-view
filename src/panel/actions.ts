// What the panel does. It never polls: it holds one `mv.watch` request open while it is shown
// (the worker polls only then) and applies the `mv.changed` deltas the worker posts.
import { plugin, read, set, shell, storage, update } from 'orca'
import { applyDelta } from '../domain/snapshot'
import { DEFAULT_FILTERS, STORAGE_KEYS, type Filters, type Snapshot, type SnapshotDelta, type TaskRow } from '../protocol'
import { failure, filters, loading, notes, PAGE, remember, shown, snapshot, touched } from './state'

const includeClosed = () => read(filters).scope === 'recent'
const message = (e: unknown) => (e as Error)?.message || 'The worker did not answer.'
const isSnapshot = (v: unknown): v is Snapshot =>
  Boolean(v) && typeof v === 'object' && Array.isArray((v as Snapshot).tasks) && Array.isArray((v as Snapshot).feed)

/** Takes a snapshot unless the one drawn is newer. */
function take(next: Snapshot | null): void {
  if (!next) return
  const current = read(snapshot)
  if (!current || next.fetchedAt >= current.fetchedAt) set(snapshot, next)
}

export function onDelta(delta: SnapshotDelta): void {
  set(snapshot, applyDelta(read(snapshot), delta))
}

/** Storage first (instant), then the worker's copy; fresh data arrives as mv.changed. */
export async function load(signal: AbortSignal): Promise<void> {
  const [cached, saved] = await Promise.all([
    storage.get(STORAGE_KEYS.snapshot).catch(() => null),
    storage.get(STORAGE_KEYS.filters).catch(() => null)
  ])
  if (signal.aborted) return
  if (saved && typeof saved === 'object' && !Array.isArray(saved) && !touched.has(STORAGE_KEYS.filters)) {
    set(filters, { ...DEFAULT_FILTERS, ...(saved as Partial<Filters>) })
  }
  if (isSnapshot(cached)) take(cached)
  set(loading, !read(snapshot))
  try {
    const answer = await plugin.request('mv.snapshot', { includeClosed: includeClosed() }, { signal })
    take(answer.snapshot)
    set(failure, null)
  } catch (e) {
    if (!signal.aborted) set(failure, message(e))
  } finally {
    if (!signal.aborted) set(loading, false)
  }
}

let watchAbort: AbortController | null = null

/**
 * Keeps one `mv.watch` pending for as long as the panel lives: the worker answers it every
 * ~100 s and the loop asks again at once. Closing the panel aborts it, and the worker stops polling.
 */
export async function watch(signal: AbortSignal): Promise<void> {
  let failures = 0
  let quick = 0
  while (!signal.aborted) {
    const started = Date.now()
    const controller = new AbortController()
    watchAbort = controller
    const stop = () => controller.abort()
    signal.addEventListener('abort', stop)
    try {
      await plugin.request('mv.watch', { includeClosed: includeClosed() }, { signal: controller.signal, timeoutMs: 120_000 })
      failures = 0
      // A worker that answers at once is not holding the watch (an old worker, a stub): stop
      // rather than spin. Refresh still works.
      if (Date.now() - started < 1_000 && !controller.signal.aborted && ++quick >= 3) return
    } catch (e) {
      if (signal.aborted) return
      if (!controller.signal.aborted && ++failures >= 3) {
        set(failure, `Live updates stopped: ${message(e)}. Press Refresh to try again.`)
        return
      }
    } finally {
      signal.removeEventListener('abort', stop)
    }
  }
}

/** Asks the worker to poll now and draws the answer. */
export async function refresh(): Promise<void> {
  set(loading, true)
  try {
    const answer = await plugin.request('mv.refresh', { includeClosed: includeClosed() }, { timeoutMs: 90_000 })
    take(answer.snapshot)
    set(failure, null)
  } catch (e) {
    set(failure, message(e))
  } finally {
    set(loading, false)
  }
}

export function changeFilters(patch: Partial<Filters>): void {
  const before = read(filters)
  const next = { ...before, ...patch }
  remember(filters, STORAGE_KEYS.filters, next)
  set(shown, PAGE)
  if (next.scope !== before.scope) {
    // Renew the watch with the new scope; refresh draws the closed items now.
    watchAbort?.abort()
    void refresh()
  }
}

export const showMore = () => update(shown, (n) => n + PAGE)

function note(task: TaskRow, tone: 'neutral' | 'success' | 'danger', text: string): void {
  update(notes, (all) => ({ ...all, [task.id]: { tone, text } }))
}

export async function openUrl(task: TaskRow, url: string): Promise<void> {
  try {
    const { opened } = await shell.openExternal(url)
    if (!opened) note(task, 'neutral', 'Not opened.')
  } catch (e) {
    note(task, 'danger', message(e))
  }
}

export async function openChat(task: TaskRow): Promise<void> {
  if (!task.chat) return
  note(task, 'neutral', 'Opening the chat…')
  try {
    const answer = await plugin.request('mv.openChat', { bot: task.bot, chatId: task.chat.id })
    note(task, answer.ok ? 'success' : 'danger', answer.message)
  } catch (e) {
    note(task, 'danger', message(e))
  }
}
