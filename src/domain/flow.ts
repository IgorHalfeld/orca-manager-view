// The step tracker and blocked reasons for one task. Pure: every rule the panel shows is here,
// and README "How steps are derived" says the same in words. Tested in src/domain/flow.test.ts.
import type { BlockReason, PrInfo, Step, StepState, Validation, ValidationKind } from '../protocol'

export const STEP_LABELS = {
  ticket: 'Ticket',
  validation: 'Validation',
  pr: 'PR opened',
  checks: 'Checks',
  review: 'Review',
  merged: 'Merged'
} as const

export const KIND_LABELS: Record<ValidationKind, string> = {
  biz: 'biz rules',
  code: 'code',
  schema: 'schema',
  review: 'PR review',
  other: 'check'
}

/**
 * What a validator checks, from the first source that says: the bot's name, then the message
 * subject ("Biz QA: …", "Code QA: …", "Data QA: …"), then the bot's specialty. Within one source
 * schema wins over code, code over review, review over biz ("QA" alone means business rules).
 */
const KIND_RULES: [ValidationKind, RegExp][] = [
  ['schema', /\b(schema|data ?qa|database|dynamo\w*|storage|migration|index(es)?)\b/i],
  ['code', /\b(code|engineer\w*|bugs?)\b/i],
  ['review', /\b(pr review|review\w*)\b/i],
  ['biz', /\b(biz|business|rules?|qa)\b/i]
]

export function classifyValidator(botName: string, subject: string, specialty: string): ValidationKind {
  for (const text of [botName, subject, specialty]) {
    for (const [kind, re] of KIND_RULES) if (re.test(text)) return kind
  }
  return 'other'
}

export interface FlowInput {
  open: boolean
  status: string
  linearKey: string | null
  validations: Validation[]
  prs: PrInfo[]
  /** Unanswered question/handoff older than this many ms blocks the task. */
  staleMs: number
  now: number
}

const step = (key: Step['key'], state: StepState, detail: string, since: number | null = null): Step => ({
  key,
  label: STEP_LABELS[key],
  state,
  detail,
  since
})

const prLabel = (pr: PrInfo) => `#${pr.number}`
export const age = (ms: number): string => {
  const m = Math.max(0, Math.round(ms / 60_000))
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  return h < 48 ? `${h}h${m % 60 ? ` ${m % 60}m` : ''}` : `${Math.floor(h / 24)}d`
}

/** PRs still in play: open or draft. */
const livePrs = (prs: PrInfo[]) => prs.filter((p) => p.state === 'open' || p.state === 'draft')

/**
 * Ticket: done when a Linear key was found; without one, skipped once a PR exists (the flow went
 * on without a ticket we can see), else todo.
 */
export function ticketStep(input: FlowInput): Step {
  if (input.linearKey) return step('ticket', 'done', input.linearKey)
  if (input.prs.length) return step('ticket', 'skipped', 'No Linear key found')
  return step('ticket', 'todo', 'No ticket yet')
}

/**
 * Validation: the requests the task's chat or workers sent to other bots.
 *  - any unanswered: active, naming the oldest one's bot, kind and age; blocked once it is older than staleMs;
 *  - all answered: done, listing the kinds;
 *  - none: skipped when a PR already exists ("not seen": it may have happened outside the inbox window), else todo.
 */
export function validationStep(input: FlowInput): Step {
  const pending = input.validations.filter((v) => v.answeredAt === null).sort((a, b) => a.askedAt - b.askedAt)
  if (pending.length) {
    const oldest = pending[0]
    const waited = input.now - oldest.askedAt
    const more = pending.length > 1 ? ` (+${pending.length - 1})` : ''
    const state: StepState = waited > input.staleMs ? 'blocked' : 'active'
    return step('validation', state, `${oldest.bot} checking ${KIND_LABELS[oldest.kind]} · ${age(waited)}${more}`, oldest.askedAt)
  }
  if (input.validations.length) {
    const kinds = [...new Set(input.validations.map((v) => KIND_LABELS[v.kind]))]
    const last = Math.max(...input.validations.map((v) => v.answeredAt ?? 0))
    return step('validation', 'done', kinds.join(' · '), last || null)
  }
  if (input.prs.length) return step('validation', 'skipped', 'Not seen')
  return step('validation', 'todo', '')
}

/** PR opened: done when an open or merged PR is linked; a draft alone is active; only closed PRs: skipped. */
export function prStep(input: FlowInput): Step {
  const { prs } = input
  if (!prs.length) return step('pr', 'todo', '')
  const real = prs.filter((p) => p.state === 'open' || p.state === 'merged')
  if (real.length) return step('pr', 'done', real.map(prLabel).join(' '))
  const drafts = prs.filter((p) => p.state === 'draft')
  if (drafts.length) return step('pr', 'active', `Draft ${drafts.map(prLabel).join(' ')}`)
  return step('pr', 'skipped', `${prs.map(prLabel).join(' ')} closed`)
}

/**
 * Checks, over live PRs: any failure blocks; any pending is active; success or neutral on all is
 * done; none reported is todo. With no live PR: done if one merged, else todo.
 */
