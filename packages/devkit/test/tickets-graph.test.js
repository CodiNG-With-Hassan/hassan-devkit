import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { epicKey, ticketsGraph } from '../src/commands/tickets.js';
import { readTickets } from '../src/core/tracker/index.js';
import { CHART_COLOURS, CHART_THEME, TICKETS_GRAPH_FILE, buildGraph, criticalPath, readyKeys, reduceEdges, renderDocument, renderMermaid } from '../src/core/tickets/graph.js';

const edge = (from, to) => ({ from, to });
const pairs = (edges) => edges.map((e) => `${e.from}>${e.to}`).sort();

test('reduceEdges drops an edge a longer path already implies', () => {
  const edges = [edge('A', 'B'), edge('B', 'C'), edge('A', 'C'), edge('C', 'D'), edge('A', 'D')];
  assert.deepEqual(pairs(reduceEdges(edges)), ['A>B', 'B>C', 'C>D']);
});

test('reduceEdges keeps a ticket reachable when its blockers block each other', () => {
  const edges = [edge('A', 'B'), edge('B', 'A'), edge('A', 'C'), edge('B', 'C')];
  assert.deepEqual(pairs(reduceEdges(edges)), ['A>B', 'B>A', 'B>C']);
});

test('criticalPath: the longest chain of tickets that wait for each other', () => {
  const keys = ['A', 'B', 'C', 'D', 'E', 'F'];
  assert.deepEqual(criticalPath(keys, [edge('A', 'B'), edge('B', 'C'), edge('A', 'D'), edge('E', 'F')]), ['A', 'B', 'C']);
  assert.deepEqual(criticalPath(keys, [edge('E', 'F'), edge('A', 'B')]), ['A', 'B'], 'the same length: the chain that starts first in the ticket order');
  assert.deepEqual(criticalPath(keys, []), [], 'one ticket is no chain');
  assert.deepEqual(criticalPath(keys, [edge('A', 'B'), edge('B', 'A'), edge('B', 'C')]), ['A', 'B', 'C'], 'links that form a cycle are walked once');
  // From A the walk stops at B, which leads back to A; from B it runs on through A.
  assert.deepEqual(criticalPath(keys, [edge('A', 'B'), edge('B', 'A'), edge('A', 'C'), edge('C', 'D')]), ['B', 'A', 'C', 'D'], 'a chain cut short by a cycle is not taken for the longest');
});

test('ready tickets are the not-started ones whose every blocker is done', () => {
  const tickets = [
    { key: 'T-1', status: 'done' },
    { key: 'T-2', status: 'todo' },
    { key: 'T-3', status: 'todo' },
    { key: 'T-4', status: 'in-progress' },
    { key: 'T-5', status: 'todo' },
    { key: 'T-6', status: 'todo' },
  ];
  // T-2 ← done blocker; T-3 ← open blocker; T-4 is already started; T-5 has no blocker;
  // T-6 ← one done and one open blocker.
  const edges = [edge('T-1', 'T-2'), edge('T-2', 'T-3'), edge('T-1', 'T-4'), edge('T-1', 'T-6'), edge('T-4', 'T-6')];
  assert.deepEqual([...readyKeys(tickets, edges)].sort(), ['T-2', 'T-5']);
});

