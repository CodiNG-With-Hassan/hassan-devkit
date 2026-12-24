---
name: ticket-graph
description: "Ticket dependency chart plus the unlinked dependencies behind it: moves the started tickets whose PR is merged to the status a merged PR moves a ticket to (`hassan-devkit tracker:catch-up`), runs `hassan-devkit tickets:graph`, reads the descriptions of the tickets in scope for dependencies the tracker holds no link for, shows them as dashed edges with the sentence each one came from, and records as tracker links the ones the user confirms. Use when the user asks for the ticket graph, what blocks what, what to start next, or which dependencies are missing from the tracker."
---

# ticket-graph (body shipped by @coding-with-hassan/devkit)

`hassan-devkit tickets:graph` charts the dependencies the tracker holds as links. An
**unlinked dependency** is one a ticket description states and no link records: the chart
misses it, and can show a ticket as ready that is not. This skill finds them, shows them and
records the ones the user confirms. The tracker is written in two steps: step 1 moves the
started tickets whose PR is merged, and step 5 records the dependencies the user named there,
and only those.

## 1. Catch the tracker up

From the checkout root, run `hassan-devkit tracker:catch-up`, before anything reads the
tracker. A ticket whose PR is merged can still sit in a started status (`In Progress`,
`In Review`) because nobody reported the merge. The chart would draw it as started work that
holds back what it blocks. The command moves each such ticket to the status a merged PR moves
a ticket to, the way `hassan-devkit tracker:transition <KEY> merged` does. It moves without
asking, as `hassan-devkit worktree:prune` does for the worktrees it removes, and it looks at
every started ticket of the project: `--epic` does not narrow this step.

The chart of step 2 is built from the statuses as they are after this step. A chart or ticket
data read before it is stale: read again.

The command prints one line per started ticket, on stdout or as a `note:` on stderr:

- `catch-up: <KEY>: '<status>' → <merged status> (PR #<n> merged)`: moved.
- `catch-up: <KEY>: … — left in '<status>'`: left, and why. `PR #<n> open`, `no PR` and
  `PR closed without merge` are tickets still being worked on. `its status changed after
  PR #<n> merged` is a ticket someone moved after the merge, usually one that acceptance sent
  back: it is left where they put it.
- `note: catch-up: <KEY>: PR #<n> merged, but …`: the PR is merged and the ticket did not
  move (the workflow has no transition to the status, a call failed).
- `note: catch-up: only the newest <n> PRs were read …`: a ticket left with `no PR` may have
  an older, merged one.

A single line and no ticket lines means there was nothing to do (tracker `github`, where
a merged PR closes its issue, `trellisly` or `none`; `tracker.transitions.merged` set to
`null`; no started ticket) or the command could not read the tracker or the PRs (a `note:`).
Either way go on to step 2: the catch-up is best effort and the chart is drawn regardless.

Report before the chart: one line per ticket it moved, then the tickets it left, each with its
reason.

## 2. Chart

From the checkout root, run `hassan-devkit tickets:graph`, with `--epic <KEY>` when the user
named an epic. Stdout is the Mermaid chart; an arrow runs from a blocker to the ticket it
blocks. Show it in a `mermaid` code block, as printed. The chart is always dark and brings
its own colours: a board (`subgraph board`) behind everything, a card per ticket in the
colour of its epic (grey without one), a thick green border and a `✅ READY` tag on a
ready ticket, a dashed yellow border and a `🔨 IN PROGRESS` tag on a started one, thick
arrows along the critical path (the longest chain of tickets that wait for each other).
The legend that names each colour is the long `subgraph board["…"]` line: the title of the
board, drawn as one line across its top.

The chart draws the tickets that are not done. A ticket is **done** when it is a closed
GitHub issue, or a Jira issue whose status category is done or whose status is the one a
merged PR moves a ticket to: `tracker.transitions.merged` of the `hassan-devkit` block in
`package.json`, `Acceptance` when that is not set or `null`. That is what "a done ticket"
means in the steps below.

No chart, no skill: when the command exits with a note (tracker `trellisly` or `none`)
or fails (the tracker could not be read), report what it printed and stop.

Check the chart against step 1 before showing it:

- A ticket step 1 moved is still a card: the tracker's search can lag a write by a few
  seconds. Run the command again and show that chart; a ticket a second run still draws is
  named with the chart.
- A ticket of a `PR #<n> merged, but …` note is a card the chart still draws as started
  although its PR is merged. Name each under the chart, with the status to move it to by
  hand. When step 1 could read nothing, say that the chart may draw merged work as started.

## 3. Find the unlinked dependencies

The tickets in scope are the cards of the chart. Read every one (description, status, links)
the way `docs/agents/issue-tracker.md` reads an issue of this tracker:

- **GitHub**: `gh issue list --state open --limit 1000 --json number,title,body,state,assignees`
  returns the open issues in one call; `gh issue view <n> --json …` with the same fields reads
  a closed one. An issue's links are the `Blocked by #<n>` lines of its body. Issues live on
  the base repository: when the checkout has an `upstream` remote, every `gh` call of this
  skill takes `--repo <owner/repo>` of that remote.
- **Jira**: one search for the chart's keys (`key in (…)`) with the fields `summary`,
  `description`, `status`, `issuetype` and `issuelinks`. An issue's links are its `Blocks`
  entries.

A description states a dependency when its ticket cannot start or finish before another
ticket is done ("depends on", "needs the endpoint from", "after … lands", a `Blocked by` in
the middle of a sentence), or when it says the same of another ticket about itself ("… waits
for this"). A mention ("see also", "related to", "same as"), the epic a ticket is part of and
anything that is not a ticket of this tracker are not dependencies.

Then settle each one, in this order:

- An epic or a sub-task at either end: drop it. The chart draws tickets; an epic is a
  colour there, never a card.
- The other ticket is not a node: read it the same way. It joins the chart in step 4.
- A done ticket at either end: drop it. Finished work holds nothing back.
- The blocked ticket already links the blocker: drop it. It is linked; the chart left the
  arrow out.
- The chart has a path of arrows from the blocker to the blocked ticket: drop it. The links
  that exist imply it.
- The chart has such a path the other way: keep it and mark it as contradicting the tracker.
  Recording it would close a cycle, so the user decides which side is right.

Done when every node has been read and each dependency left has its blocker, its blocked
ticket, the ticket whose description states it, and that sentence word for word. None left:
tell the user the chart of step 2 is complete, and stop.

## 4. Show them

Copy the chart of step 2 and add the lines below. Every other line stays as printed: the
`%%{init: …}%%`, `classDef` and `style` lines are the chart's colours and the
`subgraph board["…"]` line is its legend.

- Above the last `end` line, which closes the board, one dashed edge per unlinked
  dependency, blocker first: `    ABC_7 -.-> ABC_12`. A node id is the ticket key with `_`
  for `-`, as on the chart's own lines.
- In the same place, one node line per ticket that joined in step 3, after the pattern of
  the others: `    ABC_7["<b>ABC-7</b><br/>Title in plain words"]`, with `🔨 IN PROGRESS<br/>`
  in front of the title for a started ticket (GitHub: an open issue with an assignee). Write
  the title in letters, digits, spaces and `.,:-` only: Mermaid reads most other punctuation
  as markup.
- At the very end, one line per ticket that joined, for its colour: `  class ABC_7 noepic`,
  or the `epic_<KEY>` class of its epic when the chart defines that class. A started ticket
  takes a second line, `  class ABC_7 wip`.

Show the redrawn chart in a `mermaid` code block and say how to read it: solid is a link in
the tracker, dashed an unlinked dependency, and a card tagged READY with a dashed arrow into
it is a ticket the tracker shows as ready that may not be. Under it the list, one line each:

```
- ABC-7 → ABC-12, from ABC-12: "Needs the export endpoint of ABC-7 before the page can load."
```

## 5. Record the ones the user confirms

Ask which ones to record: one question listing them all, in the question dialog when the
harness has one, any number selectable, "none" a valid answer. Wait for the answer; it is the
consent for exactly the links it names.

Record each confirmed dependency as the link `tickets:graph` reads:

- **GitHub**: a `Blocked by #<n>` line appended to the body of the blocked issue. The edit
  replaces the whole body, so read it in the same command; the `&&` keeps a failed read from
  writing anything. Several blockers of one issue: one line each, one edit. A body that ends
  in a `## Parent` section takes the line above that heading instead: under it, the number
  would be read as the issue's epic.

  ```sh
  body=$(gh issue view <blocked> --json body --jq .body) &&
    printf '%s\n\nBlocked by #<blocker>\n' "$body" | gh issue edit <blocked> --body-file -
  ```

- **Jira**: a `Blocks` link whose inward issue is the blocker, so that the blocked ticket reads
  "is blocked by <blocker>". The field names suggest the opposite; the body below is the
  right way round, for the Atlassian MCP's issue-link tool when connected and else for
  `POST /rest/api/3/issueLink` with the credentials `docs/agents/issue-tracker.md` names.

  ```json
  { "type": { "name": "Blocks" }, "inwardIssue": { "key": "<blocker>" }, "outwardIssue": { "key": "<blocked>" } }
  ```

Then re-run the command of step 2 and show the new chart. A recorded dependency is now a
solid arrow from its blocker to its blocked ticket, or a path of arrows from the one to the
other. One that runs the other way is a failed write. One that does not show at all: read
the blocked ticket back from the tracker, since the chart's scope leaves some links out
(`--epic` draws the epic's tickets and their direct blockers only). The link is there, or it
is a failed write too. Report a failed write with the ticket to fix by hand.

Report in one short message: the links recorded, the dependencies left unlinked, and the
tickets that were ready in step 2 and no longer are.
