---
'@coding-with-hassan/devkit': minor
---

The `ticket-graph` skill now catches the tracker up before it charts, with the new command `tracker:catch-up`.

A Jira ticket whose PR is merged could stay in `In Progress` or `In Review`: only `worktree:prune` reported a merge, and only for a worktree it removed on that machine. The chart drew such a ticket as started work and kept the tickets it blocks from being ready.

- **`hassan-devkit tracker:catch-up [--dry-run]`.** It reads every ticket of the project whose status category is "in progress" and whose status is not the one a merged PR moves a ticket to (`tracker.transitions.merged`, `Acceptance` by default), and the PRs of the base repository (`upstream`, else `origin`) in one `gh pr list`. A ticket moves when at least one PR whose head branch starts with its key is merged and none is open, the way `tracker:transition <TICKET> merged` moves it.
- **A ticket that was sent back stays.** A ticket that acceptance sent back to `In Progress` has a merged PR and no open one. It moves only when its newest merged PR merged after its last status change, read from the issue's changelog. Any status change after the merge leaves the ticket where it is.
- **One line per started ticket.** `catch-up: DAZ-12: 'In Review' → Acceptance (PR #41 merged)`, or `… — left in '<status>'` with the reason: PR open, no PR, PR closed without merge, status changed after the merge. A ticket whose PR is merged and that could not be moved (no transition to the status, a failed call) is a `note:`. The command always exits 0.
- **The skill runs it first.** Step 1 of `ticket-graph` is the catch-up, so the chart of that same run is built from the statuses after the move: a ticket it moved is no longer drawn, and what it blocked shows as ready. The move is not asked first, as in `worktree:prune`, and `--epic` does not narrow it. The skill reports the tickets it moved and the ones it left, and names the tickets the chart still draws as started although their PR is merged. Its steps are renumbered: recording a dependency is now step 5 and is still asked first.
- **Skipped** with the `github` and `none` trackers (a merged PR closes its GitHub issue) and when `tracker.transitions.merged` is `null`.
- `transitionTicket` of a tracker adapter now resolves to whether the ticket moved. An adapter registered with `registerTracker` that returns nothing keeps working with `tracker:transition`; for `tracker:catch-up` it has to return `true` on a move.

Nothing to run after the bump. In a Jira project, the generated `docs/agents/issue-tracker.md` names the new command the next time `hassan-devkit init` renders it.