export function checksStep(input: FlowInput): Step {
  const live = livePrs(input.prs)
  if (!live.length) return input.prs.some((p) => p.state === 'merged') ? step('checks', 'done', 'Merged') : step('checks', 'todo', '')
  const failing = live.filter((p) => p.checks === 'failure')
  if (failing.length) return step('checks', 'blocked', `${failing.map(prLabel).join(' ')} failing`)
  if (live.some((p) => p.checks === 'pending')) return step('checks', 'active', 'Running')
  if (live.every((p) => p.checks === null)) return step('checks', 'todo', 'No checks yet')
  return step('checks', 'done', live.some((p) => p.checks === 'neutral') ? 'Passed (some neutral)' : 'Passed')
}

/**
 * Review, over live PRs: changes requested blocks; review required is active; approved on all is
 * done; no review decision at all means the repo needs none (skipped). No live PR: done if merged.
 */
export function reviewStep(input: FlowInput): Step {
  const live = livePrs(input.prs)
  if (!live.length) return input.prs.some((p) => p.state === 'merged') ? step('review', 'done', 'Merged') : step('review', 'todo', '')
  const changes = live.filter((p) => p.review === 'CHANGES_REQUESTED')
  if (changes.length) return step('review', 'blocked', `Changes requested ${changes.map(prLabel).join(' ')}`)
  const waiting = live.filter((p) => p.review === 'REVIEW_REQUIRED')
  if (waiting.length) return step('review', 'active', `Waiting on ${waiting.map(prLabel).join(' ')}`)
  if (live.every((p) => p.review === null)) return step('review', 'skipped', 'Not required')
  return step('review', 'done', 'Approved')
}

/** Merged: done when every PR that is not closed is merged; some merged is active. */
export function mergedStep(input: FlowInput): Step {
  const prs = input.prs.filter((p) => p.state !== 'closed')
  const merged = prs.filter((p) => p.state === 'merged')
  if (!prs.length || !merged.length) return step('merged', 'todo', '')
  if (merged.length === prs.length) return step('merged', 'done', merged.map(prLabel).join(' '))
  return step('merged', 'active', `${merged.length} of ${prs.length} merged`)
}

export function deriveSteps(input: FlowInput): Step[] {
  return [ticketStep(input), validationStep(input), prStep(input), checksStep(input), reviewStep(input), mergedStep(input)]
}

export interface BlockInput {
  open: boolean
  status: string
  /** The item's open question to the owner (Needs you). */
  question: string | null
  /** The item's wait note (Waiting). */
  waitNote: string | null
  updatedAt: number | null
  /** Unanswered questions matched to the task: who asked whom, about what, when. */
  questions: { from: string; to: string; subject: string; at: number }[]
  /** Escalations that are the newest message of their run. */
  escalations: { from: string; subject: string; at: number }[]
  gates: { question: string; at: number | null }[]
  prs: PrInfo[]
  staleMs: number
  now: number
}

/**
 * Why a task is stuck, most urgent first. Closed items are never blocked.
 *  1. needs_you: the item waits for the owner's answer (its question's gist);
 *  2. waiting: the item's own wait note;
 *  3. gate: a pending decision gate in one of the task's runs;
 *  4. question: a bot-to-bot question or handoff with no answer after staleMs;
 *  5. escalation: a worker escalated and nothing in its run came after;
 *  6. checks: a live PR's checks fail;
 *  7. changes: a live PR has changes requested.
 */
export function blockedReasons(input: BlockInput): BlockReason[] {
  if (!input.open) return []
  const out: BlockReason[] = []
  if (input.status === 'needs_you') out.push({ kind: 'needs_you', text: `Needs you: ${input.question || 'answer in its chat'}`, since: input.updatedAt })
  if (input.status === 'waiting') out.push({ kind: 'waiting', text: `Waiting: ${input.waitNote || 'no note'}`, since: input.updatedAt })
  for (const g of input.gates) out.push({ kind: 'gate', text: `Gate: ${g.question}`, since: g.at })
  for (const q of input.questions) {
    if (input.now - q.at <= input.staleMs) continue
    out.push({ kind: 'question', text: `No answer for ${age(input.now - q.at)}: ${q.from} → ${q.to}: ${q.subject}`, since: q.at })
  }
  for (const e of input.escalations) out.push({ kind: 'escalation', text: `Escalation from ${e.from}: ${e.subject}`, since: e.at })
  for (const pr of livePrs(input.prs)) {
    if (pr.checks === 'failure') out.push({ kind: 'checks', text: `Checks failing on #${pr.number}`, since: pr.checkedAt })
    if (pr.review === 'CHANGES_REQUESTED') out.push({ kind: 'changes', text: `Changes requested on #${pr.number}`, since: pr.checkedAt })
  }
  return out
}

/** The item's wait note: a string, or an object's note/reason/text (the field was always null when this was written). */
export function waitNote(wait: unknown): string | null {
  if (typeof wait === 'string') return wait || null
  if (wait && typeof wait === 'object') {
    const w = wait as Record<string, unknown>
    for (const k of ['note', 'reason', 'text', 'on', 'until']) if (typeof w[k] === 'string' && w[k]) return w[k] as string
  }
  return null
}
