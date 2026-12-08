// `orca plugin check` renders the panel once per scenario. Every worker request is stubbed, so
// check never runs the real orca or gh CLI.
import { defineCheck } from 'orca/testing'
import { buildSnapshot } from './domain/snapshot'
import type { Snapshot } from './protocol'
import { inputsOf, NOW, world } from './test/fixtures'

const busy: Snapshot = buildSnapshot(inputsOf(world()), { now: NOW, includeClosed: true, staleMs: 20 * 60_000 })
const empty: Snapshot = { fetchedAt: NOW, includeClosed: false, bots: busy.bots.map((b) => ({ ...b, open: 0 })), tasks: [], feed: [], errors: [] }
const cliError: Snapshot = {
  ...empty,
  bots: [],
  errors: [{ source: 'bots', message: 'The orca CLI was not found (ORCA_CLI_COMMAND, PATH, /Applications/Orca.app).' }]
}

// ~120 tasks: the panel draws 25 and a "Show more" button, under the 5000-node render limit.
const many: Snapshot = {
  ...busy,
  tasks: Array.from({ length: 120 }, (_, i) => ({ ...busy.tasks[i % busy.tasks.length], id: `t${i}`, number: 1000 + i }))
}

const answering = (snapshot: Snapshot) => ({
  'mv.snapshot': () => ({ snapshot }),
  'mv.refresh': () => ({ snapshot }),
  'mv.watch': () => ({ renew: true as const }),
  'mv.openChat': () => ({ ok: true, message: 'Opened.' })
})

export default defineCheck({
  busy: { storage: { snapshot: busy as never, filters: { bot: '', onlyBlocked: false, scope: 'recent' } }, requests: answering(busy) },
  blocked: { storage: { snapshot: busy as never, filters: { bot: '', onlyBlocked: true, scope: 'open' } }, requests: answering(busy) },
  botFilter: { storage: { snapshot: busy as never, filters: { bot: 'MR Data QA', onlyBlocked: false, scope: 'open' } }, requests: answering(busy) },
  many: { storage: { snapshot: many as never }, requests: answering(many) },
  empty: { requests: answering(empty) },
  cliError: { requests: answering(cliError) },
  workerDown: {
    requests: {
      'mv.snapshot': () => {
        throw Object.assign(new Error('The plugin worker is not running.'), { code: 'unavailable' })
      },
      'mv.watch': () => ({ renew: true as const })
    }
  }
})
