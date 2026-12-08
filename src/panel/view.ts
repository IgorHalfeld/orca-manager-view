// Pure helpers for what the panel draws: filtering, tones, feed rows. Tested in src/panel/view.test.ts.
import type { FeedEntry, Filters, Snapshot, StepState, TaskRow } from '../protocol'
import type { Tone } from 'orca'

/** Tasks the filters keep: scope (open, or open and recently closed), bot (owner or validator), only blocked. */
export function visibleTasks(snapshot: Snapshot | null, f: Filters): TaskRow[] {
  if (!snapshot) return []
  return snapshot.tasks.filter(
    (t) =>
      (f.scope === 'recent' || t.open) &&
      (!f.bot || t.bot === f.bot || t.validations.some((v) => v.bot === f.bot)) &&
      (!f.onlyBlocked || t.blocked.length > 0)
  )
}

/** Feed rows the bot filter keeps: those it sent or got (its label starts with the bot's name). */
export function visibleFeed(snapshot: Snapshot | null, f: Filters): FeedEntry[] {
  if (!snapshot) return []
  const isBot = (label: string) => label === f.bot || label.startsWith(`${f.bot} `)
  return f.bot ? snapshot.feed.filter((e) => isBot(e.from) || isBot(e.to)) : snapshot.feed
}

export const STEP_TONE: Record<StepState, Tone> = {
  done: 'success',
  active: 'accent',
  blocked: 'danger',
  todo: 'neutral',
  skipped: 'neutral'
}

export const STEP_MARK: Record<StepState, string> = {
  done: '✓',
  active: '●',
  blocked: '!',
  todo: '○',
  skipped: '–'
}

export const STATUS_LABEL: Record<string, string> = {
  needs_you: 'Needs you',
  in_progress: 'In progress',
  waiting: 'Waiting',
  planned: 'Planned',
  done: 'Done',
  canceled: 'Canceled'
}

export const STATUS_TONE: Record<string, Tone> = {
  needs_you: 'warning',
  in_progress: 'accent',
  waiting: 'warning',
  planned: 'neutral',
  done: 'success',
  canceled: 'neutral'
}

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

export const TYPE_TONE: Record<string, Tone> = {
  question: 'accent',
  handoff: 'accent',
  escalation: 'danger',
  worker_done: 'success',
  status: 'neutral'
}
