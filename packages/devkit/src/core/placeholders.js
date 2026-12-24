import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CONFIG_KEY } from './config.js';
import { escapeRe, toEnvKey } from './derive.js';
import { globToRegExp } from './format-file.js';
import { git } from './git.js';

/**
 * The placeholders of `hassan-devkit-template` and every place they occur: the one list that
 * `project:rename` rewrites and `project:check` looks for. A change to the template that adds a
 * placeholder somewhere new adds its place here.
 */

/** What the template calls itself. A project's own values have the same shape (core/project-values.js). */
export const TEMPLATE_VALUES = {
  name: 'Template',
  slug: 'template',
  database: 'template',
  prefix: 'TPL',
  ports: { api: 3000, db: 5432, customer: 4200, admin: 4201, pgadmin: 5050 },
};

export const PORT_NAMES = Object.keys(TEMPLATE_VALUES.ports);

/** Every value a place can hold, by the token that stands for it in `PLACES`. */
function tokens({ name, slug, database, prefix, ports }) {
  return {
    name,
    NAME: name.toUpperCase(),
    slug,
    database,
    KEY: prefix,
    key: prefix.toLowerCase(),
    ...Object.fromEntries(Object.entries(ports).map(([port, value]) => [`port.${port}`, String(value)])),
  };
}

const fill = (text, values, encode = (value) => value) => text.replace(/\{([A-Za-z.]+)\}/g, (token, key) => (key in values ? encode(values[key]) : token));

/** A README section from its heading up to the next one. */
const section = (heading) => new RegExp(`^## ${heading}\\n[\\s\\S]*?(?=^## )`, 'gm');

const CLAUDE_MD = '.claude/CLAUDE.md';
const WORKTREES_MD = 'docs/WORKTREES.md';
const START_PAGES = 'apps/*/public/assets/i18n/home/*.json';
/** Also the one placeholder that is a file name. */
const WORKSPACE_FILE = '{slug}.code-workspace';
const TEST_CASES = 'docs/testing/tc-data-*.ts';
const API_TITLE = ['apps/api/src/main.ts', 'libs/api-client/src/generated/**', 'libs/api-types/spec/openapi.json'];

/**
 * One entry per kind of place. `text` is the text around the value, with its token: filled with
 * the template's values it is what is looked for, filled with the project's what replaces it.
 * `from` is for the places where more than the value changes, such as a sentence that calls the
 * repository a template: a text, or a global RegExp whose groups `text` takes as `$1`. `in` holds
 * the globs of the files to look in; without it the text is unmistakable and every file counts.
 * Where two entries match the same text the first one wins, so the longer text comes first.
 *
 * Left out on purpose, because they are not placeholders: a port inside the compose network, a
 * dev server's own port, and `template` as Angular or the devkit's workflow use the word. The
 * template's rule in renovate.json is a repository setting, which `project-setup` handles.
 */
