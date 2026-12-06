import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_TRANSITIONS, TRANSITION_EVENTS } from '../config.js';
import { parseEnv } from '../env-block.js';

/**
 * Jira adapter. On `worktree:create`: whoever starts the work owns the ticket, so the
 * issue is assigned to the current user regardless of status, and a `To Do` issue moves
 * to `In Progress`. After that the ticket follows its PR: `transitionTicket` moves it to
 * the status `tracker.transitions` names for the event (`prOpened`, `merged`), unless it
 * is already there or further. Best effort throughout — every failure is a `note:`.
 * `tracker:catch-up` (./catch-up.js) reports the merges nobody reported: its two reads,
 * `readStartedTickets` and `statusChangedAt`, are here.
 *
 * Credentials: `JIRA_EMAIL`, `JIRA_API_TOKEN` and optionally `JIRA_URL` (or `JIRA_BASE_URL`)
 * from the environment, else from `~/.config/jira/env` (KEY=value lines).
 */

export const JIRA_ENV_FILE = join(homedir(), '.config', 'jira', 'env');
const CREDENTIALS_HINT = `set JIRA_EMAIL/JIRA_API_TOKEN/JIRA_URL or ${JIRA_ENV_FILE}`;

/** Pure: pick credentials from the process env, falling back to the env file's text. */
export function resolveJiraCredentials(env, fileText, baseUrlFromConfig) {
  const file = fileText ? unquote(parseEnv(fileText)) : {};
  const pick = (k) => env[k] ?? file[k] ?? null;
  return {
    email: pick('JIRA_EMAIL'),
    token: pick('JIRA_API_TOKEN'),
    baseUrl: (baseUrlFromConfig ?? pick('JIRA_URL') ?? pick('JIRA_BASE_URL') ?? null)?.replace(/\/+$/, '') ?? null,
  };
}

