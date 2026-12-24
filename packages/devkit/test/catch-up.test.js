import assert from 'node:assert/strict';
import { test } from 'node:test';
import { catchUp, pullRequestListArgs, pullRequestStanding, pullRequestsByTicket, statusChangedSince } from '../src/core/tracker/catch-up.js';
import { githubAdapter } from '../src/core/tracker/github.js';
import { registerTracker, transitionTicket } from '../src/core/tracker/index.js';
import { jiraChangelogContinues, jiraLastStatusChange, jiraSearchBody, jiraStartedJql, jiraStartedTickets } from '../src/core/tracker/jira.js';

const jira = { kind: 'jira', project: 'DAZ', transitions: { prOpened: 'In Review', merged: 'Acceptance' } };
const pr = (number, headRefName, state, mergedAt = null) => ({ number, headRefName, state, mergedAt });

/** A tracker of started tickets `{ key: status }` that records the moves it is asked for. */
function fakeTracker(kind, started, { changedAt = {}, refuses = [] } = {}) {
  const moves = [];
  registerTracker(kind, {
    startTicket: async () => {},
    readStartedTickets: async () => Object.entries(started).map(([key, status]) => ({ key, status })),
    statusChangedAt: async ({ key }) => {
      if (changedAt[key] instanceof Error) throw changedAt[key];
      return changedAt[key] ?? null;
    },
    transitionTicket: async ({ key, event, tracker, note }) => {
      moves.push([key, event]);
      if (!refuses.includes(key)) return true;
      note(`${key} has no transition to ${tracker.transitions[event]}`);
      return false;
    },
  });
  return moves;
}

const run = async (tracker, prs, options = {}) => {
  const out = [];
  const result = await catchUp({ tracker, pullRequests: async () => prs, log: (m) => out.push(m), note: (m) => out.push(`note: ${m}`), ...options });
  return { result, out };
};

test('tracker:catch-up moves a started ticket whose PR is merged; an open PR or no PR leaves it', async () => {
  const moves = fakeTracker('jira', { 'DAZ-1': 'In Review', 'DAZ-2': 'In Progress', 'DAZ-3': 'In Progress' });
  const { result, out } = await run(jira, [pr(41, 'DAZ-1-Cart', 'MERGED', '2026-12-01T09:00:00Z'), pr(44, 'DAZ-2-Pay', 'OPEN'), pr(45, 'DAZ-10-Other', 'MERGED', '2026-12-01T09:00:00Z')]);
  assert.deepEqual(moves, [['DAZ-1', 'merged']]);
  assert.deepEqual(out, [
    "catch-up: DAZ-1: 'In Review' → Acceptance (PR #41 merged)",
    "catch-up: DAZ-2: PR #44 open — left in 'In Progress'",
    "catch-up: DAZ-3: no PR — left in 'In Progress'",
    'catch-up: 1 moved, 2 left',
  ]);
  assert.deepEqual(result, { moved: ['DAZ-1'], left: [{ key: 'DAZ-2', reason: 'open' }, { key: 'DAZ-3', reason: 'none' }] });
});

test('tracker:catch-up leaves a ticket whose status changed after its PR merged: it was sent back', async () => {
  const at = (iso) => Date.parse(iso);
  const moves = fakeTracker(
    'jira',
    { 'DAZ-1': 'In Progress', 'DAZ-2': 'In Review', 'DAZ-3': 'In Progress' },
    { changedAt: { 'DAZ-1': at('2026-12-02T08:00:00Z'), 'DAZ-2': at('2026-11-30T08:00:00Z'), 'DAZ-3': at('2026-12-02T08:00:00Z') } },
  );
  const { result, out } = await run(jira, [
    pr(41, 'DAZ-1-Cart', 'MERGED', '2026-12-01T09:00:00Z'),
    pr(42, 'DAZ-2-Pay', 'MERGED', '2026-12-01T09:00:00Z'),
    // Sent back, fixed in a second PR that merged after the ticket came back: it moves again.
    pr(43, 'DAZ-3-Receipt', 'MERGED', '2026-12-01T09:00:00Z'),
    pr(47, 'DAZ-3-Receipt-Fix', 'MERGED', '2026-12-03T09:00:00Z'),
    pr(46, 'DAZ-3-Receipt-Try', 'CLOSED'),
  ]);
  assert.deepEqual(moves, [['DAZ-2', 'merged'], ['DAZ-3', 'merged']]);
  assert.deepEqual(out, [
    "catch-up: DAZ-1: its status changed after PR #41 merged — left in 'In Progress'",
    "catch-up: DAZ-2: 'In Review' → Acceptance (PR #42 merged)",
    "catch-up: DAZ-3: 'In Progress' → Acceptance (PR #47 merged)",
    'catch-up: 2 moved, 1 left',
  ]);
  assert.deepEqual(result.left, [{ key: 'DAZ-1', reason: 'sent-back' }]);
});