/** A small project: two epics, a loose ticket, done work that decides what is ready. */
const ticket = (key, status, epic = null, title = `Title of ${key}`) => ({ key, title, status, epic });
const project = () => ({
  epics: [
    { key: 'T-100', title: 'Checkout' },
    { key: 'T-200', title: 'Search' },
  ],
  tickets: [
    ticket('T-1', 'done', 'T-100'),
    ticket('T-2', 'done', 'T-100'),
    ticket('T-3', 'todo', 'T-100'),
    ticket('T-4', 'in-progress', 'T-100'),
    ticket('T-5', 'todo', 'T-100'),
    ticket('T-10', 'todo', 'T-200'),
    ticket('T-11', 'todo', 'T-200'),
    ticket('T-12', 'done', 'T-200'),
    ticket('T-20', 'todo'),
  ],
  edges: [
    edge('T-1', 'T-2'), // done → done: T-1 is two hops from anything open
    edge('T-2', 'T-3'),
    edge('T-3', 'T-5'),
    edge('T-4', 'T-5'),
    edge('T-2', 'T-5'), // implied by T-2 → T-3 → T-5
    edge('T-4', 'T-10'), // crosses epics
    edge('T-10', 'T-11'),
    edge('T-5', 'T-5'), // a ticket never blocks itself
    edge('T-999', 'T-11'), // the blocker is not a ticket the tracker returned
  ],
});

test('buildGraph: default scope is every ticket that is not done, and no done ticket at all', () => {
  const graph = buildGraph(project());
  assert.deepEqual(
    graph.tickets.map((t) => t.key),
    ['T-3', 'T-4', 'T-5', 'T-10', 'T-11', 'T-20'],
    'T-2 is done: out, although it blocks the open T-3 and T-5',
  );
  assert.deepEqual(pairs(graph.edges), ['T-10>T-11', 'T-3>T-5', 'T-4>T-10', 'T-4>T-5'], 'no edge from a ticket that is not drawn');
  assert.deepEqual(
    graph.tickets.filter((t) => t.ready).map((t) => t.key),
    ['T-3', 'T-20'],
  );
  assert.deepEqual(graph.epics, project().epics);
  assert.deepEqual(graph.path, ['T-4', 'T-10', 'T-11'], 'the longest chain on the chart');
});

test('buildGraph: a blocker that is not a ticket in the chart still blocks', () => {
  const data = {
    epics: [
      { key: 'T-100', title: 'Checkout', status: 'in-progress' },
      { key: 'T-200', title: 'Search', status: 'done' },
    ],
    tickets: [ticket('T-1', 'todo'), ticket('T-2', 'todo'), ticket('T-3', 'todo'), ticket('T-4', 'todo')],
    edges: [edge('T-100', 'T-1'), edge('T-200', 'T-2'), edge('T-999', 'T-3')],
  };
  const graph = buildGraph(data);
  assert.deepEqual(
    graph.tickets.filter((t) => t.ready).map((t) => t.key),
    ['T-2', 'T-4'],
    'T-1 waits for an open epic, T-3 for an issue the tracker did not return; a done epic holds nothing back',
  );
  assert.deepEqual(graph.edges, [], 'only edges between tickets are drawn');
});

test('buildGraph: an edge stays when the longer path runs through done work', () => {
  // T-1 → T-3 is implied by T-1 → T-2 → T-3, but T-2 is done and not drawn: the direct edge is
  // all that shows T-3 waiting for T-1.
  const graph = buildGraph({ tickets: [ticket('T-1', 'todo'), ticket('T-2', 'done'), ticket('T-3', 'todo')], edges: [edge('T-1', 'T-2'), edge('T-2', 'T-3'), edge('T-1', 'T-3')] });
  assert.deepEqual(graph.tickets.map((t) => t.key), ['T-1', 'T-3']);
  assert.deepEqual(pairs(graph.edges), ['T-1>T-3']);
});

test('buildGraph: a done blocker is not drawn and leaves the ticket it blocked ready', () => {
  const graph = buildGraph({ tickets: [ticket('T-1', 'done'), ticket('T-2', 'todo'), ticket('T-3', 'todo')], edges: [edge('T-1', 'T-2'), edge('T-2', 'T-3')] });
  assert.deepEqual(graph.tickets.map((t) => [t.key, t.ready]), [['T-2', true], ['T-3', false]]);
  assert.deepEqual(pairs(graph.edges), ['T-2>T-3']);
});

