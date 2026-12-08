// "Manager View" (manifest panel entry): every bot's tasks with their flow step, why they are
// blocked, and the bot-to-bot feed. State in src/panel/state.ts, behaviour in src/panel/actions.ts.
import { Button, Callout, EmptyState, Heading, plugin, read, RelativeTime, Row, set, Spinner, Stack, Text, type PanelContext } from 'orca'
import { load, onDelta, refresh, showMore, watch } from './panel/actions'
import { Feed, FilterBar } from './panel/components/Parts'
import { TaskCard } from './panel/components/TaskCard'
import { failure, filters, loading, notes, PAGE, shown, snapshot, touched } from './panel/state'
import { plural, visibleFeed, visibleTasks } from './panel/view'

export function setup(ctx: PanelContext): void {
  touched.clear()
  set(shown, PAGE)
  set(notes, {})
  ctx.subscriptions.push(plugin.on('mv.changed', onDelta))
  void load(ctx.signal).then(() => watch(ctx.signal))
}

export default function Panel() {
  const data = read(snapshot)
  const f = read(filters)
  const busy = read(loading)
  const failed = read(failure)
  const tasks = visibleTasks(data, f)
  const limit = read(shown)
  const open = data ? data.tasks.filter((t) => t.open) : []
  const blocked = open.filter((t) => t.blocked.length)
  const errors = data?.errors ?? []
  return (
    <Stack gap="md">
      <Row justify="between" align="start" wrap gap="sm">
        <Stack gap="xs">
          <Heading level={1}>Manager View</Heading>
          {data ? (
            <Text muted size="xs">
              {plural(open.length, 'open task')} · {blocked.length} blocked · updated <RelativeTime at={data.fetchedAt} />
            </Text>
          ) : null}
        </Stack>
        <Button variant="outline" size="sm" icon="refresh" disabled={busy} onPress={refresh}>
          {busy ? 'Refreshing…' : 'Refresh'}
        </Button>
      </Row>
      <FilterBar data={data} />
      {failed ? (
        <Callout tone="danger" title="The worker did not answer" icon="error">
          <Text size="sm">{failed}</Text>
        </Callout>
      ) : null}
      {errors.length ? (
        <Callout tone={data?.tasks.length ? 'warning' : 'danger'} title={data?.tasks.length ? 'Some data is stale' : 'Could not read your bots'} icon="warning">
          <Stack gap="xs">
            {errors.slice(0, 5).map((e, i) => (
              <Text key={`${e.source}-${i}`} size="sm">
                {e.message}
              </Text>
            ))}
            {errors.length > 5 ? <Text size="xs" muted>{`and ${errors.length - 5} more`}</Text> : null}
          </Stack>
        </Callout>
      ) : null}
      {!data && busy ? <Spinner label="Reading bots, items and messages…" /> : null}
      {data && !tasks.length ? (
        <EmptyState
          title={f.onlyBlocked ? 'Nothing blocked' : 'No tasks'}
          description={f.bot ? `${f.bot} has no ${f.scope === 'open' ? 'open ' : ''}items that match.` : 'No bot has an item that matches these filters.'}
          icon="check"
        />
      ) : null}
      {tasks.slice(0, limit).map((t) => (
        <TaskCard key={t.id} task={t} />
      ))}
      {tasks.length > limit ? (
        <Button variant="ghost" size="sm" onPress={showMore}>
          {`Show ${Math.min(PAGE, tasks.length - limit)} more of ${tasks.length - limit}`}
        </Button>
      ) : null}
      {data ? <Feed entries={visibleFeed(data, f)} /> : null}
    </Stack>
  )
}
