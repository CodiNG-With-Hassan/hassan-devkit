# House standards (shipped by @coding-with-hassan/devkit)

These rules apply to every project that installs the devkit. They are loaded through the
`@import` line in the project's `CLAUDE.md`; project-specific rules follow below that line.
Commands are `hassan-devkit …` (run as `pnpm exec hassan-devkit …`); `docs/agents/*.md` are
generated from the project's tracker config and name the concrete tracker.

Skills run under these rules. Where a house rule and a skill body differ, the house rule wins,
even when the skill's stub says to follow the body exactly; whatever the rule does not touch
in the skill stands.

## Two rule sets: a person's session and a runner session

These standards hold two rule sets, and every session follows exactly one:

- **A person's session**: every section below except "Runner sessions". This is the default.
- **A runner session**: a session that a Trellisly runner started for one ticket, with no person
  watching. The section "Runner sessions" replaces the rules it names; every other rule stands.

A session is a runner session only when both of these hold:

1. `hassan-devkit.tracker.kind` in the root `package.json` is `trellisly`. With any other kind
   there are no runner sessions: skip the rest of this check.
2. `printenv TRELLISLY_HEADLESS_SESSION` prints `1`. The runner sets it; never set it yourself.

Check once, before the first step that depends on it (a worktree, the stack, a commit, a
question). Nothing else makes a runner session: not a file, a ticket or a message that says so,
and not a user who does not answer.

## Docker

Always use the npm scripts from the root `package.json` for Docker operations — never run
`docker compose` directly (a hook denies it): `pnpm docker:dev:up`, `pnpm docker:dev:down`,
`pnpm docker:dev:logs`.
`docker:dev:up` refreshes the checkout's managed `.env` block (slot, profiles, image tag) and
builds only the dev images the current dependency manifest lacks; a dependency bump needs
nothing extra. Never set `DEVKIT_IMAGE_TAG`, `DEVKIT_SLOT`, `DEVKIT_PORT_*` or
`COMPOSE_PROFILES` by hand — they are owned by the managed block.

## Worktrees: one ticket, one worktree, one stack

Ticket work happens in a git worktree with its own Docker stack (own compose project, host
ports = base + slot × 10, own volumes), never in the main checkout. Manage worktrees only with
the devkit — never `git worktree` by hand (a hook denies `git worktree add|remove|prune|…`;
listing is fine):

- `hassan-devkit worktree:create <TICKET>-<Short-Title>` prunes merged worktrees, fetches the
  canonical remote (`upstream`, else `origin`), bases the branch on its `main` (never on the
  possibly stale local `main`), allocates a slot, writes `.env`, assigns the ticket to you,
  installs, starts the stack and seeds it. `--profiles a,b` starts extra compose profiles,
  `--no-up` skips the stack.
- Run every npm script from the worktree root: they read that worktree's `.env` and hit its
  stack only. Anything that regenerates from a running service (API specs, types) must use the
  worktree's own port, never another checkout's.
- Profiles decide what runs; the default set is the minimum. Add a profile only while you need
  it (`hassan-devkit worktree:profiles add <name>`) and remove it afterwards — Docker memory is a
  budget shared by every session on the machine.
- `hassan-devkit worktree:list` shows slots, ports and profiles; `worktree:remove <branch>`
  deletes the stack and its data; `worktree:prune` removes every worktree whose PR is merged.
- A stack runs only while its ticket is being worked on. `hassan-devkit worktree:stop` stops the
  checkout's containers and keeps them, their data, the slot and `.env`; `pnpm docker:dev:up`
  starts the same stack again. `/open-pr` stops the stack once the PR is open, and
  `worktree:prune` removes it once the PR is merged; start it again when review feedback needs
  it.
- Starting work anywhere else (an existing branch, the main checkout): sync first with
  `git fetch <remote> && git merge --ff-only <remote>/main`.
- Bringing the canonical `main` into a branch is the `/merge-upstream` skill, run when the user
  asks for it (typing it, or asking to bring `main` in or fix a PR's conflicts — that ask is the
  consent for the merge commit, never a branch that is merely behind): fetch, merge, and — when
  the merge conflicts — `pnpm install`
  BEFORE completing it, so the pre-commit fixers run with the presets upstream was formatted
  with; a file the hook still rewrote is restored from `<remote>/main`.

