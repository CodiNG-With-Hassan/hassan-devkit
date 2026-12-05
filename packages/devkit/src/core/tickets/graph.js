/**
 * The ticket dependency graph behind `tickets:graph`. Pure: a tracker adapter's read operation
 * hands over `{ tickets, epics, edges }` and everything here is a function of that data.
 *
 *   ticket  { key, title, status: 'todo' | 'in-progress' | 'done', epic: <epic key> | null }
 *   epic    { key, title, status }   — an epic is a group in the chart, never a node
 *   edge    { from: <blocker key>, to: <blocked key> }
 */

/** Where `tickets:graph` writes the chart, relative to the repo root; gitignored by the managed block. */
export const TICKETS_GRAPH_FILE = 'docs/tickets/dependencies.md';

/** Keys of the **ready tickets**: not started, and every ticket that blocks them is done. */
export function readyKeys(tickets, edges) {
  const status = new Map(tickets.map((t) => [t.key, t.status]));
  const blocked = new Set(edges.filter((e) => status.get(e.from) !== 'done').map((e) => e.to));
  return new Set(tickets.filter((t) => t.status === 'todo' && !blocked.has(t.key)).map((t) => t.key));
}

/**
 * Transitive reduction: drop every edge a longer path already implies, so a project-wide chart
 * stays readable. Edges go one at a time against what is left, which keeps reachability intact
 * even when the links form a cycle (two tickets blocking each other never lose both edges).
 */
export function reduceEdges(edges) {
  const successors = new Map();
  for (const e of edges) successors.set(e.from, (successors.get(e.from) ?? new Set()).add(e.to));
  /** A path `from` → `to` over what is left that does not take the direct edge. */
  const implied = (from, to) => {
    const seen = new Set([from]);
    const stack = [...successors.get(from)].filter((node) => node !== to);
    while (stack.length > 0) {
      const node = stack.pop();
      if (node === to) return true;
      if (seen.has(node)) continue;
      seen.add(node);
      stack.push(...(successors.get(node) ?? []));
    }
    return false;
  };
  return edges.filter((e) => {
    if (!implied(e.from, e.to)) return true;
    successors.get(e.from).delete(e.to);
    return false;
  });
}

/**
 * The critical path: the longest chain of tickets in which each one blocks the next, so the
 * work that decides how soon the last ticket can be done. `keys` gives the order: among chains
 * of the same length the one found first wins. One ticket is no chain (`[]`). Links that form a
 * cycle are walked once, never round: a chain that stopped at a ticket still being walked is
 * not remembered, since from another start it may run on.
 */
export function criticalPath(keys, edges) {
  const order = new Map(keys.map((key, i) => [key, i]));
  const successors = new Map();
  for (const e of edges) successors.set(e.from, [...(successors.get(e.from) ?? []), e.to]);
  const longest = new Map();
  const walking = new Set();
  const chainFrom = (key) => {
    if (longest.has(key)) return { chain: longest.get(key), cut: false };
    walking.add(key);
    let rest = [];
    let cut = false;
    for (const next of (successors.get(key) ?? []).sort((a, b) => order.get(a) - order.get(b))) {
      if (walking.has(next)) {
        cut = true;
        continue;
      }
      const found = chainFrom(next);
      cut ||= found.cut;
      if (found.chain.length > rest.length) rest = found.chain;
    }
    walking.delete(key);
    const chain = [key, ...rest];
    if (!cut) longest.set(key, chain);
    return { chain, cut };
  };
  const path = keys.map((key) => chainFrom(key).chain).reduce((best, chain) => (chain.length > best.length ? chain : best), []);
  return path.length > 1 ? path : [];
}

const naturalOrder = (a, b) => a.localeCompare(b, 'en', { numeric: true });
const byKey = (a, b) => naturalOrder(a.key, b.key);

