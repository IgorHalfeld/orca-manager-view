// One task: key and title, bot and chat, the step tracker, validators, why it is blocked, actions.
import { Badge, Box, Button, Callout, read, RelativeTime, Row, Stack, Text } from 'orca'
import { KIND_LABELS } from '../../domain/flow'
import type { Step, TaskRow } from '../../protocol'
import { openChat, openUrl } from '../actions'
import { notes } from '../state'
import { STATUS_LABEL, STATUS_TONE, STEP_MARK, STEP_TONE } from '../view'

function StepBadge({ step }: { step: Step }) {
  return <Badge tone={STEP_TONE[step.state]}>{`${STEP_MARK[step.state]} ${step.label}`}</Badge>
}

/** The details worth a line: steps under way or stuck, and where it stands otherwise. */
function stepLine(steps: Step[]): string {
  return steps
    .filter((s) => s.detail && s.state !== 'todo')
    .map((s) => `${s.label}: ${s.detail}`)
    .join(' · ')
}

export function TaskCard({ task }: { task: TaskRow }) {
  const note = read(notes)[task.id]
  const pending = task.validations.filter((v) => v.answeredAt === null)
  const answered = task.validations.length - pending.length
  const lastComment = task.comments[task.comments.length - 1]
  return (
    <Box border={task.blocked.length ? 'danger' : true} radius="md" padding="sm" gap="xs" direction="column">
      <Row gap="xs" align="center" wrap>
        <Badge tone={task.linearKey ? 'accent' : 'neutral'}>{task.linearKey ?? `#${task.number}`}</Badge>
        <Text weight="semibold" truncate>
          {task.title}
        </Text>
      </Row>
      <Row gap="xs" align="center" wrap>
        <Badge tone={STATUS_TONE[task.status] ?? 'neutral'}>{STATUS_LABEL[task.status] ?? task.status}</Badge>
        {task.chatState ? <Badge tone={task.chatState === 'working' ? 'accent' : 'warning'}>{task.chatState}</Badge> : null}
        <Text muted size="xs" truncate>
          {task.bot} · {task.chat ? (task.chat.home ? 'Home chat' : task.chat.title) : 'no chat'} · item #{task.number} · <RelativeTime at={task.updatedAt} />
        </Text>
      </Row>
      <Row gap="xs" wrap>
        {task.steps.map((s) => (
          <StepBadge key={s.key} step={s} />
        ))}
      </Row>
      {stepLine(task.steps) ? (
        <Text size="xs" muted>
          {stepLine(task.steps)}
        </Text>
      ) : null}
      {pending.map((v) => (
        <Text key={v.messageId} size="xs" tone="accent" truncate>
          {`${KIND_LABELS[v.kind]}: ${v.bot} checking since `}
          <RelativeTime at={v.askedAt} />
          {` · ${v.subject}`}
        </Text>
      ))}
      {answered ? <Text size="xs" muted>{`${answered} validation${answered === 1 ? '' : 's'} answered`}</Text> : null}
      {task.blocked.length ? (
        <Callout tone="danger" title="Blocked" icon="warning">
          <Stack gap="xs">
            {task.blocked.map((b, i) => (
              <Text key={`${b.kind}-${i}`} size="sm">
                {b.text}
              </Text>
            ))}
          </Stack>
        </Callout>
      ) : null}
      {lastComment ? (
        <Text size="xs" muted truncate>
          <RelativeTime at={lastComment.at} />
          {` · ${lastComment.text}`}
        </Text>
      ) : null}
      <Row gap="xs" wrap>
        {task.prs.map((pr) => (
          <Button key={pr.ref} size="sm" variant="outline" icon="open-external" tooltip={pr.title} onPress={() => openUrl(task, pr.url)}>
            {`PR #${pr.number} · ${pr.state}`}
          </Button>
        ))}
        {task.linearUrl ? (
          <Button size="sm" variant="outline" icon="open-external" onPress={() => openUrl(task, task.linearUrl!)}>
            {`Linear ${task.linearKey}`}
          </Button>
        ) : null}
        {task.chat ? (
          <Button size="sm" variant="ghost" icon="agent" tooltip={`orca bot chats open --bot ${task.bot} --focus`} onPress={() => openChat(task)}>
            Open chat
          </Button>
        ) : null}
      </Row>
      {note ? (
        <Text size="xs" tone={note.tone}>
          {note.text}
        </Text>
      ) : null}
    </Box>
  )
}