test('tracker:catch-up: a PR closed without merge leaves the ticket, and an open PR wins over a merged one', async () => {
  const moves = fakeTracker('jira', { 'DAZ-1': 'In Progress', 'DAZ-2': 'In Review' });
  const { out } = await run(jira, [pr(41, 'DAZ-1-Cart', 'CLOSED'), pr(42, 'DAZ-2-Pay', 'MERGED', '2026-12-01T09:00:00Z'), pr(48, 'DAZ-2-Pay-Fix', 'OPEN')]);
  assert.deepEqual(moves, []);
  assert.deepEqual(out, ["catch-up: DAZ-1: PR closed without merge — left in 'In Progress'", "catch-up: DAZ-2: PR #48 open — left in 'In Review'", 'catch-up: 0 moved, 2 left']);
});

test('tracker:catch-up --dry-run reports the moves and makes none', async () => {
  const moves = fakeTracker('jira', { 'DAZ-1': 'In Review', 'DAZ-2': 'In Progress' });
  const { result, out } = await run(jira, [pr(41, 'DAZ-1-Cart', 'MERGED', '2026-12-01T09:00:00Z')], { dryRun: true });
  assert.deepEqual(moves, []);
  assert.deepEqual(out, ["catch-up: DAZ-1: would move 'In Review' → Acceptance (PR #41 merged)", "catch-up: DAZ-2: no PR — left in 'In Progress'", 'catch-up: 1 would move, 1 left']);
  assert.deepEqual(result.moved, ['DAZ-1']);
});

test('tracker:catch-up is best effort: a move or a lookup that fails is a note that names the ticket', async () => {
  const moves = fakeTracker('jira', { 'DAZ-1': 'In Review', 'DAZ-2': 'In Review', 'DAZ-3': 'In Review' }, { refuses: ['DAZ-1'], changedAt: { 'DAZ-2': new Error('HTTP 500') } });
  const merged = (n, branch) => pr(n, branch, 'MERGED', '2026-12-01T09:00:00Z');
  const { result, out } = await run(jira, [merged(41, 'DAZ-1-Cart'), merged(42, 'DAZ-2-Pay'), merged(43, 'DAZ-3-Receipt')]);
  assert.deepEqual(moves, [['DAZ-1', 'merged'], ['DAZ-3', 'merged']]);
  assert.deepEqual(out, [
    "note: catch-up: DAZ-1: PR #41 merged, but DAZ-1 has no transition to Acceptance — left in 'In Review'",
    "note: catch-up: DAZ-2: PR #42 merged, but its status changes could not be read (HTTP 500): move it to Acceptance yourself unless it was sent back — left in 'In Review'",
    "catch-up: DAZ-3: 'In Review' → Acceptance (PR #43 merged)",
    'catch-up: 1 moved, 2 left',
  ]);
  assert.deepEqual(result.left, [{ key: 'DAZ-1', reason: 'failed' }, { key: 'DAZ-2', reason: 'unknown' }]);
});

test('tracker:catch-up: a tracker or a PR listing that cannot be read is a note, and nothing moves', async () => {
  const moves = fakeTracker('jira', { 'DAZ-1': 'In Review' });
  const failing = await run(jira, [], {
    pullRequests: async () => {
      throw new Error('gh is not installed');
    },
  });
  assert.equal(failing.result, null);
  assert.deepEqual(failing.out, ['note: catch-up: gh is not installed — nothing moved; a started ticket whose PR is merged stays where it is']);
  registerTracker('jira', {
    readStartedTickets: async () => {
      throw new Error('Jira credentials unavailable');
    },
  });
  const down = await run(jira, []);
  assert.equal(down.result, null);
  assert.match(down.out[0], /^note: catch-up: Jira credentials unavailable — nothing moved/);
  assert.deepEqual(moves, []);
});