/**
 * The chart's content. Scope: every ticket that is not done; with `epic`, the tickets of that
 * epic plus the tickets that block them directly, so a blocker from another epic stays visible
 * as the reason a ticket is not ready. A done ticket is never a node, not even as a blocker:
 * done work holds nothing back, and a project's history would bury the work that is left.
 * Edges are those between tickets in scope, without self-links and duplicates, reduced.
 * Each ticket carries `ready`, decided on every link the tracker reported: a blocker that is
 * not a node (an epic, an issue that could not be read) still blocks unless it is done.
 * `path` is the critical path over the edges that are drawn.
 */
export function buildGraph({ tickets, epics = [], edges }, { epic = null } = {}) {
  const status = new Map(tickets.map((t) => [t.key, t.status]));
  const seen = new Set();
  const reported = edges.filter((e) => {
    const id = `${e.from}\n${e.to}`;
    if (e.from === e.to || seen.has(id)) return false;
    seen.add(id);
    return true;
  });
  const ready = readyKeys([...tickets, ...epics], reported);
  const links = reported.filter((e) => status.has(e.from) && status.has(e.to));
  const open = tickets.filter((t) => t.status !== 'done');
  const core = epic === null ? open : open.filter((t) => t.epic === epic);
  if (epic !== null && core.length === 0) {
    const withOpen = [...new Set(open.map((t) => t.epic).filter(Boolean))].sort(naturalOrder);
    throw new Error(`no open ticket under epic ${epic} — epics with open tickets: ${withOpen.join(', ') || 'none'}`);
  }
  const coreKeys = new Set(core.map((t) => t.key));
  const scope = new Set(coreKeys);
  for (const e of links) if (coreKeys.has(e.to) && status.get(e.from) !== 'done') scope.add(e.from);
  const inScope = tickets.filter((t) => scope.has(t.key)).sort(byKey);
  const titles = new Map(epics.map((e) => [e.key, e.title]));
  const used = [...new Set(inScope.map((t) => t.epic).filter(Boolean))];
  const drawn = reduceEdges(links.filter((e) => scope.has(e.from) && scope.has(e.to)));
  return {
    tickets: inScope.map((t) => ({ ...t, ready: ready.has(t.key) })),
    epics: used.map((key) => ({ key, title: titles.get(key) ?? '' })).sort(byKey),
    edges: drawn,
    path: criticalPath(
      inScope.map((t) => t.key),
      drawn,
    ),
  };
}

const TITLE_LENGTH = 60;

/**
 * The chart is always dark and brings every colour it uses, so it reads the same whatever the
 * theme of the page that renders it. A card is light text on a dark fill with a bright border,
 * coloured by epic; what a ticket is waiting for shows on its border and in its tag line.
 * test/tickets-graph.test.js holds every pair of colours below to a contrast ratio.
 */
const BACKGROUND = '#0d1117';
const BOARD_BORDER = '#30363d';
/**
 * One per epic, handed out in this order: the first eight are eight different hues. None has a
 * green or a yellow border, which say ready and in progress, and grey is `NO_EPIC`.
 */
const EPIC_COLOURS = [
  { fill: '#1e3a8a', stroke: '#60a5fa', color: '#eff6ff' },
  { fill: '#701a75', stroke: '#e879f9', color: '#fdf4ff' },
  { fill: '#134e4a', stroke: '#2dd4bf', color: '#f0fdfa' },
  { fill: '#7f1d1d', stroke: '#f87171', color: '#fef2f2' },
  { fill: '#4c1d95', stroke: '#a78bfa', color: '#f5f3ff' },
  { fill: '#7c2d12', stroke: '#fb923c', color: '#fff7ed' },
  { fill: '#0c4a6e', stroke: '#38bdf8', color: '#f0f9ff' },
  { fill: '#831843', stroke: '#f472b6', color: '#fdf2f8' },
  { fill: '#164e63', stroke: '#22d3ee', color: '#ecfeff' },
  { fill: '#3b2f6b', stroke: '#9d8cf0', color: '#efeafd' },
  { fill: '#5c1e1e', stroke: '#e06060', color: '#fbe4e4' },
  { fill: '#1e4d4d', stroke: '#4fc1c1', color: '#e4f7f7' },
  { fill: '#5c3d1e', stroke: '#e0a050', color: '#fbf1e4' },
  { fill: '#4a2e5c', stroke: '#b07cd8', color: '#f3eafa' },
  { fill: '#1e3a5f', stroke: '#5b9bd5', color: '#e8f0fa' },
  { fill: '#5c1e3d', stroke: '#e06c9f', color: '#fbe4ef' },
];
const NO_EPIC = { fill: '#1f2937', stroke: '#9ca3af', color: '#f3f4f6' };
/** Borders only, set after the epic class: a ready ticket keeps the colour of its epic. */
const READY = { stroke: '#22c55e', 'stroke-width': '4px' };
const IN_PROGRESS = { stroke: '#facc15', 'stroke-width': '3px', 'stroke-dasharray': '6 3' };

