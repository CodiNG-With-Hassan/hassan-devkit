---
'@coding-with-hassan/devkit': minor
---

`tickets:graph` (and the `ticket-graph` skill on top of it) now draws only the work that is left, on a chart that is always dark and easier to read.

- **No done ticket on the chart.** The chart used to keep every done ticket that blocks an open one, to show why that one was ready. In a project with history those outnumbered the open work. A done ticket is no longer a node; a ready ticket is still marked, it just has no arrow into it.
- **Jira: `Acceptance` is done.** The status a merged PR moves a ticket to (`tracker.transitions.merged`, `Acceptance` by default) has the "in progress" category in Jira, so every ticket waiting for acceptance was drawn as work in progress and kept the tickets it blocks from being ready. It now counts as done: it leaves the chart and no longer holds anything back. The status is matched by name, and the default name still counts when the `merged` transition is turned off (`null`). GitHub is unchanged: a closed issue is done.
- **Always dark.** Everything sits on a dark board the chart paints itself, so it looks the same on a light page and on a dark one. The board reaches the edge of the picture: no frame in the colour of the page is left around it. The cards are light text on a dark fill with a bright border; a test keeps the text of every card at a contrast of at least 7:1 against its fill.
- **Coloured by epic.** Cards of one epic have one colour (grey without an epic). The epic boxes around the tickets are gone: they spread the layout.
- **A legend across the top.** One line names every colour on the chart: each epic, "No epic", the borders of a ready and of a started ticket, the thick arrow of the critical path. It is the title of the board, so it takes no room among the cards.
- **Status on the border and in a tag.** A ready ticket has a thick green border and a `✅ READY` tag, a started one a dashed yellow border and a `🔨 IN PROGRESS` tag. The key of every ticket is bold.
- **Critical path.** The longest chain of tickets that wait for each other is drawn with thick arrows and named on the Markdown page.
- **Layout.** The chart runs top down and asks for Mermaid's `elk` layout, which routes arrows around cards; a renderer without it uses the default layout. Tickets no arrow touches are stacked three to a row.
- The `ticket-graph` skill uses the same meaning of done and keeps the chart's colours when it redraws it with the unlinked dependencies.

Nothing to run after the bump: the next `hassan-devkit tickets:graph` writes the new chart.
