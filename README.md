# Manager View

A live diagram of everything your Orca bots are doing. A product-owner bot hands tasks to its chats; those chats ask other bots to check business rules, code and schema, then open PRs. With many tasks at once there are too many chats to follow. This panel shows them all in one place.

- **Diagram** (default). Bots are circles: the product owner on the left, validators and reviewers on the right. Running workers are small dashed circles next to the bot that started them. Each task is a chip on whoever holds it now, labeled with its Linear key (or a short title). Its colour shows its state: **needs you** (red, with a dot), **blocked**, **running**, **waiting**, and **done** (only with "closed" on). Lines are messages between bots and workers in the last 6 hours. A line with a message in the last 3 minutes has a moving dot. A dashed line has an unanswered question, labeled with how long it has waited.
- **Click a chip** to open its chat (`orca bot chats open <chat> --bot <bot> --focus`), or the bot's Home chat when the item names none. Hover a chip for a small card: key, title, step tracker and what blocks it. **Click a bot** to filter to it.
- **Details** tab: one compact row per task, with its step tracker and Chat, PR and Linear buttons.
- At the top: how many tasks need you, how many are blocked, the bot filter, "only blocked" and "closed".

What a task asks you is never shown. "Needs you" is only a marker, and the chat holds the question.

## Where the data comes from

The plugin host API has nothing for bots, items or orchestration mail. The worker runs the CLIs itself. It finds the orca CLI in `ORCA_CLI_COMMAND`, then `orca` on PATH, then the app bundle:

| Data | Command | How often |
| --- | --- | --- |
| Bots | `orca bot list --json` | 60 s |
| Tasks (one per bot item) | `orca bot item list --bot <b> --limit 100 [--all] --json` | every poll |
| Recent comments | `orca bot item show <n> [--after <event>] --json`, only when the item's `lastEventId` moved | on change |
| Chats | `orca bot chats --bot <b> --json` | 30 s |
| Bot-to-bot mail | `orca orchestration inbox --limit 200 --full --json` (every mailbox) | every poll |
| Worker terminals | `orchestration worker-list --limit 100 --json` | 30 s |
| Gates | `orchestration gate-list --run <run> --json`, for runs tied to open items | 30 s |
| PR state | the PR info Orca keeps on item links, replaced by `gh pr view` when newer | 60 s per open PR |

**Real time.** The panel never polls. While it is open it keeps one `mv.watch` request pending. The worker answers it every 100 s and the panel asks again at once. Closing the panel aborts the request. The worker polls every 5 s only while a watch is pending, plus 10 s of grace. It diffs each snapshot against the last one and posts only the rows that changed (`mv.changed`). `agent.status.changed` events start a poll within a second. The last snapshot is kept in storage, so the panel draws at once when it opens.

## How steps are derived

The rules live in `src/domain/flow.ts` and are tested in `src/domain/domain.test.ts`. A "live" PR is one that is open or draft.

| Step | Done | Active | Blocked | Otherwise |
| --- | --- | --- | --- | --- |
| Ticket | a Linear key was found | | | skipped if a PR exists, else todo |
| Validation | every request to another bot was answered | a request has no answer yet (shows the bot, the kind and the age) | a request has waited past *staleMinutes* (default 20) | skipped ("not seen") if a PR exists, else todo |
| PR opened | an open or merged PR is linked | only a draft | | skipped if only closed PRs |
| Checks | every live PR passes or is neutral (or a PR merged) | some are pending | a live PR fails | todo if no checks were reported |
| Review | every live PR is approved (or merged) | review required | changes requested | skipped if no review decision (none needed) |
| Merged | every PR that is not closed is merged | some are merged | | todo |

**Linear key:** the first key found in, in order: linear.app links, PR titles, the item's title, description and done-means, worker titles, then the subjects of mail matched to it. `UTF-8` and similar look-alikes are skipped. **Linear link:** the exact linear.app URL when one names the key. Otherwise it is built from the workspace slug in the `linearWorkspace` setting, or from any linear.app URL in items or mail.

**Validator kind**, from the first source that says: the bot's name, then the message subject ("Biz QA:", "Code QA:", "Data QA:"), then the bot's specialty. Within each source the order is schema (schema, data QA, database, DynamoDB, storage, index), then code (code, engineer, bug), then review, then biz (business, rules, or "QA" on its own).

**Blocked, most urgent first.** Closed items are never blocked.
1. *needs you*: the item's status is Needs you. It is a marker only; the chat holds the question.
2. *waiting*: the item's status is Waiting, with its wait note.
3. *gate*: a pending decision gate in one of the task's runs.
4. *unanswered*: a question, or a handoff to a bot, with no reply after *staleMinutes*. A handoff to a worker is that worker's job, so it does not count.
5. *escalation*: the newest message about the task is an escalation.
6. *checks failing* on a live PR.
7. *changes requested* on a live PR.

**Matching mail to tasks** (`src/domain/messages.ts`). Handles are `orca_session_id:<chat id>` for a bot chat, `dispatch:ctx_…` for a worker's Dispatch, `structworker_…` for a worker terminal (mapped by worker-list), and `run:run_…` for a coordinator. A message belongs to a task when:
1. its payload's `dispatchId`, or one of its endpoints, is a Dispatch the item links;
2. its run was matched by rule 1;
3. it replies (`thread_id`) to a matched message;
4. an endpoint is the item's own chat (not a Home chat), and either the subject names the item's Linear key or PR number, or that chat holds only this item.

A question is **answered** by the first reply in its thread. A handoff to a worker is answered by the next message that worker sends.

**Where a chip sits:** on the validator whose answer it waits for (the oldest pending request), else on a running worker of its task, else on its own bot. **Columns:** a bot goes on the right when other bots ask it to validate more often than it owns open tasks.

## Derived vs guessed

- **Read straight from the CLI:** bots, items and their status, chats, PR state, checks and review (Orca's link cache and `gh`), item comments, mail, threads and the worker-terminal map.
- **Derived, with the rules above:** steps, blocked reasons, which task a message belongs to, validator kinds, the Linear key and link, chip placement.
- **Guessed:**
  - The shape of a **gate**: no gate existed to look at, so `status`, `question` and `created_at` are read defensively.
  - The shape of an item's **`wait`** field: it was always null, so it is read as a string or as `{note|reason|text}`.
  - A chat's live **agent state**: it assumes `agent.status.changed`'s `sessionId` equals the chat id. This was not confirmed; when it doesn't match, the badge stays off and the event still starts a poll.

## What the CLI does not give

- No Linear data: the Linear CLI is not installed, so only the key and a link are shown, never the ticket's status.
- `gate-list` needs a Run (or a terminal), so gates are read only for runs that mail ties to open items.
- The inbox is the newest 200 messages across all mailboxes. Older validations show as "not seen".
- `worker-list` gives the newest 100 workers. Older worker terminals stay unmapped.
- Recently closed items: one page of 100 per bot, kept if they closed in the last 3 days.

## Develop

```sh
npx -p typescript tsc -p .        # type-check
orca plugin test . --json         # domain, worker and diagram tests on fixtures of the CLI JSON
orca plugin check . --json
orca plugin validate . --json
orca plugin dev watch . --check   # loads the folder, reloads on save
```

The worker is in `src/worker.ts` and `src/worker/`. Pure rules are in `src/domain/`. The panel is an html frame (`src/graph/main.ts`) drawing inline SVG from the layout in `src/graph/model.ts` and `render.ts`. Fixtures of the CLI output, with made-up content, are in `src/test/fixtures.ts`.
