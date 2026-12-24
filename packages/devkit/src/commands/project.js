import { existsSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_MAX_SLOT, ENV_DIST_FILE, ENV_FILE, loadConfig } from '../core/config.js';
import { formatFiles } from '../core/format-file.js';
import { madeFromTemplate, placeholdersIn, planRename } from '../core/placeholders.js';
import { projectValues } from '../core/project-values.js';
import { exitOnFailure } from '../util/run.js';

/**
 * `project:rename` and `project:check` — a repository made from the template gets its own names
 * with one command, and a second one proves that none of the template's is left. Both read the
 * list in core/placeholders.js. No prompts: a script or a CI job runs them as well as a person.
 */

/** A multi-line place on one line, short enough to scan. */
function oneLine(text) {
  const flat = text.trim().replace(/\s+/g, ' ');
  return flat.length > 80 ? `${flat.slice(0, 79)}…` : flat;
}

/** The new names change line lengths, so the changed files go through the project's own Prettier. */
async function format(root, paths, log) {
  try {
    const failed = (await formatFiles(root, paths)).filter((result) => result.status === 'failed');
    if (failed.length === 0) return;
    log(`  note: could not format ${failed.map((result) => result.file).join(', ')} — run \`pnpm format\` after \`pnpm install\``);
  } catch {
    log('  note: the changed files are not formatted, the project\'s Prettier is not installed yet — run `pnpm format` after `pnpm install`');
  }
}

export async function projectRename({ name, slug, prefix, ports, dryRun = false, cwd = process.cwd(), root: explicitRoot, log = console.log, formatChanged = format } = {}) {
  const { root, pkg, raw } = loadConfig({ cwd, root: explicitRoot });
  const values = projectValues({ name, slug, prefix, ports, maxSlot: raw.worktree?.maxSlot ?? DEFAULT_MAX_SLOT });
  if (!madeFromTemplate(pkg)) {
    log('This repository was not made from the template: nothing to rename.');
    return { values, files: [], move: null };
  }
  const { files, move } = planRename(root, values);
  if (files.length === 0 && !move) {
    log('No placeholder is left: nothing to rename.');
    return { values, files, move };
  }

  log(`hassan-devkit project:rename → ${root}${dryRun ? '  (dry run)' : ''}`);
  log(`  name ${values.name}, slug ${values.slug}, database ${values.database}, ticket prefix ${values.prefix}`);
  log(`  host ports ${Object.entries(values.ports).map(([port, value]) => `${port}=${value}`).join(',')}\n`);
  for (const file of files) {
    if (dryRun) for (const change of file.changes) log(`  ${file.path}:${change.line}  ${oneLine(change.found)} → ${oneLine(change.becomes) || '(removed)'}`);
    else {
      writeFileSync(join(root, file.path), file.text);
      log(`  updated  ${file.path} (${file.changes.length})`);
    }
  }
  if (move) {
    if (!dryRun) renameSync(join(root, move.from), join(root, move.to));
    log(`  ${dryRun ? '' : 'renamed  '}${move.from} → ${move.to}`);
  }
  if (dryRun) return { values, files, move };

  await formatChanged(root, files.map((file) => file.path), log);
  if (existsSync(join(root, ENV_FILE))) log(`  note: ${ENV_FILE} is this checkout's own and still holds the template's values — bring it in line with ${ENV_DIST_FILE}`);
  log('\nNext: `pnpm install`, then `hassan-devkit project:check`. Stage the rename (`git add --all`) before `hassan-devkit ci:check`: the API contract check compares with the index.');
  return { values, files, move };
}

export function projectCheck({ cwd = process.cwd(), root: explicitRoot, log = console.log } = {}) {
  const { root, pkg } = loadConfig({ cwd, root: explicitRoot });
  if (!madeFromTemplate(pkg)) {
    log('This repository was not made from the template: no placeholders to look for.');
    return [];
  }
  const left = placeholdersIn(root);
  for (const { path, line, what, found } of left) log(`  ${path}${line === null ? '' : `:${line}`}  ${what}: ${oneLine(found)}`);
  if (left.length > 0) throw new Error(`${left.length} placeholder(s) of the template left — run \`hassan-devkit project:rename --name <Name>\``);
  log('No placeholder of the template is left.');
  return left;
}

export function registerProject(cli) {
  cli
    .command('project:rename', "Give a repository made from the template its own names: rewrites every placeholder (idempotent, no prompts)")
    .option('--name <name>', 'The project name as people write it, e.g. "Field Notes" (required)')
    .option('--slug <slug>', 'Packages, compose project, images, folders and, with underscores, the database (default: from the name)')
    .option('--prefix <prefix>', 'Ticket prefix, also the name of the i18n package (default: from the name)')
    .option('--ports <ports>', 'Base host ports as api=3400,db=5832; a port left out is derived from the name')
    .option('--dry-run', 'Print what would change without writing')
    .action((opts) => exitOnFailure(projectRename({ name: opts.name, slug: opts.slug, prefix: opts.prefix, ports: opts.ports, dryRun: Boolean(opts.dryRun) })));

  cli
    .command('project:check', "Exit 1 while a placeholder of the template is left, naming each place; exit 0 in a repository that was not made from it")
    .action(() => exitOnFailure(Promise.resolve().then(() => projectCheck())));
}