function unquote(obj) {
  return Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, v.replace(/^(['"])(.*)\1$/, '$2')]));
}

const sameStatus = (a, b) => typeof a === 'string' && typeof b === 'string' && a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * Pure: the transition that lands on the status named `target`, out of the payload of
 * `GET /issue/<key>/transitions` (the transitions available to the ticket right now).
 * `null` when the workflow offers none from the ticket's current status.
 */
export function pickTransition(payload, target) {
  return (payload?.transitions ?? []).find((t) => sameStatus(t.to?.name, target)) ?? null;
}

/**
 * Pure: where a ticket stands relative to the target status of `event` — `'before'`,
 * `'at'` or `'past'`. Only `'before'` is moved. Past means a done status, or the target
 * status of a later event: a workflow that allows every transition would otherwise let a
 * late `prOpened` pull a ticket back out of `Acceptance`.
 */
export function ticketStanding({ event, targets, status }) {
  if (sameStatus(status.name, targets[event])) return 'at';
  if (status.category === 'done') return 'past';
  const later = TRANSITION_EVENTS.slice(TRANSITION_EVENTS.indexOf(event) + 1);
  return later.some((e) => sameStatus(status.name, targets[e])) ? 'past' : 'before';
}

export function loadJiraCredentials(tracker) {
  const text = existsSync(JIRA_ENV_FILE) ? readFileSync(JIRA_ENV_FILE, 'utf8') : null;
  return resolveJiraCredentials(process.env, text, tracker.baseUrl);
}

const isComplete = (creds) => Boolean(creds.email && creds.token && creds.baseUrl);

/** The credentials for a read that cannot go on without them. */
function requireJiraCredentials(tracker) {
  const creds = loadJiraCredentials(tracker);
  if (!isComplete(creds)) throw new Error(`Jira credentials unavailable — ${CREDENTIALS_HINT}`);
  return creds;
}

async function api(creds, method, path, body) {
  const res = await fetch(`${creds.baseUrl}/rest/api/3${path}`, {
    method,
    headers: {
      Authorization: `Basic ${Buffer.from(`${creds.email}:${creds.token}`).toString('base64')}`,
      Accept: 'application/json',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`${method} ${path} → HTTP ${res.status}`);
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

const SEARCH_FIELDS = ['summary', 'status', 'issuetype', 'parent', 'issuelinks'];
const SEARCH_PAGE_SIZE = 100;
const STATUS_BY_CATEGORY = { new: 'todo', indeterminate: 'in-progress', done: 'done' };

/** Pure: every issue of the project that is not done. */
export const jiraOpenJql = (project) => `project = "${project}" AND statusCategory != Done ORDER BY key ASC`;

/** Pure: the issues with these keys, whatever their project or status. */
export const jiraKeysJql = (keys) => `key in (${keys.map((k) => `"${k}"`).join(', ')})`;

/**
 * Pure: every issue of the project in a started status. By category, so a project's custom
 * statuses need no mapping; the status a merged PR moves a ticket to is in that category too
 * and is taken out after the read (`jiraStartedTickets`).
 */
export const jiraStartedJql = (project) => `project = "${project}" AND statusCategory = "In Progress" ORDER BY key ASC`;

/** Pure: one page of `POST /search/jql`; the token of the previous page asks for the next. */
export function jiraSearchBody(jql, nextPageToken, fields = SEARCH_FIELDS) {
  return { jql, fields, maxResults: SEARCH_PAGE_SIZE, ...(nextPageToken ? { nextPageToken } : {}) };
}

/** Issue type level: 1 and up is an epic (or above), 0 a ticket, -1 a sub-task. */
const hierarchyLevel = (issue) => issue.fields?.issuetype?.hierarchyLevel ?? (issue.fields?.issuetype?.subtask ? -1 : 0);
const isBlocks = (link) => /^blocks$/i.test(link.type?.name ?? '');

/** The `Blocks` links of one issue as edges plus the linked issue as Jira embeds it (no parent). */
function blockingLinks(issue) {
  return (issue.fields?.issuelinks ?? []).filter(isBlocks).flatMap((link) => {
    if (link.inwardIssue) return [{ from: link.inwardIssue.key, to: issue.key, linked: link.inwardIssue }];
    if (link.outwardIssue) return [{ from: issue.key, to: link.outwardIssue.key, linked: link.outwardIssue }];
    return [];
  });
}

/** Pure: the keys that block one of `issues` without being among them, in key order. */
export function jiraMissingReferences(issues) {
  const have = new Set(issues.map((i) => i.key));
  const blockers = issues.flatMap((i) => blockingLinks(i).filter((l) => l.to === i.key).map((l) => l.from));
  return [...new Set(blockers.filter((key) => !have.has(key)))].sort();
}

/**
 * Pure: the open issues plus their blockers — as the second search returned them, else as
 * the link embeds them (status known, epic not).
 */
export function jiraWithBlockers(open, fetched) {
  const have = new Set([...open, ...fetched].map((issue) => issue.key));
  const embedded = new Map(open.flatMap((issue) => blockingLinks(issue).map((link) => [link.linked.key, link.linked])));
  return [...open, ...fetched, ...jiraMissingReferences(open).filter((key) => !have.has(key)).map((key) => embedded.get(key))];
}

/**
 * The status a merged PR moves a ticket to (`Acceptance` by default). The name is known even
 * when the `merged` transition is off: the workflow may still have the status.
 */
const mergedStatus = (tracker) => tracker?.transitions?.merged ?? DEFAULT_TRANSITIONS.merged;

/**
 * Pure: Jira issues as the ticket graph's input. Status category comes from the status's own
 * category, so a project's custom statuses need no mapping. The one exception is the status a
 * merged PR moves a ticket to: Jira files it under "in progress", but the work is on `main`,
 * so the ticket is done here — out of the chart, and no longer holding back what it blocks.
 * Epics (and anything above) become the groups, known from their own issue or from a child
 * naming them as parent; sub-tasks are left out — the chart is about tickets. A link is
 * reported by both of its issues: one edge.
 */
export function jiraTicketData(issues, tracker) {
  const merged = mergedStatus(tracker);
  const statusOf = (issue) => (sameStatus(issue.fields?.status?.name, merged) ? 'done' : (STATUS_BY_CATEGORY[issue.fields?.status?.statusCategory?.key] ?? 'todo'));
  const epics = new Map();
  const tickets = [];
  const edges = new Map();
  for (const issue of issues) {
    const level = hierarchyLevel(issue);
    if (level >= 1) epics.set(issue.key, { key: issue.key, title: issue.fields.summary, status: statusOf(issue) });
    if (level !== 0) continue;
    const parent = issue.fields.parent ?? null;
    if (parent && !epics.has(parent.key)) epics.set(parent.key, { key: parent.key, title: parent.fields?.summary ?? '', status: statusOf(parent) });
    tickets.push({ key: issue.key, title: issue.fields.summary, status: statusOf(issue), epic: parent?.key ?? null });
    for (const { from, to } of blockingLinks(issue)) edges.set(`${from}\n${to}`, { from, to });
  }
  return { tickets, epics: [...epics.values()], edges: [...edges.values()] };
}

/**
 * Pure: the started issues as the catch-up's tickets, `{ key, status }` — the tickets that are
 * not yet in the status a merged PR moves them to. Epics and sub-tasks are left out, as on the
 * chart the catch-up is for.
 */
export function jiraStartedTickets(issues, tracker) {
  const merged = mergedStatus(tracker);
  return issues
    .filter((issue) => hierarchyLevel(issue) === 0 && !sameStatus(issue.fields?.status?.name, merged))
    .map((issue) => ({ key: issue.key, status: issue.fields.status.name }));
}

const changesStatus = (history) => (history.items ?? []).some((item) => (item.fieldId ?? item.field) === 'status');

/**
 * Pure: when the status of an issue last changed, in epoch milliseconds, out of the entries of
 * `GET /issue/<key>/changelog`; `null` for an issue whose status never changed. A status
 * change without a readable time throws: the answer would be a guess.
 */
export function jiraLastStatusChange(histories) {
  const times = histories.filter(changesStatus).map((history) => Date.parse(history.created));
  if (times.some(Number.isNaN)) throw new Error('a status change in the changelog has no readable time');
  return times.length ? Math.max(...times) : null;
}

/**
 * Pure: whether the changelog has entries after the `read` ones, given the page just read.
 * The pages come oldest first, so stopping early would drop the newest status change: only
 * an empty page, `isLast` or a reached `total` ends the read.
 */
export function jiraChangelogContinues(page, read) {
  if (!page?.values?.length || page.isLast === true) return false;
  return typeof page.total !== 'number' || read < page.total;
}

/** Every issue a JQL query matches, page by page. */
async function search(creds, jql, fields) {
  const issues = [];
  let token = null;
  do {
    const page = (await api(creds, 'POST', '/search/jql', jiraSearchBody(jql, token, fields))) ?? {};
    issues.push(...(page.issues ?? []));
    token = page.nextPageToken ?? null;
  } while (token);
  return issues;
}

export const jiraAdapter = {
  /**
   * The project's issues that are not in a done status, plus the issues blocking them (done
   * ones, other projects' ones) in a second search so they come with their epic. A blocker
   * that search does not return is taken as the link embeds it: status known, epic not. The
   * status a merged PR moves a ticket to is settled after the read (`jiraTicketData`), not in
   * the JQL: a query that names a status the Jira site does not have is an error.
   */
  async readTickets({ tracker, note }) {
    const creds = requireJiraCredentials(tracker);
    const open = await search(creds, jiraOpenJql(tracker.project));
    const missing = jiraMissingReferences(open);
    const fetched = [];
    for (let i = 0; i < missing.length; i += SEARCH_PAGE_SIZE) {
      try {
        fetched.push(...(await search(creds, jiraKeysJql(missing.slice(i, i + SEARCH_PAGE_SIZE)))));
      } catch (e) {
        note(`reading the blocking issues failed (${e.message}) — they are drawn without their epic`);
      }
    }
    return jiraTicketData(jiraWithBlockers(open, fetched), tracker);
  },

  /** The tickets of the project in a started status that is not the merged one. */
  async readStartedTickets({ tracker }) {
    const creds = requireJiraCredentials(tracker);
    return jiraStartedTickets(await search(creds, jiraStartedJql(tracker.project), ['status', 'issuetype']), tracker);
  },

  /** When the status of `key` last changed: its whole changelog, page by page. */
  async statusChangedAt({ key, tracker }) {
    const creds = requireJiraCredentials(tracker);
    const histories = [];
    let page = null;
    do {
      page = (await api(creds, 'GET', `/issue/${key}/changelog?startAt=${histories.length}&maxResults=${SEARCH_PAGE_SIZE}`)) ?? {};
      histories.push(...(page.values ?? []));
    } while (jiraChangelogContinues(page, histories.length));
    return jiraLastStatusChange(histories);
  },

  async startTicket({ key, tracker, log, note }) {
    const creds = loadJiraCredentials(tracker);
    if (!isComplete(creds)) {
      note(`Jira credentials unavailable (${CREDENTIALS_HINT}) — assign ${key} to yourself and move it to In Progress`);
      return;
    }
    let me = null;
    try {
      me = (await api(creds, 'GET', '/myself'))?.accountId ?? null;
    } catch (e) {
      note(`Jira unreachable (${e.message}) — assign ${key} to yourself and move it to In Progress`);
      return;
    }
    try {
      await api(creds, 'PUT', `/issue/${key}/assignee`, { accountId: me });
      log(`Jira: ${key} assigned to you`);
    } catch (e) {
      note(`assigning ${key} failed (${e.message}) — assign it to yourself in Jira`);
    }
    let status = null;
    try {
      status = (await api(creds, 'GET', `/issue/${key}?fields=status`))?.fields?.status?.name ?? null;
    } catch {
      status = null;
    }
    if (status !== 'To Do') {
      log(`Jira: ${key} is '${status ?? 'unreachable'}' — leaving its status alone`);
      return;
    }
    let transitionId = null;
    try {
      transitionId = pickTransition(await api(creds, 'GET', `/issue/${key}/transitions`), 'In Progress')?.id ?? null;
    } catch {
      transitionId = null;
    }
    if (!transitionId) {
      note(`${key} has no To Do → In Progress transition — move it yourself`);
      return;
    }
    try {
      await api(creds, 'POST', `/issue/${key}/transitions`, { transition: { id: transitionId } });
      log(`Jira: ${key} → In Progress`);
    } catch (e) {
      note(`transitioning ${key} failed (${e.message}) — move it to In Progress yourself`);
    }
  },

  /** Resolves to whether the ticket moved. */
  async transitionTicket({ key, event, tracker, log, note }) {
    const target = tracker.transitions?.[event] ?? null;
    if (!target) {
      log(`Jira: the '${event}' transition is off — leaving ${key} alone`);
      return false;
    }
    const byHand = `move ${key} to ${target} yourself`;
    const creds = loadJiraCredentials(tracker);
    if (!isComplete(creds)) {
      note(`Jira credentials unavailable (${CREDENTIALS_HINT}) — ${byHand}`);
      return false;
    }
    let status = null;
    try {
      const current = (await api(creds, 'GET', `/issue/${key}?fields=status`))?.fields?.status;
      status = { name: current?.name ?? null, category: current?.statusCategory?.key ?? null };
    } catch (e) {
      note(`reading the status of ${key} failed (${e.message}) — ${byHand}`);
      return false;
    }
    const standing = ticketStanding({ event, targets: tracker.transitions, status });
    if (standing !== 'before') {
      log(`Jira: ${key} is ${standing === 'at' ? `already '${status.name}'` : `'${status.name}', past ${target}`} — leaving its status alone`);
      return false;
    }
    let transition = null;
    try {
      transition = pickTransition(await api(creds, 'GET', `/issue/${key}/transitions`), target);
    } catch (e) {
      note(`reading the transitions of ${key} failed (${e.message}) — ${byHand}`);
      return false;
    }
    if (!transition) {
      note(`${key} has no transition from '${status.name}' to ${target} — ${byHand}`);
      return false;
    }
    try {
      await api(creds, 'POST', `/issue/${key}/transitions`, { transition: { id: transition.id } });
      log(`Jira: ${key} → ${target}`);
      return true;
    } catch (e) {
      note(`transitioning ${key} failed (${e.message}) — ${byHand}`);
      return false;
    }
  },
};
