// The plugin's worker (manifest `main`): answers the panel, polls the orca and gh CLIs while a
// panel is open (src/worker/poller.ts), and hears agent status changes. A save restarts it and
// drops in-memory caches; the last snapshot lives in orca.storage so a panel opens at once.
import type { OrcaWorkerApi } from 'orca/worker'
import { STORAGE_KEYS, type Snapshot } from './protocol'
import { openChat } from './worker/orca-cli'
import { cliSources, Poller, type Sources } from './worker/poller'

/** Holding a watch this long, then answering, keeps each request under Orca's 120 s cap. */
export const HOLD_MS = 100_000

let poller: Poller | null = null
let sources: Sources = cliSources

/** Tests swap the CLI sources before activate; Orca never calls this. */
export function setSources(next: Sources | null): void {
  sources = next ?? cliSources
}

const isSnapshot = (v: unknown): v is Snapshot =>
  Boolean(v) && typeof v === 'object' && Array.isArray((v as Snapshot).tasks) && Array.isArray((v as Snapshot).feed)

function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve()
    const timer = setTimeout(done, ms)
    function done() {
      clearTimeout(timer)
      signal.removeEventListener('abort', done)
      resolve()
    }
    signal.addEventListener('abort', done)
  })
}

export default function activate(orca: OrcaWorkerApi): void {
  poller?.stop()
  const p = new Poller({
    sources,
    now: () => Date.now(),
    loadSnapshot: async () => {
      const value = await orca.storage.get(STORAGE_KEYS.snapshot)
      return isSnapshot(value) ? value : null
    },
    saveSnapshot: (s) => orca.storage.set(STORAGE_KEYS.snapshot, s as never),
    post: (delta) => orca.panels.post('mv.changed', delta),
    settings: async () => {
      const s = await orca.settings.get().catch(() => ({}) as Record<string, unknown>)
      const stale = Number(s.staleMinutes)
      return {
        staleMinutes: Number.isFinite(stale) && stale > 0 ? stale : 20,
        linearWorkspace: typeof s.linearWorkspace === 'string' ? s.linearWorkspace : ''
      }
    },
    log: (m) => orca.log(m)
  })
  poller = p
  let leaseSeq = 0

  orca.panels.handle('mv.snapshot', async ({ includeClosed }) => {
    const snapshot = await p.current()
    // Fresh data follows as an mv.changed post; the panel draws the stored snapshot meanwhile.
    void p.poll({ includeClosed }).catch((e) => orca.log(`poll failed: ${(e as Error).message}`))
    return { snapshot }
  })

  orca.panels.handle('mv.watch', async ({ includeClosed, holdMs }, { signal }) => {
    const id = ++leaseSeq
    p.attach(id, includeClosed)
    try {
      await wait(Math.min(Math.max(holdMs ?? HOLD_MS, 0), HOLD_MS), signal)
    } finally {
      p.detach(id)
    }
    return { renew: true as const }
  })

  orca.panels.handle('mv.refresh', async ({ includeClosed }) => ({ snapshot: await p.poll({ force: true, includeClosed }) }))

  orca.panels.handle('mv.openChat', async ({ bot, chatId }) => {
    try {
      await openChat(bot, chatId)
      return { ok: true, message: `Opened the chat in ${bot}.` }
    } catch (e) {
      return { ok: false, message: (e as Error).message }
    }
  })

  // Live agent state per chat when Orca's sessionId is the chat's id, and a poll soon either way.
  orca.events.on('agent.status.changed', (event) => {
    const id = event.sessionId?.toLowerCase()
    if (id) p.agentStates[id] = event.state
    p.nudge()
  })
}

export function deactivate(): void {
  poller?.stop()
  poller = null
}
