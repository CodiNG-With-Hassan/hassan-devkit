import { sanitizeName } from './derive.js';
import { PORT_NAMES, TEMPLATE_VALUES } from './placeholders.js';

/** The values a project puts in the template's places, derived from its name (`project:rename`). */

/** Slot n adds n × 10, so two base ports meet when they are a multiple of 10 apart within the slots. */
const portsMeet = (a, b, maxSlot) => (a - b) % 10 === 0 && Math.abs(a - b) <= maxSlot * 10;

/** Browsers refuse to open these (the X11 and SIP ports), so no base port lands on one. */
const BLOCKED_BY_BROWSERS = [5060, 5061, 6000];

/**
 * Pure: the template's ports moved by one offset that follows from the slug, so the same name
 * always gives the same ports. No slot of theirs meets a slot of the template's, and they keep
 * the four digits the tables in the docs are laid out for.
 */
export function derivePorts(slug, maxSlot) {
  const base = Object.values(TEMPLATE_VALUES.ports);
  const offsets = [];
  for (let offset = 100; Math.max(...base) + offset < 10000; offset += 100) {
    const moved = base.map((port) => port + offset);
    if (moved.some((port) => BLOCKED_BY_BROWSERS.includes(port) || base.some((other) => portsMeet(port, other, maxSlot)))) continue;
    offsets.push(offset);
  }
  if (offsets.length === 0) throw new Error(`no set of host ports is clear of the template's with maxSlot ${maxSlot} — pass --ports`);
  let hash = 0;
  for (const char of slug) hash = (hash * 31 + char.codePointAt(0)) >>> 0;
  const offset = offsets[hash % offsets.length];
  return Object.fromEntries(Object.entries(TEMPLATE_VALUES.ports).map(([name, port]) => [name, port + offset]));
}

/** Pure: `api=3400,db=5832` as an object; a port that is not named keeps its derived value. */
export function parsePorts(text) {
  const ports = {};
  for (const pair of String(text).split(',')) {
    const [, name, value] = /^\s*([a-z]+)=([0-9]+)\s*$/i.exec(pair) ?? [];
    if (!name) throw new Error(`--ports: "${pair.trim()}" is not <name>=<port> (example: --ports api=3400,db=5832)`);
    if (!PORT_NAMES.includes(name)) throw new Error(`--ports: unknown port "${name}" (known: ${PORT_NAMES.join(', ')})`);
    ports[name] = Number(value);
  }
  return ports;
}

/** `Field Notes` → `FN`, `Harbor` → `HAR`. */
function derivePrefix(slug) {
  const words = slug.split('-');
  return (words.length > 1 ? words.map((word) => word[0]).join('') : slug.slice(0, 3)).toUpperCase();
}

/**
 * Pure: the project's values from its name, each one overridable. Throws on a value the files
 * cannot hold, and on one that is still the template's: the check could not tell it was renamed.
 */
export function projectValues({ name: rawName, slug: rawSlug, prefix: rawPrefix, ports: rawPorts, maxSlot }) {
  const name = String(rawName ?? '').trim().replace(/\s+/g, ' ');
  if (!name) throw new Error('--name is required: the project name as people write it (example: --name "Field Notes")');
  if (!/^[\p{L}\p{N}][\p{L}\p{M}\p{N} &'’.,+!():-]*$/u.test(name)) throw new Error(`--name: "${name}" holds a character that the files it is written to cannot take (letters, digits, spaces and & ' . , + ! ( ) : - are fine)`);

  const ascii = name.normalize('NFKD').replace(/\p{M}/gu, '').replace(/['’]/g, '');
  if (rawSlug === undefined && !/[a-z0-9]/i.test(ascii)) throw new Error(`no slug follows from "${name}" — pass --slug`);
  const slug = String(rawSlug ?? sanitizeName(ascii));
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) throw new Error(`--slug: "${slug}" is not lower-case letters and digits with single hyphens`);
  if ([name, slug].some((value) => /\b(template|tpl)\b/i.test(value))) throw new Error('the name and the slug cannot hold the word "template" or "TPL": they are the placeholders');

  const prefix = String(rawPrefix ?? derivePrefix(slug)).toUpperCase();
  if (!/^[A-Z][A-Z0-9]*$/.test(prefix)) throw new Error(`"${prefix}" is not a ticket prefix (letters and digits, a letter first) — pass --prefix`);
  if (prefix === TEMPLATE_VALUES.prefix) throw new Error(`the ticket prefix ${prefix} is the template's placeholder — pass another --prefix`);

  const ports = { ...derivePorts(slug, maxSlot), ...(rawPorts === undefined ? {} : parsePorts(rawPorts)) };
  const entries = Object.entries(ports);
  for (const [i, [port, value]] of entries.entries()) {
    if (value < 1 || value > 65535 - maxSlot * 10) throw new Error(`--ports: ${port}=${value} leaves no room for ${maxSlot} slots below 65536`);
    if (Object.values(TEMPLATE_VALUES.ports).includes(value)) throw new Error(`--ports: ${port}=${value} is one of the template's own ports, which are placeholders`);
    const other = entries.slice(i + 1).find(([, v]) => portsMeet(value, v, maxSlot));
    if (other) throw new Error(`--ports: ${port}=${value} and ${other[0]}=${other[1]} meet in another slot (slot n adds n × 10, up to ${maxSlot} slots)`);
  }
  return { name, slug, database: slug.replace(/-/g, '_'), prefix, ports };
}
