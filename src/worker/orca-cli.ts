// The orca and gh CLIs, the only way a plugin can read bots, items, chats and orchestration mail:
// the plugin host API has none of it. Every call goes through exec.ts's runner (tests replace it).
import type { RawBot, RawChat, RawGate, RawGhPr, RawItem, RawItemEvent, RawMessage, RawWorker } from '../domain/raw'
import { runFirst, type ExecError } from './exec'

/** ORCA_CLI_COMMAND (set in Orca terminals), then `orca` on PATH, then the macOS app bundle. */
export const orcaCandidates = (): string[] =>
  [process.env.ORCA_CLI_COMMAND, 'orca', '/Applications/Orca.app/Contents/Resources/bin/orca'].filter((c): c is string => Boolean(c))

export const GH_CANDIDATES = ['gh', '/opt/homebrew/bin/gh', '/usr/local/bin/gh', '/usr/bin/gh']

/** A failed source, with a message the panel shows as is. */
export class CliError extends Error {
  constructor(
    readonly source: string,
    message: string
  ) {
    super(message)
  }
}

const firstLine = (s: string) => s.trim().split('\n')[0] || 'unknown error'

/** Runs `orca <args> --json` and answers its `result`. */
export async function orca<T>(source: string, args: string[]): Promise<T> {
  let out: string
  try {
    out = await runFirst(orcaCandidates(), [...args, '--json'])
  } catch (error) {
    const e = error as ExecError
    if (e.code === 'ENOENT') throw new CliError(source, 'The orca CLI was not found (ORCA_CLI_COMMAND, PATH, /Applications/Orca.app).')
    // A failing orca CLI still prints its JSON error on stdout or stderr.
    const text = String(e.stdout || e.stderr || e.message || '')
    throw new CliError(source, `orca ${args.slice(0, 3).join(' ')} failed: ${parseError(text) ?? firstLine(text)}`)
  }
  let parsed: { ok?: boolean; result?: T; error?: { code?: string; message?: string } }
  try {
    parsed = JSON.parse(out)
  } catch {
    throw new CliError(source, `orca ${args.slice(0, 3).join(' ')} printed something that is not JSON.`)
  }
  if (!parsed.ok) throw new CliError(source, `orca ${args.slice(0, 3).join(' ')} failed: ${parsed.error?.message ?? 'no result'}`)
  return parsed.result as T
}

function parseError(text: string): string | null {
  try {
    const parsed = JSON.parse(text) as { error?: { message?: string } }
    return parsed.error?.message ?? null
  } catch {
    return null
  }
}

export const fetchBots = async (): Promise<RawBot[]> => (await orca<{ bots?: RawBot[] }>('bots', ['bot', 'list'])).bots ?? []

/** Open items, or with `all` also closed ones (newest change first, one page of 100). */
export async function fetchItems(bot: string, all: boolean): Promise<RawItem[]> {
  const args = ['bot', 'item', 'list', '--bot', bot, '--limit', '100']
  if (all) args.push('--all')
  return (await orca<{ items?: RawItem[] }>(`items of ${bot}`, args)).items ?? []
}

/** A bot's chats; with `all` also the closed ones and earlier Home chats. */
export const fetchChats = async (bot: string, all = false): Promise<RawChat[]> =>
  (await orca<{ chats?: RawChat[] }>(`chats of ${bot}`, ['bot', 'chats', '--bot', bot, ...(all ? ['--all'] : [])])).chats ?? []

/** `item show <n> [--after <eventId>]`: its events, oldest first. */
export const fetchItemEvents = async (number: number, after?: string): Promise<RawItemEvent[]> =>
  (await orca<{ events?: RawItemEvent[] }>(`item ${number}`, ['bot', 'item', 'show', String(number), ...(after ? ['--after', after] : [])]))
    .events ?? []

export const INBOX_LIMIT = 200

/** Every mailbox on this Orca (no --terminal), newest first, whole records (thread ids and times). */
export const fetchInbox = async (): Promise<RawMessage[]> =>
  (await orca<{ messages?: RawMessage[] }>('inbox', ['orchestration', 'inbox', '--limit', String(INBOX_LIMIT), '--full'])).messages ?? []

export const fetchWorkers = async (): Promise<RawWorker[]> =>
  (await orca<{ workers?: RawWorker[]; dispatches?: RawWorker[] }>('workers', ['orchestration', 'worker-list', '--limit', '100'])).workers ?? []

/** Gates need a Run: the worker has no terminal of its own to scope them by. */
export const fetchGates = async (run: string): Promise<RawGate[]> =>
  (await orca<{ gates?: RawGate[] }>(`gates of ${run}`, ['orchestration', 'gate-list', '--run', run])).gates ?? []

export async function openChat(bot: string, chatId: string): Promise<void> {
  await orca('open chat', ['bot', 'chats', 'open', chatId, '--bot', bot, '--focus'])
}

const PR_FIELDS = 'number,url,title,state,isDraft,reviewDecision,statusCheckRollup,mergedAt'

/** `gh pr view <n> -R owner/repo` for a ref `owner/repo#n`. */
export async function fetchPr(ref: string): Promise<RawGhPr> {
  const m = /^([\w.-]+\/[\w.-]+)#(\d+)$/.exec(ref)
  if (!m) throw new CliError('gh', `Not a PR ref: ${ref}`)
  let out: string
  try {
    out = await runFirst(GH_CANDIDATES, ['pr', 'view', m[2], '-R', m[1], '--json', PR_FIELDS])
  } catch (error) {
    const e = error as ExecError
    if (e.code === 'ENOENT') throw new CliError('gh', 'The GitHub CLI (gh) is not installed: PR states come from Orca only.')
    const stderr = e.stderr || e.message || ''
    if (/auth login|not logged|authenticat|HTTP 401|bad credentials/i.test(stderr)) {
      throw new CliError('gh', 'The GitHub CLI is signed out (run `gh auth login`): PR states come from Orca only.')
    }
    throw new CliError('gh', `gh pr view ${ref} failed: ${firstLine(stderr)}`)
  }
  return JSON.parse(out) as RawGhPr
}
