---
'@coding-with-hassan/devkit': minor
---

New tracker kind `trellisly`, for a repository whose tickets live in Trellisly, with house rules for the sessions a Trellisly runner starts.

Such a session has no person in it: the runner claims a ticket, runs Claude Code headless on the ticket's branch, pushes, and Trellisly opens the pull request. The house rules stopped it, because they let Claude commit only when the user asks.

- **`"tracker": { "kind": "trellisly" }`** is valid in the `hassan-devkit` block. The commit standard has no ticket token, as for `none`, and `commits.requireSigned` defaults to `false`: a commit pushed with a GitHub App's token is not Verified. An explicit `requireSigned` still wins.
- **Two rule sets in `claude/standards.md`.** The new section "Runner sessions" replaces some rules for a runner session: it commits on the branch it was given without being asked, in logical commits that follow `commits:show`; never pushes and never opens a pull request; creates no worktree and runs no `worktree:*` command; and asks through the tool the runner gives it, never the question dialog. Every other rule stands.
- **Which one applies.** A session is a runner session only when the kind is `trellisly` and the environment has `TRELLISLY_HEADLESS_SESSION=1`, which the runner sets. Without the variable the rules for a person apply, so a runner that does not set it yet gets a session that does not commit. In a project with another tracker nothing changes.
- **The tracker commands** (`worktree:create`'s ticket step, `tracker:transition`, `tracker:catch-up`, `tickets:graph`) behave as for `none`. `docs/agents/issue-tracker.md` renders for the kind and says how to claim and submit through Trellisly's MCP server.
- `commits:show` names the configured kind when there is no ticket token.

To switch a project: set the kind in `package.json` and run `hassan-devkit init --only agents`.