const PLACES = [
  // Prose that describes the repository as a template.
  {
    what: 'template prose',
    in: 'README.md',
    from: /The starting point of a new client web project: (a NestJS API, [\s\S]*?hassan-devkit\))\. Click \*\*Use\nthis template\*\*, clone the new repository, and it runs:/g,
    text: '{name}: $1.\nIn a fresh clone:',
  },
  { what: 'template prose', in: 'README.md', from: /^Every name in it is a placeholder: [\s\S]*?\n\n/gm, text: '' },
  { what: 'template prose', in: 'README.md', from: section('Starting a project from the template'), text: '' },
  { what: 'template prose', in: 'README.md', from: section('Maintaining the template'), text: '' },
  {
    what: 'template prose',
    in: CLAUDE_MD,
    from: /This is the starting point of a new project, not a product: [\s\S]*? prove the shell renders\. Nx package-based pnpm\nworkspace: /g,
    text: '{name} is an Nx package-based pnpm workspace:\n',
  },
  {
    what: 'host ports',
    in: CLAUDE_MD,
    from: '- Host ports are placeholders (API {port.api}, web-customer {port.customer}, web-admin {port.admin}, Postgres {port.db}, pgAdmin\n  {port.pgadmin}; slot n adds n × 10). A real project moves them clear of the other projects on the machine.',
    text: '- Host ports of slot 0: API {port.api}, web-customer {port.customer}, web-admin {port.admin}, Postgres {port.db}, pgAdmin\n  {port.pgadmin}; slot n adds n × 10.',
  },
  {
    what: 'template prose',
    in: WORKTREES_MD,
    from: /The base ports below are the template's placeholders;\n[\s\S]*? and this table\)\./g,
    text: 'The base ports below are `worktree.ports` in\nthe root `package.json`; the fallbacks in the compose file, the `.env.dist` block and this table\nrepeat them.',
  },
  { what: 'template prose', in: 'libs/theme/**', from: 'The template has no brand', text: 'The project has no brand yet' },
  { what: 'template prose', in: API_TITLE, from: 'The API of the template project', text: 'The API of {name}' },
  ...['API', 'app', 'site'].map((part) => ({ what: 'template prose', in: ['apps/*/README.md', 'apps/*/src/index.html', START_PAGES], from: `${part} of the template`, text: `${part} of {name}` })),
  ...['medewerkersapp', 'klantensite'].map((part) => ({ what: 'template prose', in: START_PAGES, from: `${part} van de template`, text: `${part} van {name}` })),
  { what: 'template prose', in: ['libs/theme/src/*.ts', 'apps/*/src/app/app.config.ts'], from: 'templatePreset', text: 'brandPreset' },

  // The name, as people write it.
  { what: 'project name', in: CLAUDE_MD, text: '# {name} Monorepo' },
  { what: 'project name', in: 'README.md', text: '# {name}\n' },
  { what: 'project name', in: 'apps/*/README.md', text: '# {name} — ' },
  { what: 'project name', in: API_TITLE, text: '{name} API' },
  { what: 'project name', in: 'apps/*/src/index.html', text: '<title>{name}' },
  ...['"{name}"', '"{name} admin"', '"{name}-beheer"'].map((text) => ({ what: 'project name', in: [START_PAGES, TEST_CASES, 'docker/pgadmin/servers.json', 'package.json'], text })),
  { what: 'project name', in: 'libs/web-ui/src/components/logo/logo.ts', text: "'aria-label': '{name}'" },
  { what: 'project name', in: 'libs/web-ui/src/components/logo/logo.ts', text: '"{NAME}" wordmark' },
  // The drawing is as wide as the wordmark: 20 units a letter after the 40 of the mark.
  {
    what: 'project name',
    in: 'libs/web-ui/src/components/logo/logo.html',
    from: /viewBox="0 0 200 48"([\s\S]*?>\s*)TEMPLATE(?=\s*<)/g,
    text: 'viewBox="0 0 {logoWidth} 48"$1{NAME}',
  },
  { what: 'project name', in: 'libs/web-ui/src/components/logo/logo.html', text: '{NAME}' },

  // The slug: packages, compose project, images, folders.
  { what: 'package name', text: '{slug}-monorepo' },
  { what: 'worktree folder', text: '{slug}-worktrees' },
  { what: 'image name', text: '{slug}-dev-' },
  { what: 'workspace file', text: WORKSPACE_FILE },
  { what: 'compose project', in: 'package.json', text: '"projectName": "{slug}"' },
  { what: 'compose project', in: 'docker/**', text: 'COMPOSE_PROJECT_NAME:-{slug}}' },
  { what: 'compose project', in: 'libs/api-types/scripts/*.mjs', text: "COMPOSE_PROJECT_NAME || '{slug}'" },
  { what: 'compose project', in: '.env.dist', text: 'COMPOSE_PROJECT_NAME={slug}' },
  { what: 'repository folder', in: 'README.md', text: '```\n{slug}/\n' },

  // The database.
  { what: 'database', in: 'package.json', text: '"name": "{database}"' },
  { what: 'database', in: '.env.dist', text: 'DB_NAME={database}' },
  { what: 'database', in: 'docker/pgadmin/servers.json', text: '"MaintenanceDB": "{database}"' },

  // The ticket prefix and the package named after it (the lockfile names it too).
  { what: 'i18n package', text: '{key}-i18n' },
  { what: 'ticket prefix', in: 'package.json', text: '"prefix": "{KEY}"' },
  { what: 'ticket prefix', text: '{KEY}-' },
  { what: 'ticket prefix', in: WORKTREES_MD, text: '{key}-12-short-title' },

  // The host ports, and only the host side of them.
  ...PORT_NAMES.flatMap((port) => [
    { what: 'host port', in: 'package.json', text: `"${port}": {port.${port}}` },
    { what: 'host port', in: 'docker/**', text: `DEVKIT_PORT_${toEnvKey(port)}:-{port.${port}}}` },
    { what: 'host port', in: '.env.dist', text: `DEVKIT_PORT_${toEnvKey(port)}={port.${port}}` },
    { what: 'host port', in: ['.env.dist', 'README.md'], text: `localhost:{port.${port}}` },
    { what: 'host port', in: WORKTREES_MD, text: `| {port.${port}}   | {port.${port}} + 10N |` },
  ]),
  { what: 'host port', in: ['.claude/rules/api-contract.md', 'libs/api-types/README.md', 'libs/api-types/scripts/*.mjs'], text: 'localhost:{port.api}/api-json' },
  { what: 'host port', in: 'apps/*/proxy.conf.mjs', text: "'http://localhost:{port.api}'" },
  { what: 'host port', in: 'apps/*/proxy.conf.mjs', text: 'defaults to {port.api}.' },
];

const TEMPLATE_TOKENS = tokens(TEMPLATE_VALUES);