test('tracker:catch-up is skipped for a tracker without a status, and when the merged transition is off', async () => {
  const moves = fakeTracker('jira', { 'DAZ-1': 'In Review' });
  const never = {
    pullRequests: async () => {
      throw new Error('the PRs are not read');
    },
  };
  registerTracker('github', githubAdapter);
  const github = await run({ kind: 'github', prefix: 'GH' }, [], never);
  const none = await run({ kind: 'none' }, [], never);
  const trellisly = await run({ kind: 'trellisly' }, [], never);
  assert.deepEqual(trellisly.out, ['catch-up: tracker "trellisly" has no status to move — nothing to catch up']);
  const off = await run({ ...jira, transitions: { prOpened: 'In Review', merged: null } }, [], never);
  assert.deepEqual([github.result, none.result, trellisly.result, off.result], [null, null, null, null]);
  assert.deepEqual(github.out, ['catch-up: tracker "github" has no status to move — nothing to catch up']);
  assert.deepEqual(none.out, ['catch-up: tracker "none" has no status to move — nothing to catch up']);
  assert.deepEqual(off.out, ["catch-up: the 'merged' transition is off — nothing to catch up"]);
  assert.deepEqual(moves, []);
  // No started ticket: the PRs are not listed either.
  fakeTracker('jira', {});
  const idle = await run(jira, [], never);
  assert.deepEqual(idle.result, { moved: [], left: [] });
  assert.deepEqual(idle.out, ['catch-up: no started ticket — nothing to catch up']);
});

test('the PR listing: one call for the base repository, grouped by the ticket key the head branch starts with', () => {
  assert.deepEqual(pullRequestListArgs('https://github.com/o/r.git'), ['pr', 'list', '--repo', 'https://github.com/o/r.git', '--state', 'all', '--limit', '1000', '--json', 'number,headRefName,state,mergedAt']);
  const prs = [pr(1, 'DAZ-1-Cart', 'MERGED'), pr(2, 'DAZ-12-Pay', 'OPEN'), pr(3, 'DAZ-1', 'CLOSED'), pr(4, 'renovate/all', 'OPEN'), pr(5, 'OPS-1-Keys', 'MERGED'), pr(6, 'fix/DAZ-1-late', 'MERGED')];
  const byTicket = pullRequestsByTicket(prs, jira);
  assert.deepEqual([...byTicket.keys()], ['DAZ-1', 'DAZ-12']);
  assert.deepEqual(byTicket.get('DAZ-1').map((p) => p.number), [1, 3], 'DAZ-12 is not a PR of DAZ-1, and the key is the start of the branch');
});

test('pullRequestStanding reads the PRs of a ticket as worktree:prune reads those of a branch', () => {
  assert.deepEqual(pullRequestStanding([]), { decision: 'none', pr: null });
  assert.deepEqual(pullRequestStanding([pr(1, 'b', 'CLOSED')]), { decision: 'closed', pr: null });
  assert.equal(pullRequestStanding([pr(1, 'b', 'MERGED', '2026-12-01T09:00:00Z'), pr(2, 'b', 'OPEN')]).pr.number, 2);
  const merged = pullRequestStanding([pr(1, 'b', 'MERGED', '2026-12-03T09:00:00Z'), pr(2, 'b', 'MERGED', '2026-12-01T09:00:00Z'), pr(3, 'b', 'CLOSED')]);
  assert.equal(merged.decision, 'merged');
  assert.equal(merged.pr.number, 1, 'the PR that merged last, not the one with the highest number');
});

test('statusChangedSince: only a status change after the merge holds a ticket back', () => {
  const merged = '2026-12-01T09:00:00Z';
  assert.equal(statusChangedSince(merged, null), false, 'the status never changed');
  assert.equal(statusChangedSince(merged, Date.parse('2026-12-01T08:59:59Z')), false, 'In Review since the PR opened');
  assert.equal(statusChangedSince(merged, Date.parse('2026-12-01T09:00:01Z')), true);
  assert.equal(statusChangedSince(null, Date.parse('2026-12-01T08:00:00Z')), true, 'no merge time to compare with: the ticket is left');
});

