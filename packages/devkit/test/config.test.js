import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_COMMIT_TYPES,
  DEFAULT_EXTRA_SCOPES,
  loadConfig,
  resolveConfig,
  validateConfig,
} from '../src/core/config.js';

const fixture = fileURLToPath(new URL('./fixtures/workspace/', import.meta.url));

test('an absent block is valid and resolves to defaults with unconfigured sections null', () => {
  assert.deepEqual(validateConfig(undefined), []);
  const c = resolveConfig({}, { rootName: 'shop' });
  assert.equal(c.worktree, null);
  assert.equal(c.testCases, null);
  assert.equal(c.db, null);
  assert.deepEqual(c.tracker, { kind: 'none' });
  assert.deepEqual(c.commits.types, DEFAULT_COMMIT_TYPES);
  assert.deepEqual(c.commits.extraScopes, DEFAULT_EXTRA_SCOPES);
  assert.equal(c.commits.requireSigned, true);
  assert.deepEqual(c.ci, { nodeVersion: '24', baseBranch: 'main', checks: [], affected: { contentOnly: [], adopted: {} } });
});

test('worktree defaults derive from the root name', () => {
  const c = resolveConfig({ worktree: { ports: { api: 3000 } } }, { rootName: 'shop' });
  assert.equal(c.worktree.baseDir, '../shop-worktrees');
  assert.equal(c.worktree.projectName, 'shop');
  assert.equal(c.worktree.maxSlot, 30);
  assert.deepEqual(c.worktree.profiles, { default: [], required: [] });
  assert.equal(c.worktree.ready, null);
});

test('tracker kinds resolve with their defaults', () => {
  assert.deepEqual(resolveConfig({ tracker: { kind: 'github' } }, { rootName: 'x' }).tracker, { kind: 'github', prefix: 'GH' });
  assert.deepEqual(resolveConfig({ tracker: { kind: 'jira', project: 'DAZ' } }, { rootName: 'x' }).tracker, {
    kind: 'jira',
    project: 'DAZ',
    baseUrl: null,
    transitions: { prOpened: 'In Review', merged: 'Acceptance' },
  });
});

test('the trellisly tracker: a valid kind without settings, whose commits need no signature unless the project asks for it', () => {
  const tracker = { kind: 'trellisly' };
  assert.deepEqual(validateConfig({ tracker }), []);
  const signed = (raw) => resolveConfig(raw, { rootName: 'x' }).commits.requireSigned;
  assert.deepEqual(resolveConfig({ tracker }, { rootName: 'x' }).tracker, { kind: 'trellisly' });
  assert.equal(signed({ tracker }), false);
  assert.equal(signed({ tracker, commits: { requireSigned: true } }), true, 'an explicit value wins');
  for (const kind of ['github', 'none']) assert.equal(signed({ tracker: { kind } }), true, `${kind} keeps the default`);
  assert.match(validateConfig({ tracker: { kind: 'trello' } }).join(), /tracker\.kind: expected one of jira \| github \| trellisly \| none/);
});

test('jira transitions: each key defaults on its own, null turns that transition off', () => {
  const transitions = (t) => resolveConfig({ tracker: { kind: 'jira', project: 'DAZ', transitions: t } }, { rootName: 'x' }).tracker.transitions;
  assert.deepEqual(transitions({ prOpened: 'Code Review' }), { prOpened: 'Code Review', merged: 'Acceptance' });
  assert.deepEqual(transitions({ merged: null }), { prOpened: 'In Review', merged: null });
  assert.deepEqual(transitions({ prOpened: null, merged: 'Done' }), { prOpened: null, merged: 'Done' });
  assert.deepEqual(validateConfig({ tracker: { kind: 'jira', project: 'DAZ', transitions: { prOpened: null, merged: 'Done' } } }), []);
});

test('tracker.transitions validation reports a wrong shape, a typo in a key and a non-status value', () => {
  const errorsFor = (transitions) => validateConfig({ tracker: { kind: 'jira', project: 'DAZ', transitions } }).join('\n');
  assert.match(errorsFor('In Review'), /tracker\.transitions: expected an object/);
  assert.match(errorsFor({ prOpen: 'In Review' }), /tracker\.transitions\.prOpen: unknown key \(known: prOpened, merged\)/);
  assert.match(errorsFor({ merged: '' }), /tracker\.transitions\.merged: expected a status name or null/);
  assert.match(errorsFor({ prOpened: false }), /tracker\.transitions\.prOpened: expected a status name or null/);
});

