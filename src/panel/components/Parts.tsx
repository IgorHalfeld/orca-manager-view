// The filter bar and the bot-to-bot activity feed.
import { Badge, Collapsible, read, RelativeTime, Row, Select, Stack, Switch, Text } from 'orca'
import type { FeedEntry, Snapshot } from '../../protocol'
import { changeFilters } from '../actions'
import { filters } from '../state'
import { TYPE_TONE } from '../view'

const FEED_SHOWN = 30

export function FilterBar({ data }: { data: Snapshot | null }) {
  const f = read(filters)
  const bots = data?.bots ?? []
  // A filter for a bot the list no longer has still shows, so it can be cleared.
  const names = f.bot && !bots.some((b) => b.name === f.bot) ? [...bots.map((b) => b.name), f.bot] : bots.map((b) => b.name)
  const open = new Map(bots.map((b) => [b.name, b.open]))
  return (
    <Row gap="sm" wrap align="end">
      <Select
        label="Bot"
        value={f.bot || 'all'}
        options={[
          { value: 'all', label: 'All bots' },
          ...names.map((n) => ({ value: n, label: open.has(n) ? `${n} (${open.get(n)} open)` : n }))
        ]}
        onChange={(v) => changeFilters({ bot: v === 'all' ? '' : v })}
      />
      <Select
        label="Show"
        value={f.scope}
        options={[
          { value: 'open', label: 'Open items' },
          { value: 'recent', label: 'Open + closed in 3 days' }
        ]}
        onChange={(v) => changeFilters({ scope: v === 'recent' ? 'recent' : 'open' })}
      />
      <Switch label="Only blocked" checked={f.onlyBlocked} onChange={(on) => changeFilters({ onlyBlocked: on })} />
    </Row>
  )
}

function FeedRow({ entry }: { entry: FeedEntry }) {
  const unanswered = entry.answered === false
  return (
    <Stack gap="none">
      <Row gap="xs" align="center" wrap>
        <Badge tone={unanswered ? 'warning' : TYPE_TONE[entry.type] ?? 'neutral'}>{unanswered ? `${entry.type} · open` : entry.type}</Badge>
        <Text size="xs" muted truncate>
          {`${entry.from} → ${entry.to} · `}
          <RelativeTime at={entry.at} />
        </Text>
      </Row>
      <Text size="sm" truncate>
        {entry.subject}
      </Text>
    </Stack>
  )
}

export function Feed({ entries }: { entries: FeedEntry[] }) {
  return (
    <Collapsible title="Bot activity" description={`${entries.length} newest messages between bots and workers`} defaultOpen>
      {entries.length ? (
        <Stack gap="sm">
          {entries.slice(0, FEED_SHOWN).map((e) => (
            <FeedRow key={e.id} entry={e} />
          ))}
        </Stack>
      ) : (
        <Text muted size="sm">
          No messages.
        </Text>
      )}
    </Collapsible>
  )
}
