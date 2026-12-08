# Manager View for Orca

A live diagram of everything your Orca bots are doing. A product-owner bot hands tasks to its chats; those chats ask other bots to check business rules, code and schema, then open PRs. With many tasks at once there are too many chats to follow. This panel shows them all in one place.

![The Manager View diagram with made-up data: ten lanes under a stats line (15 chats shown, 1 needs you, 1 waiting on a bot, 3 running). APP-318 needs the owner with a red ring. APP-311 fans out from the task chat to the Review bot, a worker and the Code, Schema and Rules bots, the one that moved last nearest, with PR #482 passing checks and a review asking for changes. APP-322 has a running worker ringed blue, Review Desk's Home holds two items in one lane, APP-326 waits on CI for PR #489, APP-329 has a dashed question to the Schema Check chat it opened, unanswered for 34 minutes, a Docs Writer chat with no item is idle, APP-333 and APP-301 are short lanes, and a Code Check QA chat no lane claimed has a lane of its own.](docs/screenshot.png)

<sub>Screenshot of the `demo` scenario in `src/test/demo.ts`: the bots, chats, tickets, PRs and messages are made up.</sub>

> [!WARNING]
> **This plugin is vibe coded.** It was built almost entirely by AI agents, reviewed lightly and
> tested mostly with unit tests and stand-in data. It runs its own Node.js code with your user
> account's access, calls the `orca` CLI and `gh` every few seconds while the panel is open, and
> reads every bot's items, chats and orchestration mail. Read the code before you approve it, and
> expect rough edges.

- **Diagram** (default): the flow of work between chats. The view follows chats, not only items: every chat of every bot that moved within the window (24h, 7d or 30d; 7d by default, kept in storage) is drawn, as a lane of its own or as a node in the lane that reached it (see "How chats become lanes"). Lanes that need you come first, then newest activity. Twenty lanes are drawn; the rest wait behind "Show N more". The header shows the Linear key (or the item's #number, or Home), the title (the item's when there is one, else the chat's), a count when one chat holds several items, and how long ago it last moved. Read left to right, a lane shows:
  - the bot's Home chat where its item started (a small dot);
  - the lane's own chat;
  - the chats and workers it reached, in first-contact order (validators for biz rules, code and schema; reviewers; its workers), then the QA chats it opened that have no mail in the inbox;
  - its PR, as a pill with the number and checks (✓ ✗ …), review, and merged: only on lanes with items.

  Each chat is a circle in its bot's colour; a worker is a smaller dashed circle. Finished or unreached steps collapse to small dots, so a lane stays one row.
- **Folded chats.** When a narrow panel has no room for every chat (and one row is on), the extra chats fold into one marker: a dot per folded chat in its bot's colour (a worker is a hollow dot), labelled "+2 bots" (or "+3 chats" when one bot has two chats, "+2 workers") over the bots' names. If the task waits on a folded chat, that dot has the ring. Hover it for every folded bot and chat; click it (or press Enter on it) to show them all: that lane wraps onto more rows until you change the wrap toggle. One extra chat is never folded: it takes the marker's place.
- **Wrap** (the toggle next to "only blocked" and "closed"): no chat is ever folded. A lane that runs out of width continues on a second row, a third, and so on, at any panel width. Read each row left to right, then the next row. The dotted line turns at the end of a row: down the right edge, back across under the row, down the left edge into the start of the next. A message between the last node of a row and the first of the next follows that turn; an arc between two rows rises from its node, follows the same turn and comes down into the other node, and an unanswered wait label sits in the gap under the row it leaves. A lane that fits one row is drawn exactly as in one-row mode. The choice is kept in the plugin's storage; one row is the default.
- **Edges** are the task's real messages (orchestration mail matched to it; a Run's coordinator counts as the task's own chat):
  - neighbours are joined by a straight line, and a pair further apart by an arc above the row;
  - the arrow points the way the newest message went;
  - a line whose last message came in the past 3 minutes has a moving dot;
  - a dashed amber line has a question or handoff still unanswered, labelled with its wait time.

  A lane with no messages is still a short lane.
- **The ring** marks the node where the lane waits now (a lane with nothing pending, idle, has none):
  - red: it needs you (on its own chat);
  - amber: waiting on a bot (that bot's chat), on CI (the PR), or on a review;
  - blue: a worker is running it;
  - gray: waiting on its own wait note;
  - none, and a hollow dot in the header: idle, a chat with no item and nothing pending;
  - green: done (only with "closed" on).

  A chat with no item is amber while a question it sent is unanswered, blue while it moved in the last 3 minutes, a worker of its run is running, or it was asked something in the last hour that it has not answered, else idle.
- **Clicks.** Click a chat node to open that chat (`orca bot chats open <chat> --bot <bot> --focus`), the PR pill to open the PR, or a lane's header to open the task's chat. Hover a header for a small card with the steps, its items and what blocks it. Bots with no chat in the window sit in one line under the legend.
- **Cards and collapse.** Each task is a card, styled like the PR Reviews panel: a ghost caret button, the key and title (click to open the task's chat), and a muted line with the bot, state, where it waits, message count and last move. The caret folds the card to that header plus a one-line summary of its flow ("Product Owner → worker → MR Code QA → #2160 ✗"). "Collapse all" / "Expand all" folds every card the filters show. Folded cards are kept in the plugin's storage, so they stay folded across reloads (ids of tasks that are gone are dropped).
- Everything is laid out in real pixels for the panel's width, with nothing stretched. Text sizes match Orca's own panel components (the PR Reviews panel) and are defined once in `src/graph/tokens.ts`:

  | Token | Size and weight | Orca component |
  | --- | --- | --- |
  | panel title | 16px semibold | Heading level 1 |
  | card key | 14px semibold | Heading level 2 |
  | titles, meta, controls | 14px regular | Text (default size sm) |
  | node names | 12px medium | Text size xs, weight medium |
  | small print | 12px regular | Text size xs |
  | pills | 12px medium, 20px high | Badge |
  | buttons | 32px high | Button and IconButton at size sm |

  These were read from Orca's renderer (the Tailwind `--text-*` theme in `client-*.css`, and the classes in `PluginDeclarativeView-*.js`), not guessed.
- **Details** tab: one compact row per lane, with its step tracker and Chat, PR and Linear buttons.
- At the top, the stats line: chats shown (distinct chats in the lanes the filters keep, "Show more" ones included), lanes that need you, lanes waiting on a bot (the ring is on another chat or a worker), and lanes running. Then the bot filter, the window, "only blocked", "closed" and "wrap".

What a task asks you is never shown. "Needs you" is only a marker, and the chat holds the question.

## Where the data comes from

The plugin host API has nothing for bots, items or orchestration mail. The worker runs the CLIs itself. It finds the orca CLI in `ORCA_CLI_COMMAND`, then `orca` on PATH, then the app bundle:

| Data | Command | How often |
| --- | --- | --- |
| Bots | `orca bot list --json` | 60 s |
| Tasks (one per bot item) | `orca bot item list --bot <b> --limit 100 [--all] --json` | every poll |
| Recent comments | `orca bot item show <n> [--after <event>] --json`, only when the item's `lastEventId` moved | on change |
| Chats | `orca bot chats --bot <b> [--all] --json` (`--all` with "closed" on: closed chats and earlier Home chats) | 15 s |
| Bot-to-bot mail | `orca orchestration inbox --limit 200 --full --json` (every mailbox) | every poll |
| Worker terminals | `orchestration worker-list --limit 100 --json` | 30 s |
| Gates | `orchestration gate-list --run <run> --json`, for runs tied to open items | 30 s |
| PR state | the PR info Orca keeps on item links, replaced by `gh pr view` when newer | 60 s per open PR |

**Chats are read cheaply.** Of each chat the worker keeps its id, title, Home flag, closed flag, lastActivityAt and the sender's handle from the header of `lastAsked` ("From: … (orca_session_id:…)"); the text of `lastAsked` and `lastSaid` is dropped and never reaches the panel or storage. A chat whose lastActivityAt did not move is not read again. The inbox is read once per poll and shared by every lane. Lanes are diffed like items: only lanes that changed are posted.

**Real time.** The panel never polls. While it is open it keeps one `mv.watch` request pending. The worker answers it every 100 s and the panel asks again at once. Closing the panel aborts the request. The worker polls every 5 s only while a watch is pending, plus 10 s of grace. It diffs each snapshot against the last one and posts only the rows that changed (`mv.changed`). `agent.status.changed` events start a poll within a second. The last snapshot is kept in storage, so the panel draws at once when it opens.

## How chats become lanes

The rules live in `src/domain/lanes.ts` and are tested in `src/domain/domain.test.ts` and `src/graph/graph.test.ts`.

- **A task chat is a lane**: a non-Home chat that no other bot opened (usually the product-owner bot's chat for one piece of work, or a bot's scheduled-run chat).
- **A Home chat is a lane** holding the items that live there: several items in one Home chat are one lane with a count. A Home lane with no item and no mail of its own is left out when another lane draws its chat (a validator's Home is usually a node in the lanes that asked it). Items with no chat go to their bot's Home lane.
- **A QA chat joins the lane that opened it.** A chat is a QA chat when its title starts with another bot's name ("MR Product Owner: Biz QA: …", what `--chat new` gives it) or its first asker is another bot's chat or worker. Its lane is the first of: the sender of the first question or handoff it got in the inbox; the sender of the message whose subject is its title; the sender in its lastAsked header; the lane whose Linear keys and PR numbers (from its title, its items and its mail subjects) its title names most. A sender that is a worker or a Run is followed to its item's chat, or to the chat that runs that Run (the non-Home chat in most of its mail). A QA chat none of these reach is a short lane under its own bot ("asked by …").
- **Items join their chat's lane** (state ring, needs-you marker, PRs, Linear key). The lane's status and steps are its most urgent item's; its PRs and blocks are all of its items'.
- **Mail joins every lane one of its ends belongs to** (a chat, a worker, a Run); otherwise the lanes of the message it replies to, then the lane its subject's Linear key or PR number names, then the Home lane of a Home chat at one end. Orca's own item updates are left out.
- **Order.** Lanes that need you come first; then, and inside that group, the lane that moved last comes first. A lane's last activity is the newest of its chats' lastActivityAt, its items' lastActivityAt (or updatedAt, whichever is later) and its mail. The same order holds in every window and in wrap mode, and "Show N more" keeps the 20 most recently active lanes. Inside a lane, after its Home and its own chat, the chats and workers it reached are ordered the same way, so the stalest fold first.
- **Window.** A lane shows while any of its chats moved within the window, or while it holds an open item. Chats older than 30 days are dropped.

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

**Where the ring goes:** on its own chat when it needs you. Otherwise, in order: the target of its oldest unanswered question or handoff (a handoff to a worker counts only while that worker runs), the PR when checks fail or are pending, review when one is required or changes were requested, a running worker, and finally its own chat.

## Derived vs guessed

- **Read straight from the CLI:** bots, items and their status, chats, PR state, checks and review (Orca's link cache and `gh`), item comments, mail, threads and the worker-terminal map.
- **Derived, with the rules above:** steps, blocked reasons, which task a message belongs to, validator kinds, the Linear key and link, where the ring goes, the order of a lane's nodes.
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

# Redraw docs/screenshot.png from the made-up demo (dark, 960px). `orca plugin shot` does not draw
# html panels, so this loads the panel in headless Chromium with a stub of Orca's frame shell, and
# fails if a label is clipped or overlaps another, a node sits on a label, a node or edge leaves its
# diagram, or a folded-chats marker has no dots or count.
scripts/screenshot/setup.sh          # once: esbuild, playwright and Chromium in ~/.cache/manager-view-shot
node scripts/screenshot/shoot.cjs
# Other widths, wrap mode, the fixtures or a live snapshot:
node scripts/screenshot/shoot.cjs --width 420 --height 900 --wrap --scenario fixtures --out /tmp/mv.png
orca plugin dev request . mv.snapshot --json > /tmp/live.json
node scripts/screenshot/shoot.cjs --scenario /tmp/live.json --width 420 --all --out /tmp/mv-live.png   # --all: press "Show N more" until every lane is drawn
```

The screenshot tooling's packages stay outside this folder (`MV_SHOT_DEPS` moves them): `orca plugin install <folder>` refuses a folder with symlinks, and `node_modules/.bin` is full of them.

The worker is in `src/worker.ts` and `src/worker/`. Pure rules are in `src/domain/`. The panel is an html frame (`src/graph/main.ts`) drawing inline SVG from the layout in `src/graph/model.ts` and `render.ts`. Fixtures of the CLI output, with made-up content, are in `src/test/fixtures.ts`; the screenshot's made-up world is `src/test/demo.ts`.