/**
 * The Mermaid configuration on the chart's first line: the theme the arrowheads and the page
 * around the board take their colours from, and `layout: elk`, which routes the arrows around
 * the cards. `diagramPadding: 0` takes away the margin Mermaid leaves around a chart: the board
 * reaches the edge of the picture, where the page would otherwise show as a frame around it.
 * A renderer without that layout falls back to the default one, and one that reads no `init`
 * line sees a comment: the board, the cards and the arrows are coloured again by `style`,
 * `classDef` and `linkStyle` lines, which every renderer reads.
 */
export const CHART_THEME = {
  theme: 'base',
  layout: 'elk',
  flowchart: { diagramPadding: 0 },
  themeVariables: {
    darkMode: true,
    background: BACKGROUND,
    primaryColor: NO_EPIC.fill,
    primaryTextColor: NO_EPIC.color,
    primaryBorderColor: NO_EPIC.stroke,
    lineColor: '#c9d1d9',
    clusterBkg: BACKGROUND,
    clusterBorder: BOARD_BORDER,
    edgeLabelBackground: BACKGROUND,
  },
};
const LINE = CHART_THEME.themeVariables.lineColor;
const LEGEND_TEXT = '#c9d1d9';
/** For the contrast test. */
export const CHART_COLOURS = { background: BACKGROUND, line: LINE, legend: LEGEND_TEXT, epics: EPIC_COLOURS, noEpic: NO_EPIC, ready: READY, inProgress: IN_PROGRESS };
const INIT_LINE = `%%{init: ${JSON.stringify(CHART_THEME)}}%%`;
const styleText = (style) => Object.entries(style).map(([property, value]) => `${property}:${value}`).join(',');

const nodeId = (key) => key.replace(/[^A-Za-z0-9]/g, '_');

const ENTITY_CODES = { '#': '#35;', '&': '#amp;', '"': '#quot;', '<': '#lt;', '>': '#gt;' };
/**
 * Mermaid 11 reads a label as Markdown and prints "Unsupported markdown: …" in the node for a
 * code span, a strikethrough or a link (written or auto-detected). Entity codes do not help —
 * they are decoded first — so the characters that start those constructs are swapped for a
 * look-alike or split by a zero-width space. Emphasis is left alone: it only styles the text.
 */