test('buildGraph: --epic narrows to that epic and keeps the blockers that explain it', () => {
  const graph = buildGraph(project(), { epic: 'T-200' });
  assert.deepEqual(
    graph.tickets.map((t) => t.key),
    ['T-4', 'T-10', 'T-11'],
    'T-4 belongs to another epic but blocks T-10',
  );
  assert.deepEqual(pairs(graph.edges), ['T-10>T-11', 'T-4>T-10']);
  assert.deepEqual(graph.epics.map((e) => e.key), ['T-100', 'T-200']);
  assert.deepEqual(
    buildGraph(project(), { epic: 'T-100' }).tickets.map((t) => t.key),
    ['T-3', 'T-4', 'T-5'],
    'the done T-2 blocks T-3 and T-5 and stays out',
  );
  assert.throws(() => buildGraph(project(), { epic: 'T-300' }), /no open ticket under epic T-300 — epics with open tickets: T-100, T-200/);
});

test('renderMermaid: a dark board, cards coloured by epic, borders for ready and in progress, a thick critical path', () => {
  assert.equal(
    renderMermaid(buildGraph(project())).replace(/board\[".*"\]$/m, 'board["(legend)"]'),
    `%%{init: {"theme":"base","layout":"elk","flowchart":{"diagramPadding":0},"themeVariables":{"darkMode":true,"background":"#0d1117","primaryColor":"#1f2937","primaryTextColor":"#f3f4f6","primaryBorderColor":"#9ca3af","lineColor":"#c9d1d9","clusterBkg":"#0d1117","clusterBorder":"#30363d","edgeLabelBackground":"#0d1117"}}}%%
flowchart TD
  subgraph board["(legend)"]
    direction TB
    T_3["<b>T-3</b><br/>✅ READY<br/>Title of T-3"]
    T_4["<b>T-4</b><br/>🔨 IN PROGRESS<br/>Title of T-4"]
    T_5["<b>T-5</b><br/>Title of T-5"]
    T_10["<b>T-10</b><br/>Title of T-10"]
    T_11["<b>T-11</b><br/>Title of T-11"]
    T_20["<b>T-20</b><br/>✅ READY<br/>Title of T-20"]
    T_3 --> T_5
    T_4 --> T_5
    T_4 ==> T_10
    T_10 ==> T_11
  end
  classDef noepic fill:#1f2937,stroke:#9ca3af,color:#f3f4f6
  classDef epic_T_100 fill:#1e3a8a,stroke:#60a5fa,color:#eff6ff
  classDef epic_T_200 fill:#701a75,stroke:#e879f9,color:#fdf4ff
  classDef ready stroke:#22c55e,stroke-width:4px
  classDef wip stroke:#facc15,stroke-width:3px,stroke-dasharray:6 3
  class T_20 noepic
  class T_3,T_4,T_5 epic_T_100
  class T_10,T_11 epic_T_200
  class T_3,T_20 ready
  class T_4 wip
  style board fill:#0d1117,stroke:#30363d
  linkStyle default stroke:#c9d1d9
`,
  );
});

test('renderMermaid: tickets no arrow touches are stacked three to a row', () => {
  const chart = renderMermaid(buildGraph({ tickets: ['T-1', 'T-2', 'T-3', 'T-4', 'T-5'].map((key) => ticket(key, 'todo')), edges: [] }));
  assert.deepEqual(chart.match(/^ +\S+ ~~~ \S+$/gm), ['    T_1 ~~~ T_4', '    T_2 ~~~ T_5']);
  assert.doesNotMatch(chart, /epic_|linkStyle/);
  assert.match(chart, /^ {2}class T_1,T_2,T_3,T_4,T_5 noepic$/m);
  assert.match(chart, /^ {2}classDef wip /m, 'defined although no card is in progress: a card added to the chart may be');
  assert.doesNotMatch(chart, /^ {2}class \S+ wip$/m);
  assert.equal(renderMermaid(buildGraph({ tickets: [ticket('T-1', 'done')], edges: [] })).split('\n')[1], 'flowchart TD', 'no ticket, no board');
  assert.equal(renderMermaid(buildGraph({ tickets: [ticket('T-1', 'done')], edges: [] })).trimEnd().split('\n').length, 2);
});

