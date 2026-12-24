import { ticketKeyFromBranch } from '../derive.js';
import { githubAdapter } from './github.js';
import { jiraAdapter } from './jira.js';

/**
 * Tracker adapters: what `worktree:create` does with the branch's ticket, and what happens
 * to the ticket when its PR opens and when it merges. Every adapter is best effort — a
 * missing token or an unreachable tracker prints a `note:` and never breaks worktree
 * creation (creating the worktree IS the "work started" signal) or the command that
 * reported the PR event.
 *
 * Adapter contract: `{ startTicket({ key, branch, tracker, cwd, log, note }),
 * transitionTicket?({ key, event, tracker, log, note }),
 * readTickets?({ tracker, cwd, note }),
 * readStartedTickets?({ tracker }), statusChangedAt?({ key, tracker }) }`. `transitionTicket`
 * is optional: a tracker without a status to move (`github`, `none` — an open PR stays the
 * progress signal there — and `trellisly`, which follows the PR itself) leaves it out. It
 * resolves to `true` when it moved the ticket. The same trackers leave out the two reads behind
 * `tracker:catch-up` (./catch-up.js):
 * `readStartedTickets` resolves to `[{ key, status }]`, the tickets in a started status that
 * is not the one a merged PR moves a ticket to, and `statusChangedAt` to the time of a
 * ticket's last status change in epoch milliseconds (`null`: it never changed). Both throw
 * when the tracker cannot be read; the catch-up turns that into a `note:`. `readTickets` is
 * the read operation behind `tickets:graph`: it resolves to `{ tickets, epics, edges }`
 * (shapes in ../tickets/graph.js) — every ticket that is not done plus the tickets blocking
 * them, whose status decides what is ready (the chart draws no done ticket); `trellisly` and
 * `none` leave it out. It is the one operation that is not best effort: without the tracker
 * there is no chart, so a failure is the command's failure.
 */

const adapters = {
  none: { startTicket: async () => {} },
  // No client for Trellisly's API yet: a person claims and submits through its MCP server.
  trellisly: { startTicket: async () => {} },
  jira: jiraAdapter,
  github: githubAdapter,
};

export function registerTracker(kind, adapter) {
  adapters[kind] = adapter;
}

/** The adapter of a tracker kind; `undefined` for a kind without one. */
export const trackerAdapter = (kind) => adapters[kind];

export async function startTicket({ branch, tracker, cwd, log = console.log, note = (m) => console.error(`note: ${m}`) }) {
  const key = ticketKeyFromBranch(branch, tracker);
  if (!key) return null;
  const adapter = adapters[tracker.kind];
  if (!adapter) {
    note(`no tracker adapter for "${tracker.kind}" — start ${key} by hand`);
    return key;
  }
  try {
    await adapter.startTicket({ key, branch, tracker, cwd, log, note });
  } catch (e) {
    note(`${tracker.kind}: ${e.message} — start ${key} by hand`);
  }
  return key;
}

/**
 * Move ticket `key` for a PR event (`prOpened` | `merged`, see `TRANSITION_EVENTS`). Resolves
 * to whether the ticket moved; why it did not is in what was logged or noted.
 */
export async function transitionTicket({ key, event, tracker, log = console.log, note = (m) => console.error(`note: ${m}`) }) {
  const adapter = adapters[tracker.kind];
  if (!key || !adapter?.transitionTicket) return false;
  try {
    return (await adapter.transitionTicket({ key, event, tracker, log, note })) === true;
  } catch (e) {
    note(`${tracker.kind}: ${e.message} — move ${key} by hand`);
    return false;
  }
}

/** The tracker's tickets and blocking edges; `null` when the tracker kind has none to read. */
export async function readTickets({ tracker, cwd, note = (m) => console.error(`note: ${m}`) }) {
  const adapter = adapters[tracker.kind];
  if (!adapter?.readTickets) return null;
  return adapter.readTickets({ tracker, cwd, note });
}