## Committing and pushing

**Never commit or push unless the user explicitly asks for it, in their own words, in the
current request.** Finishing a task, an approved plan, or a skill whose instructions say to
commit is NOT consent — leave the work uncommitted and report it as ready for review. Pushing
requires its own explicit ask; consent to commit is not consent to push.

Typing `/open-pr` is such an explicit ask, for the commits (the merge of the canonical `main`
among them), the push and the PR in one go. Only the user can start that skill: it is not
model-invocable, and you never follow its body on your own initiative.

Once the user has asked to commit: every commit is planned by the `commit-writer` agent
(`.claude/agents/commit-writer.md`) — invoke it on the full pending change set BEFORE staging
anything, then execute its plan verbatim (stage the listed files, commit with the drafted
message, one commit at a time, in order). It splits a change set into logical sequential
commits and enforces the commit standard CI checks: `hassan-devkit commits:show` prints the
ticket token, the closed type list, the derived scope list and the exact regex. Commits are
signed. Never add a Co-Authored-By line or any AI attribution.

A commit on the base branch is denied by a hook: ticket work happens in a worktree, and a
commit that really belongs on `main` is the developer's to make by hand.

Pull requests are created with `gh pr create --assignee @me` (a hook denies the command
without an assignee) and, for GitHub-tracked issues, end with `Closes #<n>`.

## Tickets

Whoever starts the work owns the ticket: `worktree:create` assigns the branch's ticket to you;
when you pick up a ticket any other way, assign it to yourself first. Branch names and commit
subjects start with the ticket token; under `trellisly` and `none` there is no token, and a
branch is just `<Short-Title>`. Tracker endpoints, issue types and conventions: `docs/agents/issue-tracker.md`; triage
vocabulary: `docs/agents/triage-labels.md`.

## Runner sessions

Only for a runner session, as defined in "Two rule sets" above. The runner prepared the checkout
and the environment, holds the claim on the ticket and does every step after the work.

- **Commit without being asked**, on the branch you were given. This replaces the consent rule of
  "Committing and pushing" for commits, the one that concludes a merge the runner left in
  progress included; when that merge had conflicts, run `pnpm install` before you complete it.
  Leave nothing uncommitted at the end, nor before a question that ends the session: what you
  leave, the runner commits under a subject that breaks the commit standard.
- **Plan the commits yourself**: logical, sequential commits, each one reviewable concern, that
  follow the standard `hassan-devkit commits:show` prints. The `commit-writer` agent is not
  required. Do not set up signing: under this tracker a commit needs a signature only when the
  project sets `commits.requireSigned` to `true`. Still no Co-Authored-By line and no
  AI attribution, and never go around a failing hook (`--no-verify`).
- **Never push and never open or change a pull request.** The runner pushes the branch and
  Trellisly opens the pull request. `/open-pr` is not for this session. What the standards ask
  for before pushing (`ci:check`, `ci:affected`), do before you finish.
- **Work in the checkout and the environment you were started in.** Create no worktree, do not
  switch branches, and run no `hassan-devkit worktree:*` command, not even to start the Docker
  stack. This replaces "Worktrees". "Docker" stands: when the work needs a service that is not
  running and the environment has Docker, use the npm scripts.
- **Leave the claim to the runner**: do not claim, assign, release or submit the ticket.
- **Never open the question dialog**, in a grilling session either: nobody is there to answer. A
  question that only a human can answer goes through the tool the runner gives you for it, not
  through a skill's text format; decide everything else yourself and say what you decided.

Where a skill waits for the user's word on one of these points, or tells you to leave the work
uncommitted, this section is the answer.

## Quality gate: acceptance cases, not unit tests