/** WCAG 2 contrast ratio of two `#rrggbb` colours: 1 (the same) to 21 (black on white). */
function contrast(a, b) {
  const luminance = (hex) => {
    const [r, g, bl] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

test('the chart is dark whatever the page, and every text and line in it is easy to read', () => {
  const { background, line, legend, epics, noEpic, ready, inProgress } = CHART_COLOURS;
  assert.ok(contrast('#ffffff', background) >= 15, 'the board is dark');
  assert.match(renderMermaid(buildGraph(project())), new RegExp(`^ {2}style board fill:${background},`, 'm'), 'the chart paints its own board: Mermaid leaves the background to the page');
  assert.equal(CHART_THEME.flowchart.diagramPadding, 0, 'no margin around the board: the page would show there as a frame');
  // WCAG: 7 is the enhanced level for text, 3 the minimum for a graphical object.
  for (const [i, { fill, stroke, color }] of [...epics, noEpic].entries()) {
    assert.ok(contrast(color, fill) >= 7, `colour ${i}: text on its card`);
    for (const behind of [background, fill]) assert.ok(contrast(stroke, behind) >= 3, `colour ${i}: border against ${behind}`);
  }
  for (const [name, { stroke }] of Object.entries({ ready, inProgress })) {
    assert.ok(contrast(stroke, background) >= 7, `${name}: its border on the board`);
    for (const [i, { fill }] of [...epics, noEpic].entries()) assert.ok(contrast(stroke, fill) >= 3, `${name}: its border around colour ${i}`);
  }
  assert.ok(contrast(line, background) >= 7, 'an arrow on the board');
  assert.equal(new Set(epics.map((c) => c.fill)).size, epics.length, 'no colour twice');
  // The init line is a comment to some renderers: the arrows are coloured without it too.
  const chart = renderMermaid(buildGraph(project()));
  assert.ok(chart.includes(`linkStyle default stroke:${line}`));
  assert.doesNotMatch(chart, /subgraph legend|^ +T_100[[(]/m, 'an epic is a colour on the chart, never a box or a card');
  assert.ok(contrast(legend, background) >= 7, 'the text of the legend on the board');
  assert.ok(JSON.stringify(CHART_THEME).includes(line));
});

/** The legend of a chart, read from the title of its board: a `[name, style of its swatch]` pair per entry, in order. */
const legendOf = (chart) => [...chart.split('\n')[2].matchAll(/<span style='margin:0 10px ; color:#c9d1d9 ;'><span style='([^']*)'><\/span>([^<]*)<\/span>/g)].map(([, style, name]) => [name, style]);

test('renderMermaid: the title of the board is a legend that names every colour on the chart', () => {
  const chart = renderMermaid(buildGraph(project()));
  const entries = legendOf(chart);
  assert.deepEqual(entries.map(([name]) => name), ['Checkout', 'Search', 'No epic', 'Ready', 'In progress', 'Critical path']);
  const style = Object.fromEntries(entries);
  assert.ok(style.Checkout.includes('background:#1e3a8a ; border:2px solid #60a5fa'), 'the colours of the cards of that epic');
  assert.ok(style.Search.includes('background:#701a75 ; border:2px solid #e879f9'));
  assert.ok(style['No epic'].includes('background:#1f2937 ; border:2px solid #9ca3af'));
  assert.ok(style.Ready.includes('border:2px solid #22c55e'));
  assert.ok(style['In progress'].includes('border:2px dashed #facc15'));
  assert.ok(style['Critical path'].includes('background:#c9d1d9'), 'a line in the colour of the arrows');

  const board = chart.split('\n')[2];
  assert.match(board, /^ {2}subgraph board\["[^"]+"\]$/, 'one line, and nothing in it ends the label');
  assert.match(board, /white-space:nowrap/, 'Mermaid wraps a title at 200px otherwise');
  // Mermaid reads `#1e3a8a;` in a label as an entity code, and drops the last `;` of the line.
  assert.doesNotMatch(board, /#[0-9a-f]{6};/);
  for (const [, declarations] of board.matchAll(/style='([^']*)'/g)) assert.match(declarations, / ;$/);

  // Only what is drawn, an epic without a title by its key, a title never read as markup.
  const small = renderMermaid(
    buildGraph({
      epics: [
        { key: 'GH-1', title: '' },
        { key: 'GH-2', title: 'Check-out `and` "payments"' },
        { key: 'GH-3', title: 'Nothing open' },
      ],
      tickets: [ticket('GH-7', 'in-progress', 'GH-1'), ticket('GH-8', 'in-progress', 'GH-2'), ticket('GH-9', 'done', 'GH-3')],
      edges: [],
    }),
  );
  assert.deepEqual(legendOf(small).map(([name]) => name), ['GH-1', "Check-out 'and' #quot;payments#quot;", 'In progress']);
});

test('renderMermaid: a long legend continues on a next row', () => {
  const keys = Array.from({ length: 8 }, (_, i) => `T-${i + 1}`);
  const chart = renderMermaid(buildGraph({ epics: keys.map((key) => ({ key: `E-${key}`, title: `Epic ${key}` })), tickets: keys.map((key) => ticket(key, 'todo', `E-${key}`)), edges: [] }));
  assert.equal(legendOf(chart).length, 9);
  assert.deepEqual(chart.split('\n')[2].split('<br/>').map((row) => legendOf(`\n\n${row}`).length), [7, 2]);
});

test('renderMermaid: more epics than colours start the palette again', () => {
  const count = CHART_COLOURS.epics.length + 1;
  const keys = Array.from({ length: count }, (_, i) => `T-${i + 1}`);
  const chart = renderMermaid(buildGraph({ epics: keys.map((key) => ({ key: `E-${key}`, title: '' })), tickets: keys.map((key) => ticket(key, 'todo', `E-${key}`)), edges: [] }));
  const fills = chart.match(/classDef epic_\S+ fill:#[0-9a-f]{6}/g).map((line) => line.slice(-7));
  assert.equal(fills.length, count);
  assert.equal(new Set(fills).size, count - 1);
  assert.equal(fills.at(-1), fills[0]);
});

test('renderMermaid: titles cannot break out of a label, long ones are cut', () => {
  const graph = buildGraph({
    tickets: [ticket('GH-7', 'todo', 'GH-1', 'Fix "quotes" & <tags> in #12'), ticket('GH-8', 'todo', null, `  A   title ${'x'.repeat(80)}`)],
    edges: [],
  });
  const chart = renderMermaid(graph);
  assert.match(chart, /GH_7\["<b>GH-7<\/b><br\/>✅ READY<br\/>Fix #quot;quotes#quot; #amp; #lt;tags#gt; in #35;12"\]/);
  assert.match(chart, new RegExp(`GH_8\\["<b>GH-8</b><br/>✅ READY<br/>A title x{51}…"\\]`), 'whitespace collapsed, 60 characters kept');
});

test('renderMermaid: a title is never read as Markdown', () => {
  const graph = buildGraph({
    tickets: [ticket('GH-7', 'in-progress', 'GH-1', '`init` ~~now~~ [docs](https://x.test/a) www.x.test a@x.test')],
    edges: [],
  });
  const chart = renderMermaid(graph);
  // Mermaid 11 prints "Unsupported markdown: codespan | del | link" inside the node otherwise.
  assert.ok(chart.includes(`GH_7["<b>GH-7</b><br/>🔨 IN PROGRESS<br/>'init' ∼∼now∼∼ [docs]\u200b(https:\u200b//x.test/a) www\u200b.x.test a@\u200bx.test"]`), chart);
});

test('renderDocument: the chart as a Markdown page that names the ready tickets', () => {
  const graph = buildGraph({ tickets: [ticket('T-1', 'done'), ticket('T-2', 'todo'), ticket('T-3', 'todo'), ticket('T-4', 'in-progress')], edges: [edge('T-1', 'T-2'), edge('T-2', 'T-3')] });
  assert.equal(
    renderDocument(graph),
    `<!-- Generated by \`hassan-devkit tickets:graph\` — never committed; re-run the command to refresh it. -->

# Ticket dependencies

3 tickets, 1 ready to start. Done tickets are not drawn. An arrow runs from a blocker to the ticket it blocks.

\`\`\`mermaid
${renderMermaid(graph)}\`\`\`

The line at the top of the chart names the colours: cards of one epic have one colour (grey: no epic). Thick green border: **ready** (not started, every blocker done). Dashed yellow border: in progress. Thick arrows: the critical path, the longest chain of tickets that wait for each other.

## Ready to start

- T-2 Title of T-2

## Critical path

T-2 → T-3
`,
  );
  assert.match(renderDocument(buildGraph(project(), { epic: 'T-200' }), { epic: 'T-200' }), /^3 tickets under epic T-200, 0 ready to start\./m);
  const empty = renderDocument(buildGraph({ tickets: [ticket('T-1', 'done')], edges: [] }));
  assert.match(empty, /^No open tickets\.$/m);
  assert.doesNotMatch(empty, /mermaid\n|Ready to start|Critical path/);
  assert.doesNotMatch(renderDocument(buildGraph({ tickets: [ticket('T-1', 'todo')], edges: [] })), /Critical path/, 'no chain, no section');
});

/** A repo root with a tracker config; the reader is injected, so no tracker is called. */
function repo(tracker) {
  const root = mkdtempSync(join(tmpdir(), 'devkit-tickets-'));
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'acme', 'hassan-devkit': { tracker } }));
  return root;
}
const run = (root, options = {}) => {
  const out = [];
  const notes = [];
  return ticketsGraph({ root, cwd: root, read: async () => project(), log: (m) => out.push(m), note: (m) => notes.push(m), ...options }).then((result) => ({ result, out, notes }));
};

test('tickets:graph prints the chart and writes docs/tickets/dependencies.md', async () => {
  const root = repo({ kind: 'jira', project: 'T' });
  const { out, notes } = await run(root);
  const chart = renderMermaid(buildGraph(project()));
  assert.deepEqual(out, [chart.trimEnd()]);
  assert.equal(readFileSync(join(root, TICKETS_GRAPH_FILE), 'utf8'), renderDocument(buildGraph(project())));
  assert.deepEqual(notes, [`wrote ${TICKETS_GRAPH_FILE}`]);
});

test('tickets:graph --epic takes a bare number, --out another file (.mmd: the chart alone)', async () => {
  const root = repo({ kind: 'jira', project: 'T' });
  const { out } = await run(root, { epic: 200, out: 'charts/search.mmd' });
  const chart = renderMermaid(buildGraph(project(), { epic: 'T-200' }));
  assert.deepEqual(out, [chart.trimEnd()]);
  assert.equal(readFileSync(join(root, 'charts/search.mmd'), 'utf8'), chart);
  assert.equal(existsSync(join(root, TICKETS_GRAPH_FILE)), false);
  assert.equal(epicKey('#12', { kind: 'github', prefix: 'GH' }), 'GH-12');
  assert.equal(epicKey('daz-7', { kind: 'jira', project: 'DAZ' }), 'DAZ-7');
});

test('tickets:graph on tracker "none" leaves a note and writes nothing', async () => {
  const root = repo({ kind: 'none' });
  const { result, out, notes } = await run(root, { read: readTickets });
  assert.equal(result, null);
  assert.deepEqual(out, []);
  assert.match(notes[0], /tracker "none" has no tickets to chart/);
  assert.equal(existsSync(join(root, 'docs')), false);
});