// One entry of `GET /rest/api/3/issue/<key>/changelog`; Jira writes the offset without a colon.
const history = (created, ...fields) => ({ id: created, created, items: fields.map((field) => ({ field, fieldId: field, fromString: 'a', toString: 'b' })) });
const started = (key, status, level = 0) => ({ key, fields: { status: { name: status, statusCategory: { key: 'indeterminate' } }, issuetype: { hierarchyLevel: level, subtask: level < 0 } } });

test('jira catch-up reads: the started tickets that are not in the merged status, and the last status change', () => {
  assert.equal(jiraStartedJql('DAZ'), 'project = "DAZ" AND statusCategory = "In Progress" ORDER BY key ASC');
  assert.deepEqual(jiraSearchBody('x', null, ['status', 'issuetype']), { jql: 'x', fields: ['status', 'issuetype'], maxResults: 100 });
  const issues = [started('DAZ-1', 'In Review'), started('DAZ-2', 'acceptance'), started('DAZ-3', 'In Progress'), started('DAZ-4', 'In Progress', 1), started('DAZ-5', 'In Progress', -1)];
  assert.deepEqual(jiraStartedTickets(issues, jira), [{ key: 'DAZ-1', status: 'In Review' }, { key: 'DAZ-3', status: 'In Progress' }], 'tickets only: an epic and a sub-task are not on the chart');
  assert.deepEqual(jiraStartedTickets(issues, { ...jira, transitions: { merged: 'In Review' } }).map((t) => t.key), ['DAZ-2', 'DAZ-3']);
  const histories = [history('2026-11-30T10:00:00.000+0100', 'status'), history('2026-12-02T09:00:00.000+0100', 'assignee', 'status'), history('2026-12-04T09:00:00.000+0100', 'description')];
  assert.equal(jiraLastStatusChange(histories), Date.parse('2026-12-02T08:00:00Z'), 'the newest entry that changed the status, whatever the order');
  assert.equal(jiraLastStatusChange(histories.toReversed()), Date.parse('2026-12-02T08:00:00Z'));
  assert.equal(jiraLastStatusChange([history('2026-12-04T09:00:00.000+0100', 'description')]), null);
  assert.equal(jiraLastStatusChange([]), null);
  assert.throws(() => jiraLastStatusChange([history('2026-12-02T09:00:00.000+0100', 'status'), history('yesterday', 'status')]), /no readable time/, 'a guess would move a ticket that was sent back');
  assert.equal(jiraLastStatusChange([history('yesterday', 'description')]), null, 'only a status change needs its time');
});

test('the changelog is read to its end: the newest status change is on the last page', () => {
  const values = [history('2026-12-02T09:00:00.000+0100', 'status')];
  assert.equal(jiraChangelogContinues({ values, isLast: false, total: 250 }, 100), true);
  assert.equal(jiraChangelogContinues({ values }, 100), true, 'no isLast and no total: the next page decides');
  assert.equal(jiraChangelogContinues({ values, isLast: true }, 100), false);
  assert.equal(jiraChangelogContinues({ values, total: 100 }, 100), false);
  assert.equal(jiraChangelogContinues({ values: [], isLast: false }, 100), false, 'an empty page ends the read');
  assert.equal(jiraChangelogContinues({}, 0), false);
});

test('transitionTicket resolves to whether the ticket moved', async () => {
  const io = { log: () => {}, note: () => {} };
  const answers = { 'X-1': true, 'X-2': false, 'X-3': undefined };
  registerTracker('answers', { transitionTicket: async ({ key }) => answers[key] });
  const moved = (key, kind = 'answers') => transitionTicket({ key, event: 'merged', tracker: { kind }, ...io });
  assert.deepEqual([await moved('X-1'), await moved('X-2'), await moved('X-3')], [true, false, false]);
  registerTracker('throws', {
    transitionTicket: async () => {
      throw new Error('kaboom');
    },
  });
  assert.equal(await moved('X-1', 'throws'), false);
  assert.equal(await moved('X-1', 'none'), false, 'a tracker without a status moves nothing');
});