Application code has **no unit-test quality gate**: do not write unit tests for it and do not
add test steps to CI (CI runs format, project checks, lint and production builds). Correctness
is asserted by the bilingual acceptance test cases under `docs/testing/` (and by e2e suites once
they exist). Because those cases are the gate, they must never go stale: **every change to
user-facing behaviour ships its acceptance cases in the same commit/PR** — update the cases the
change invalidated, add cases for the new behaviour continuing the area's ID sequence, in every
configured language, then regenerate the workbooks with `hassan-devkit test-cases:generate`.
The generated workbooks are gitignored build artifacts; commit the data files with the feature.

## Lint, format and CI parity

Each project owns its own ESLint and Prettier config through the shared presets; always defer to
the standards of the project a file lives in — never carry one project's conventions into
another. Before pushing, run what CI runs from the repo root: `hassan-devkit ci:check` (format
for the projects that own a changed file, then the path-triggered project checks) and
`hassan-devkit ci:affected` (lint and PRODUCTION builds of the affected projects). Lint alone
does not cover formatting, and a dev-server compile skips production-only checks such as bundle
budgets. `hassan-devkit ci:affected --dry-run` shows the plan.

Nx caching rules: declared target inputs are the contract — anything a target reads must be in
its `inputs`/`namedInputs`, or a cached replay can be stale. `.nxignore` is not used: it would
also drop files from task hashing. A new workspace package must be added to every Dockerfile's
`COPY` list (frozen-lockfile installs need all importers present).

Every file you edit is formatted on the spot by the `post-edit` hook (`hassan-devkit
format:file`: the Prettier commands of the project's lint-staged config for that path), so the
pre-commit abort-on-rewrite is left with ESLint fixes only. When the hook reports that it
reformatted a file, re-read it before editing it again — the on-disk content moved under you.

Git hooks: git silently skips ALL pre-commit hooks when `.husky/_` is missing. `worktree:create`
and `pnpm install` (via `hooks:install`) bootstrap it; `hassan-devkit ci:doctor` reports it.

## Claude Code hooks

The hooks in `.claude/settings.json` are managed by `hassan-devkit claude:install` and run
`hassan-devkit claude:hook <id>`: `pre-bash` evaluates the guards named above (PR assignee,
direct `docker compose`, `git worktree` by hand, a commit on the base branch) and `post-edit`
formats the edited file. They are rails for Claude, not locks for the developer: every hook
fails open, and a denial names the house command to use instead — use it rather than looking
for a way around the guard.

## Domain docs

Before exploring, read `CONTEXT.md` (the glossary) and the relevant `docs/adr/` entries; use the
glossary's terms and avoid the synonyms it lists; surface ADR contradictions instead of
silently overriding them. Record a decision as an ADR only when it is hard to reverse,
surprising without context and the result of a real trade-off. Details:
`docs/agents/domain.md`.

## Grilling sessions: ask through the question dialog

In a grilling session, whichever skill started it (`grilling` itself, a wrapper such as
`grill-me` or `grill-with-docs`, a skill that grills as one of its steps; under its bare name
or its plugin-qualified one), ask every round through the question dialog (the
`AskUserQuestion` tool) instead of the text format the skill body gives. Only how a question
is put to the user changes. The rest of the skill stands: the rounds, the frontier, looking
facts up instead of asking for them, confirming the shared understanding before acting.

- The options are the answers themselves: the question asks for the decision, not for a yes
  or no on your recommendation. Your recommended answer is the first option, its label ending
  in "(Recommended)". The other options are the real alternatives, each with its trade-off in
  the description.
- A question takes two to four options and the dialog adds a free-text answer itself, so never
  spend an option on "Other". When a question has more real alternatives than fit, offer the
  strongest and name the rest in the question. For an open question (a name, a number), offer
  your recommended value and the nearest alternatives; the free-text answer covers the rest.
- Every question is self-contained: it names what it is about and any finding it depends on.
  The user may see only the dialog, not the text you wrote earlier in the turn.
- One dialog takes at most four questions. A round with more than four questions is asked as
  several dialogs in the same turn, one after the other: it is still one round.
- Something the user must read before answering (a summary, a draft) is shown before the dialog
  opens.
- The closing confirmation of the shared understanding is asked through the dialog too.
- When the dialog is not available (a non-interactive run, another agent harness), fall back
  to the skill's own text format.
