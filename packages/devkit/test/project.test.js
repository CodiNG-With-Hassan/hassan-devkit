import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { projectCheck, projectRename } from '../src/commands/project.js';
import { TEMPLATE_VALUES, findPlaceholders, madeFromTemplate, renameText } from '../src/core/placeholders.js';
import { derivePorts, projectValues } from '../src/core/project-values.js';

const quiet = () => {};
const values = (over = {}) => projectValues({ name: 'Field Notes', maxSlot: 30, ...over });
const rename = (path, text, over) => renameText(path, text, values(over)).text;

const PACKAGE_JSON = {
  name: 'template-monorepo',
  'hassan-devkit': {
    worktree: { baseDir: '../template-worktrees', projectName: 'template', ports: { ...TEMPLATE_VALUES.ports } },
    tracker: { kind: 'github', prefix: 'TPL' },
    ci: { affected: { adopted: { 'scripts/**/*.mjs': 'tpl-i18n' } } },
    testCases: { title: 'Template' },
    db: { service: 'db', user: 'postgres', name: 'template' },
  },
};

/** A small repository in the template's shape: git only, nothing installed. */
function repository(files) {
  const root = mkdtempSync(join(tmpdir(), 'devkit-project-'));
  execFileSync('git', ['init', '-q'], { cwd: root });
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

const template = () =>
  repository({
    'package.json': `${JSON.stringify(PACKAGE_JSON, null, 2)}\n`,
    'template.code-workspace': '{}\n',
    '.env.dist': 'DB_PORT=5432\nDB_NAME=template\nCOMPOSE_PROJECT_NAME=template\nDEVKIT_PORT_API=3000\n',
    'apps/api/src/main.ts': "    .setTitle('Template API')\n",
    'docs/WORKTREES.md': 'pnpm worktree:create TPL-12-Short-Title\n(`tpl-12-short-title_pgdata`)\n',
    '.gitignore': 'dist/\n',
    'dist/out.md': 'TPL-1\n',
  });

test('projectValues: everything follows from the name, and each value can be given', () => {
  const derived = values();
  assert.deepEqual({ ...derived, ports: null }, { name: 'Field Notes', slug: 'field-notes', database: 'field_notes', prefix: 'FN', ports: null });
  assert.deepEqual(derived.ports, derivePorts('field-notes', 30), 'the same name gives the same ports');
  assert.equal(values({ name: 'Harbor' }).prefix, 'HAR');
  assert.equal(values({ name: "Jan's Café" }).slug, 'jans-cafe');
  const given = values({ slug: 'notes', prefix: 'nts', ports: 'api=13400' });
  assert.deepEqual([given.slug, given.database, given.prefix, given.ports.api], ['notes', 'notes', 'NTS', 13400]);
  assert.equal(given.ports.db, derivePorts('notes', 30).db, 'a port that is not named is derived');
});

test('projectValues: refuses what the files cannot hold and what is still a placeholder', () => {
  const refused = [
    [{ name: undefined }, /--name is required/],
    [{ name: 'A "quoted" name' }, /holds a character/],
    [{ name: '東京' }, /pass --slug/],
    [{ slug: 'Field_Notes' }, /--slug/],
    [{ name: 'Template Shop' }, /"template"/],
    [{ name: 'My TPL' }, /"TPL"/],
    [{ slug: 'my-tpl' }, /"TPL"/],
    [{ name: 'The Paper Lab' }, /pass another --prefix/],
    [{ name: '3D Shop' }, /not a ticket prefix/],
    [{ ports: 'api' }, /is not <name>=<port>/],
    [{ ports: 'web=4400' }, /unknown port "web"/],
    [{ ports: 'api=4200' }, /one of the template's own ports/],
    [{ ports: 'api=7000,db=7010' }, /meet in another slot/],
    [{ ports: 'api=65500' }, /leaves no room/],
  ];
  for (const [over, message] of refused) assert.throws(() => values(over), message);
});

test('derivePorts: one offset for all, and no slot meets a slot of the template', () => {
  const base = Object.values(TEMPLATE_VALUES.ports);
  for (const slug of ['a', 'field-notes', 'acme-rentals', 'harbor', 'x1', 'jans-cafe']) {
    const ports = Object.values(derivePorts(slug, 30));
    assert.equal(new Set(ports.map((port, i) => port - base[i])).size, 1);
    for (const port of ports) for (const other of base) assert.ok((port - other) % 10 !== 0 || Math.abs(port - other) > 300, `${port} meets ${other}`);
  }
});

test('renameText: a value is written the way its file needs it', () => {
  const name = { name: "Jan's Bar & Co" };
  assert.equal(rename('apps/api/src/main.ts', "x('Template API')", name), "x('Jan\\'s Bar & Co API')");
  assert.equal(rename('libs/api-client/src/generated/a.ts', ' * Template API\n', name), " * Jan's Bar & Co API\n", 'a comment needs no escape');
  assert.equal(rename('apps/web-admin/src/index.html', '<title>Template admin</title>', name), "<title>Jan's Bar &amp; Co admin</title>");
  assert.equal(rename('docker/pgadmin/servers.json', '"Name": "Template", "MaintenanceDB": "template"', name), '"Name": "Jan\'s Bar & Co", "MaintenanceDB": "jans_bar_co"');
});

test('renameText: only the host side of a port moves', () => {
  const compose = "  - '${DEVKIT_PORT_API:-3000}:3000'\n  - PORT=3000\n  - API_PROXY_TARGET=http://backend:3000\n  - SSR_SELF_ORIGIN=http://localhost:4200\n";
  assert.equal(rename('docker/docker-compose.dev.yml', compose, { ports: 'api=7000' }), compose.replace(':-3000}', ':-7000}'));
  assert.equal(rename('.env.dist', 'DB_PORT=5432\nDEVKIT_PORT_DB=5432\n', { ports: 'db=7000' }), 'DB_PORT=5432\nDEVKIT_PORT_DB=7000\n');
  assert.deepEqual(findPlaceholders('apps/web-admin/angular.json', '"port": 4201'), [], "a dev server's own port is not a placeholder");
});

test('renameText: the wordmark drawing grows with the name, and prose about the template goes', () => {
  const logo = '<svg viewBox="0 0 200 48">\n  <text>\n    TEMPLATE\n  </text>\n</svg>\n';
  assert.equal(rename('libs/web-ui/src/components/logo/logo.html', logo), logo.replace('200', '260').replace('TEMPLATE', 'FIELD NOTES'));
  const readme = '# Template\n\n## Start\n\nx\n\n## Maintaining the template\n\nTickets are `TPL-<n>`.\n\n## Backend\n\ny\n';
  assert.equal(rename('README.md', readme), '# Field Notes\n\n## Start\n\nx\n\n## Backend\n\ny\n');
});

test('findPlaceholders: the word template in its other meanings is left alone', () => {
  for (const text of ["templateUrl: './app.html'", '<ng-template #item>', 'Keep templates simple', '"strictTemplates": true', 'my-tpl-i18nx']) {
    assert.deepEqual(findPlaceholders('apps/web-admin/src/app/app.ts', text), []);
  }
});

test('madeFromTemplate: also once renamed, never for a repository that shares some ports', () => {
  assert.ok(madeFromTemplate(PACKAGE_JSON));
  assert.ok(madeFromTemplate({ name: 'x', 'hassan-devkit': { worktree: { ports: values().ports } } }));
  assert.ok(madeFromTemplate({ name: 'x', 'hassan-devkit': { worktree: { projectName: 'x', ports: {} }, tracker: { kind: 'github', prefix: 'TPL' } } }), 'renamed by hand, halfway');
  assert.ok(!madeFromTemplate({ name: 'x', 'hassan-devkit': { worktree: { ports: { api: 3000, db: 5432, web: 4200, admin: 4201, pgadmin: 5050 } } } }));
  assert.ok(!madeFromTemplate({}));
});

test('project:rename then project:check: every place is named, renamed once, and a second run changes nothing', async () => {
  const root = template();
  const lines = [];
  assert.throws(() => projectCheck({ root, log: (line) => lines.push(line) }), /19 placeholder\(s\) of the template left/);
  assert.ok(lines.some((line) => line.includes('docs/WORKTREES.md:1  ticket prefix: TPL-')), lines.join('\n'));
  assert.ok(lines.some((line) => line.includes('template.code-workspace  workspace file')), 'a file name has no line');
  assert.ok(!lines.some((line) => line.includes('dist/')), 'an ignored file is not the project');

  const before = readFileSync(join(root, 'package.json'), 'utf8');
  const dry = await projectRename({ root, name: 'Field Notes', dryRun: true, log: quiet });
  assert.ok(dry.files.length > 0);
  assert.equal(readFileSync(join(root, 'package.json'), 'utf8'), before, 'a dry run writes nothing');
  assert.ok(existsSync(join(root, 'template.code-workspace')));

  const formatted = [];
  await projectRename({ root, name: 'Field Notes', log: quiet, formatChanged: async (_, paths) => formatted.push(...paths) });
  assert.deepEqual(formatted.sort(), ['.env.dist', 'apps/api/src/main.ts', 'docs/WORKTREES.md', 'package.json']);
  assert.deepEqual(projectCheck({ root, log: quiet }), []);
  assert.ok(existsSync(join(root, 'field-notes.code-workspace')) && !existsSync(join(root, 'template.code-workspace')));
  const { name, 'hassan-devkit': block } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  assert.equal(name, 'field-notes-monorepo');
  assert.deepEqual(block, {
    worktree: { baseDir: '../field-notes-worktrees', projectName: 'field-notes', ports: values().ports },
    tracker: { kind: 'github', prefix: 'FN' },
    ci: { affected: { adopted: { 'scripts/**/*.mjs': 'fn-i18n' } } },
    testCases: { title: 'Field Notes' },
    db: { service: 'db', user: 'postgres', name: 'field_notes' },
  });
  assert.equal(readFileSync(join(root, 'docs/WORKTREES.md'), 'utf8'), 'pnpm worktree:create FN-12-Short-Title\n(`fn-12-short-title_pgdata`)\n');

  const again = await projectRename({ root, name: 'Field Notes', log: quiet, formatChanged: () => assert.fail('nothing to format') });
  assert.deepEqual([again.files, again.move], [[], null]);
});

test('a repository that was not made from the template has nothing to check or rename', async () => {
  const root = repository({ 'package.json': '{ "name": "tools" }\n', 'README.md': '# Template\n\nTPL-1, tpl-i18n\n' });
  assert.deepEqual(projectCheck({ root, log: quiet }), []);
  assert.deepEqual((await projectRename({ root, name: 'Field Notes', log: quiet })).files, []);
  assert.equal(readFileSync(join(root, 'README.md'), 'utf8'), '# Template\n\nTPL-1, tpl-i18n\n');
});