/** The text as a RegExp that does not match inside a longer word or number. */
function literal(text) {
  const start = /^[A-Za-z0-9]/.test(text) ? '(?<![A-Za-z0-9])' : '';
  const end = /[A-Za-z0-9]$/.test(text) ? '(?![A-Za-z0-9])' : '';
  return new RegExp(`${start}${escapeRe(text)}${end}`, 'g');
}

const MATCHERS = PLACES.map((place) => {
  const from = place.from ?? place.text;
  return {
    ...place,
    pattern: from instanceof RegExp ? from : literal(fill(from, TEMPLATE_TOKENS)),
    globs: place.in === undefined ? null : [place.in].flat().map(globToRegExp),
  };
});

/** Pure: the placeholders left in one file, in reading order, as `{ what, line, found, index, place, groups }`. */
export function findPlaceholders(path, text) {
  const matches = [];
  for (const place of MATCHERS) {
    if (place.globs && !place.globs.some((glob) => glob.test(path))) continue;
    for (const match of text.matchAll(place.pattern)) {
      const end = match.index + match[0].length;
      if (matches.some((other) => match.index < other.index + other.found.length && other.index < end)) continue;
      matches.push({ what: place.what, line: text.slice(0, match.index).split('\n').length, found: match[0], index: match.index, place, groups: match.slice(1) });
    }
  }
  return matches.sort((a, b) => a.index - b.index);
}

/** A value as the file at `path` writes it: only a name can hold a character that needs it. */
function encoder(path, text, index) {
  if (/\.json$/.test(path)) return (value) => JSON.stringify(value).slice(1, -1);
  if (/\.html$/.test(path)) return (value) => value.replace(/&/g, '&amp;');
  const lineStart = text.lastIndexOf('\n', index - 1) + 1;
  const inComment = /^\s*(\*|\/\/|\/\*)/.test(text.slice(lineStart));
  if (/\.(ts|mjs|js)$/.test(path) && !inComment) return (value) => value.replace(/'/g, "\\'");
  return (value) => value;
}

/** Pure: `text` with every placeholder replaced by the project's value, and what was replaced. */
export function renameText(path, text, values) {
  const own = { ...tokens(values), logoWidth: String(40 + 20 * values.name.length) };
  let next = '';
  let at = 0;
  const changes = findPlaceholders(path, text).map(({ what, line, found, index, place, groups }) => {
    const becomes = fill(place.text, own, encoder(path, text, index)).replace(/\$(\d)/g, (_, n) => groups[n - 1]);
    next += text.slice(at, index) + becomes;
    at = index + found.length;
    return { what, line, found, becomes };
  });
  return { text: next + text.slice(at), changes };
}

/**
 * Pure: was this repository made from the template? By what its root package.json says: one of the
 * names the template gives itself, or the template's own set of host ports, which a rename leaves
 * in place. A repository that only shares a port or a word with the template has no placeholders.
 */
export function madeFromTemplate(pkg) {
  const { worktree, tracker, db } = pkg?.[CONFIG_KEY] ?? {};
  const { slug, database, prefix } = TEMPLATE_VALUES;
  return (
    pkg?.name === `${slug}-monorepo` ||
    worktree?.projectName === slug ||
    worktree?.baseDir === `../${slug}-worktrees` ||
    tracker?.prefix === prefix ||
    db?.name === database ||
    PORT_NAMES.every((port) => port in (worktree?.ports ?? {}))
  );
}

/** Tracked files and new ones git does not ignore, as `{ path, text }`; a binary file is skipped. */
function projectFiles(root) {
  const paths = git(root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']).split('\0').filter(Boolean);
  return [...new Set(paths)]
    .filter((path) => existsSync(join(root, path)))
    .map((path) => ({ path, text: readFileSync(join(root, path), 'utf8') }))
    .filter(({ text }) => !text.includes('\0'));
}

/** The editor workspace file while it has the template's name, else null. */
function workspaceFile(root) {
  const file = fill(WORKSPACE_FILE, TEMPLATE_TOKENS);
  return existsSync(join(root, file)) ? file : null;
}

/** Every placeholder left in the repository: `{ path, what, line, found }`; a file name has no `line`. */
export function placeholdersIn(root) {
  const file = workspaceFile(root);
  return [
    ...projectFiles(root).flatMap(({ path, text }) => findPlaceholders(path, text).map(({ what, line, found }) => ({ path, what, line, found }))),
    ...(file ? [{ path: file, what: 'workspace file', line: null, found: file }] : []),
  ];
}

/** What a rename would write: `files` as `{ path, text, changes }`, `move` as `{ from, to }` or null. */
export function planRename(root, values) {
  const files = projectFiles(root)
    .map(({ path, text }) => ({ path, ...renameText(path, text, values) }))
    .filter(({ changes }) => changes.length > 0);
  const from = workspaceFile(root);
  return { files, move: from ? { from, to: fill(WORKSPACE_FILE, tokens(values)) } : null };
}