test('design.url: the design system link, null until a project stores one', () => {
  assert.deepEqual(resolveConfig({}, { rootName: 'x' }).design, { url: null });
  assert.deepEqual(resolveConfig({ design: {} }, { rootName: 'x' }).design, { url: null });
  const url = 'https://claude.ai/artifact/abc123';
  assert.deepEqual(validateConfig({ design: { url } }), []);
  assert.deepEqual(resolveConfig({ design: { url } }, { rootName: 'x' }).design, { url });
});

test('design validation reports a wrong shape, a typo in a key and a value that is not a link', () => {
  const errorsFor = (design) => validateConfig({ design }).join('\n');
  assert.match(errorsFor('https://claude.ai/artifact/abc123'), /hassan-devkit\.design: expected an object/);
  assert.match(errorsFor({ link: 'https://claude.ai/artifact/abc123' }), /design\.link: unknown key \(known: url\)/);
  assert.match(errorsFor({ url: 'claude.ai/artifact/abc123' }), /design\.url: expected an http\(s\) URL/);
  assert.match(errorsFor({ url: '' }), /design\.url: expected an http\(s\) URL/);
  assert.match(errorsFor({ url: null }), /design\.url: expected an http\(s\) URL/);
});

test('validation reports typos, wrong types and cross-field rules with paths', () => {
  const errors = validateConfig({
    worktrees: {},
    worktree: { ports: { api: 'abc' }, profiles: { default: ['web'], required: ['api'] }, seeds: { scripts: ['seed:x'] } },
    tracker: { kind: 'jira', project: 'daz' },
    commits: { types: [] },
    ci: { checks: [{ name: 'x', paths: ['('], run: '' }] },
  });
  const joined = errors.join('\n');
  assert.match(joined, /hassan-devkit\.worktrees: unknown key/);
  assert.match(joined, /worktree\.ports: expected an object of port numbers/);
  assert.match(joined, /profiles\.default: must include required profile "api"/);
  assert.match(joined, /seeds\.service: required when seeds\.scripts is set/);
  assert.match(joined, /tracker\.project: expected a Jira project key/);
  assert.match(joined, /commits\.types: expected a non-empty array/);
  assert.match(joined, /checks\[0\]\.paths: invalid regex/);
  assert.match(joined, /checks\[0\]\.run: expected a shell command/);
});

test('validation accepts the documented car-rental shape', () => {
  assert.deepEqual(
    validateConfig({
      worktree: {
        baseDir: '../de-autozaak-worktrees',
        maxSlot: 30,
        projectName: 'de-autozaak',
        ports: { api: 3000, db: 5432, minioConsole: 9001 },
        profiles: { default: ['api'], required: ['api'] },
        seeds: { service: 'backend', scripts: ['seed:admin-user'] },
        ready: { url: 'http://localhost:${DEVKIT_PORT_API}/api-json', timeoutSeconds: 600 },
        env: { API_SPEC_URL: 'http://localhost:${DEVKIT_PORT_API}/api-json' },
      },
      tracker: { kind: 'jira', project: 'DAZ', baseUrl: 'https://inventorie.atlassian.net' },
      commits: { docsUrl: 'https://example.test/git' },
      ci: { checks: [{ name: 'translations', paths: ['^libs/i18n/'], run: 'pnpm exec nx run-many -t check-translations' }], affected: { contentOnly: ['libs/i18n/src/**/*.json'], adopted: { 'scripts/*.mjs': 'daz-i18n' } } },
      testCases: { dir: 'docs/testing', languages: ['en', 'nl'] },
      db: { service: 'db', user: 'postgres', name: 'de_autozaak' },
      docker: { preUp: null },
    }),
    [],
  );
});

test('loadConfig reads the fixture repo and sanitizes the scoped root name', () => {
  const loaded = loadConfig({ root: fixture });
  assert.deepEqual(loaded.errors, []);
  assert.equal(loaded.rootName, 'shop-monorepo');
  assert.equal(loaded.config.tracker.project, 'ACM');
  assert.equal(loaded.config.worktree.baseDir, '../shop-monorepo-worktrees');
  assert.equal(loaded.config.worktree.seeds.service, 'backend');
});