const MARKDOWN_BREAKS = [
  [/`/g, "'"],
  [/~/g, '\u223c'],
  [/\]\(/g, ']\u200b('],
  [/:\/\//g, ':\u200b//'],
  [/\b(www)\./gi, '$1\u200b.'],
  [/@/g, '@\u200b'],
];

/** Text for a quoted Mermaid label: one line, cut to length, never markup or Markdown. */
function labelText(text) {
  const line = String(text ?? '').replace(/\s+/g, ' ').trim();
  const cut = line.length > TITLE_LENGTH ? `${line.slice(0, TITLE_LENGTH - 1)}…` : line;
  return MARKDOWN_BREAKS.reduce((s, [pattern, to]) => s.replace(pattern, to), cut).replace(/[#&"<>]/g, (c) => ENTITY_CODES[c]);
}

const TAGS = { ready: '✅ READY', 'in-progress': '🔨 IN PROGRESS' };
/** A card: the key in bold, a tag when the ticket is ready or being worked on, the title. */
function nodeLine(t) {
  const tag = TAGS[t.ready ? 'ready' : t.status];
  return `${nodeId(t.key)}["<b>${t.key}</b><br/>${tag ? `${tag}<br/>` : ''}${labelText(t.title)}"]`;
}

/**
 * CSS for a `style` attribute in a label, written around two things Mermaid does to a label.
 * It reads `#1e3a8a;` as an entity code and breaks the colour, so a `;` never follows a value
 * directly. And it drops the last `;` of a line that has a colour in a style, which merged the
 * last two declarations of the legend into one invalid one: every style ends in a `;` to lose.
 */
const inlineStyle = (style) => `${Object.entries(style).map(([property, value]) => `${property}:${value}`).join(' ; ')} ;`;
const span = (style, content = '') => `<span style='${inlineStyle(style)}'>${content}</span>`;
const SWATCH = { display: 'inline-block', width: '12px', height: '12px', margin: '0 7px 0 0', 'vertical-align': '-2px', 'border-radius': '3px' };
const swatch = ({ fill = BACKGROUND, stroke }, line = 'solid') => span({ ...SWATCH, background: fill, border: `2px ${line} ${stroke}` });
const CRITICAL_SWATCH = span({ display: 'inline-block', width: '22px', height: '3px', margin: '0 7px 0 0', 'vertical-align': 'middle', background: LINE });
/** A legend this long would make the board wider than its cards: it continues on a next row. */
const LEGEND_ROW = 7;

/**
 * The legend, as the title of the board: one line across its top, so it takes no part in the
 * layout of the cards. A swatch and a name for each colour that is on the chart: an epic by its
 * title (its key when the tracker gave none), "No epic", the borders of a ready and of a started
 * ticket, the thick arrow of the critical path. The colours are inline styles, since a title
 * takes no class, and the text colour sits on each entry: Mermaid's own rule for a span in a
 * title would beat a colour inherited from the span around them. `white-space:nowrap` keeps a
 * row on one line, where Mermaid would wrap a title at 200px.
 */
function legendLabel({ tickets, epics, path }) {
  const entries = [
    ...epics.map((epic, i) => [epic, swatch(EPIC_COLOURS[i % EPIC_COLOURS.length])]).filter(([epic]) => tickets.some((t) => t.epic === epic.key)).map(([epic, mark]) => [mark, labelText(epic.title || epic.key)]),
    ...(tickets.some((t) => t.epic === null) ? [[swatch(NO_EPIC), 'No epic']] : []),
    ...(tickets.some((t) => t.ready) ? [[swatch(READY), 'Ready']] : []),
    ...(tickets.some((t) => t.status === 'in-progress') ? [[swatch(IN_PROGRESS, 'dashed'), 'In progress']] : []),
    ...(path.length > 0 ? [[CRITICAL_SWATCH, 'Critical path']] : []),
  ].map(([mark, name], i) => `${i > 0 && i % LEGEND_ROW === 0 ? '<br/>' : ''}${span({ margin: '0 10px', color: LEGEND_TEXT }, `${mark}${name}`)}`);
  return span({ display: 'inline-block', padding: '6px 0 10px', 'white-space': 'nowrap', 'font-size': '14px' }, entries.join(''));
}

/** Tickets no arrow touches are stacked this many to a row: side by side they make the chart too wide to read. */
const LOOSE_COLUMNS = 3;
/** The invisible links that stack `ids` in rows of `columns`: each one under the one a row above it. */
const stackLinks = (ids, columns) => ids.slice(columns).map((id, i) => `${ids[i]} ~~~ ${id}`);

/**
 * The graph as a Mermaid flowchart, top down, on a board: one subgraph around everything,
 * painted dark, because Mermaid paints no background of its own and a light page would show
 * through. On it: a card per ticket and the arrows (blocker → blocked, thick along the critical
 * path). An epic is a colour and nothing else: no box, no card. The board's title is the legend
 * that names each colour. Then the classes: a
 * card takes the class of its epic (`epic_<KEY>`, else `noepic`), then `ready` or `wip` for its
 * border. `noepic`, `ready` and `wip` are defined even when no card has them, for whoever adds
 * a card to the chart (the `ticket-graph` skill). No ticket, no board.
 */
export function renderMermaid({ tickets, epics, edges, path }) {
  if (tickets.length === 0) return `${INIT_LINE}\nflowchart TD\n`;
  const board = ['direction TB'];
  for (const t of tickets) board.push(nodeLine(t));
  const order = new Map(tickets.map((t, i) => [t.key, i]));
  const sorted = [...edges].sort((a, b) => order.get(a.from) - order.get(b.from) || order.get(a.to) - order.get(b.to));
  const critical = new Set(path.slice(1).map((key, i) => `${path[i]}\n${key}`));
  for (const e of sorted) board.push(`${nodeId(e.from)} ${critical.has(`${e.from}\n${e.to}`) ? '==>' : '-->'} ${nodeId(e.to)}`);
  const linked = new Set(edges.flatMap((e) => [e.from, e.to]));
  board.push(
    ...stackLinks(
      tickets.filter((t) => !linked.has(t.key)).map((t) => nodeId(t.key)),
      LOOSE_COLUMNS,
    ),
  );
  const members = (keep) => tickets.filter(keep).map((t) => nodeId(t.key));
  const classes = [
    ['noepic', NO_EPIC, members((t) => t.epic === null)],
    ...epics.map((epic, i) => [`epic_${nodeId(epic.key)}`, EPIC_COLOURS[i % EPIC_COLOURS.length], members((t) => t.epic === epic.key)]),
    ['ready', READY, members((t) => t.ready)],
    ['wip', IN_PROGRESS, members((t) => t.status === 'in-progress')],
  ];
  const lines = [
    INIT_LINE,
    'flowchart TD',
    `  subgraph board["${legendLabel({ tickets, epics, path })}"]`,
    ...board.map((line) => `    ${line}`),
    '  end',
    ...classes.map(([name, style]) => `  classDef ${name} ${styleText(style)}`),
    ...classes.filter(([, , ids]) => ids.length > 0).map(([name, , ids]) => `  class ${ids.join(',')} ${name}`),
    `  style board ${styleText({ fill: BACKGROUND, stroke: BOARD_BORDER })}`,
    ...(edges.length > 0 ? [`  linkStyle default ${styleText({ stroke: LINE })}`] : []),
  ];
  return `${lines.join('\n')}\n`;
}

const DOCUMENT_HEADER = '<!-- Generated by `hassan-devkit tickets:graph` — never committed; re-run the command to refresh it. -->';

/** The chart as a Markdown page: the Mermaid block, how to read it, the ready tickets and the critical path by name. */
export function renderDocument(graph, { epic = null } = {}) {
  const head = `${DOCUMENT_HEADER}\n\n# Ticket dependencies\n\n`;
  if (graph.tickets.length === 0) return `${head}No open tickets.\n`;
  const ready = graph.tickets.filter((t) => t.ready);
  const count = `${graph.tickets.length} ticket${graph.tickets.length === 1 ? '' : 's'}${epic ? ` under epic ${epic}` : ''}`;
  const parts = [
    `${count}, ${ready.length} ready to start. Done tickets are not drawn. An arrow runs from a blocker to the ticket it blocks.`,
    `\`\`\`mermaid\n${renderMermaid(graph)}\`\`\``,
    'The line at the top of the chart names the colours: cards of one epic have one colour (grey: no epic). Thick green border: **ready** (not started, every blocker done). Dashed yellow border: in progress. Thick arrows: the critical path, the longest chain of tickets that wait for each other.',
  ];
  if (ready.length > 0) parts.push(`## Ready to start\n\n${ready.map((t) => `- ${t.key} ${t.title}`).join('\n')}`);
  if (graph.path.length > 0) parts.push(`## Critical path\n\n${graph.path.join(' → ')}`);
  return `${head}${parts.join('\n\n')}\n`;
}
