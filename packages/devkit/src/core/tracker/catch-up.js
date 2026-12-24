import { ticketKeyFromBranch } from '../derive.js';
import { capture, commandExists } from '../exec.js';
import { remoteUrl } from '../git.js';
import { pruneDecision } from '../worktrees.js';
import { trackerAdapter, transitionTicket } from './index.js';

/**
 * Catch-up: move every started ticket whose PR is merged to the status a merged PR moves a
 * ticket to. `worktree:prune` reports a merge only for the worktree it removes, so a ticket
 * whose worktree was removed by hand, lives on another machine or never existed stays in
 * `In Progress` or `In Review`; the ticket dependency chart then draws it as started work.
 *
 * The rule, per started ticket: the PRs of the base repository whose head branch starts with
 * the ticket key decide. At least one merged and none open moves the ticket, the way
 * `tracker:transition <KEY> merged` moves it, unless its status changed after the newest of
 * them merged: someone sent it back, and moving it again would undo that on every run.
 *
 * Best effort throughout, like every tracker write: a lookup or move that fails is a `note:`.
 */

const PR_FIELDS = 'number,headRefName,state,mergedAt';
/** `gh pr list` stops at its `--limit`, newest first; a started ticket's PR is a recent one. */
const PR_LIMIT = 1000;

/** Pure: the `gh` argument list for reading the PRs of the base repository, whatever their state. */
export function pullRequestListArgs(repo) {
  return ['pr', 'list', '--repo', repo, '--state', 'all', '--limit', String(PR_LIMIT), '--json', PR_FIELDS];
}

/** Pure: the PRs by the ticket key their head branch starts with; other branches are left out. */
export function pullRequestsByTicket(prs, tracker) {
  const byKey = new Map();
  for (const pr of prs) {
    const key = ticketKeyFromBranch(pr.headRefName, tracker);
    if (key) byKey.set(key, [...(byKey.get(key) ?? []), pr]);
  }
  return byKey;
}

const mergedTime = (pr) => Date.parse(pr.mergedAt ?? '');

/**
 * Pure: what the PRs of one ticket say — `none`, `open`, `merged` or `closed`, read as
 * `worktree:prune` reads the PRs of a branch (an open PR wins over a merged one) — and the PR
 * to name with it: the open one, or the merged one that merged last.
 */
export function pullRequestStanding(prs) {
  const decision = pruneDecision(prs.map((pr) => pr.state).join(','));
  if (decision === 'open') return { decision, pr: prs.find((pr) => pr.state === 'OPEN') };
  if (decision !== 'merged') return { decision, pr: null };
  const merged = prs.filter((pr) => pr.state === 'MERGED');
  return { decision, pr: merged.reduce((last, pr) => (mergedTime(pr) > mergedTime(last) ? pr : last)) };
}

/**
 * Pure: whether the status of a ticket changed after its PR merged. `changedAt` is the time
 * of the last status change in epoch milliseconds, `null` for a ticket whose status never
 * changed. A merge time that cannot be read counts as changed: the ticket is left.
 */
export function statusChangedSince(mergedAt, changedAt) {
  if (changedAt === null) return false;
  const merged = Date.parse(mergedAt ?? '');
  return Number.isNaN(merged) || changedAt > merged;
}

/** Every PR of the base repository (`upstream`, else `origin`) in one listing. */
export async function listPullRequests({ cwd, note }) {
  if (!commandExists('gh')) throw new Error('gh is not installed');
  const repo = remoteUrl(cwd, 'upstream') ?? remoteUrl(cwd, 'origin');
  if (!repo) throw new Error('the checkout has no upstream or origin remote');
  const prs = JSON.parse(capture('gh', pullRequestListArgs(repo), { cwd }));
  if (prs.length >= PR_LIMIT) note(`catch-up: only the newest ${PR_LIMIT} PRs were read — a ticket reported with no PR may have an older one`);
  return prs;
}

const LEFT = { none: 'no PR', closed: 'PR closed without merge' };

/**
 * `tracker:catch-up [--dry-run]`: run the catch-up for `tracker`, one line per started ticket
 * (moved, or left and why). Resolves to `{ moved: [key], left: [{ key, reason }] }`, or
 * to `null` when nothing was looked at: a tracker without a status to move (`github`,
 * `trellisly`, `none`), the `merged` transition turned off, or a tracker or PR listing that could not be read.
 * Reasons: `open`, `none`, `closed` (the PRs), `sent-back` (status changed after the merge),
 * `unknown` (the status changes could not be read), `failed` (the move did not happen).
 * `dryRun` applies the rule and moves nothing: whether the workflow offers the transition is
 * only known from the move itself.
 */
export async function catchUp({ tracker, cwd = process.cwd(), dryRun = false, pullRequests = listPullRequests, log = console.log, note = (m) => console.error(`note: ${m}`) }) {
  const adapter = trackerAdapter(tracker.kind);
  if (!adapter?.readStartedTickets) {
    log(`catch-up: tracker "${tracker.kind}" has no status to move — nothing to catch up`);
    return null;
  }
  const target = tracker.transitions?.merged ?? null;
  if (!target) {
    log("catch-up: the 'merged' transition is off — nothing to catch up");
    return null;
  }
  let tickets;
  let byTicket;
  try {
    tickets = await adapter.readStartedTickets({ tracker });
    if (tickets.length === 0) {
      log('catch-up: no started ticket — nothing to catch up');
      return { moved: [], left: [] };
    }
    byTicket = pullRequestsByTicket(await pullRequests({ cwd, note }), tracker);
  } catch (e) {
    note(`catch-up: ${e.message} — nothing moved; a started ticket whose PR is merged stays where it is`);
    return null;
  }
  const moved = [];
  const left = [];
  for (const { key, status } of tickets) {
    const leave = (reason, why, print = log) => {
      left.push({ key, reason });
      print(`catch-up: ${key}: ${why} — left in '${status}'`);
    };
    const { decision, pr } = pullRequestStanding(byTicket.get(key) ?? []);
    if (decision === 'open') leave('open', `PR #${pr.number} open`);
    else if (decision !== 'merged') leave(decision, LEFT[decision]);
    else {
      const byHand = `move it to ${target} yourself`;
      let changedAt;
      try {
        changedAt = await adapter.statusChangedAt({ key, tracker });
      } catch (e) {
        leave('unknown', `PR #${pr.number} merged, but its status changes could not be read (${e.message}): ${byHand} unless it was sent back`, note);
        continue;
      }
      if (statusChangedSince(pr.mergedAt, changedAt)) leave('sent-back', `its status changed after PR #${pr.number} merged`);
      else if (dryRun) {
        moved.push(key);
        log(`catch-up: ${key}: would move '${status}' → ${target} (PR #${pr.number} merged)`);
      } else {
        // What the adapter says is this ticket's reason when it does not move.
        const said = [];
        const hear = (m) => said.push(m);
        if (await transitionTicket({ key, event: 'merged', tracker, log: hear, note: hear })) {
          moved.push(key);
          log(`catch-up: ${key}: '${status}' → ${target} (PR #${pr.number} merged)`);
        } else leave('failed', `PR #${pr.number} merged, but ${said.join('; ') || byHand}`, note);
      }
    }
  }
  log(`catch-up: ${moved.length} ${dryRun ? 'would move' : 'moved'}, ${left.length} left`);
  return { moved, left };
}
