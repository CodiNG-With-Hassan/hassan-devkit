# hassan-devkit

The way of working shared by Hassan's client projects, shipped as versioned packages: worktrees
with isolated stacks, commit and CI standards, tracker adapters and the Claude layer. This
glossary holds the terms the devkit's own design uses.

## Language

**Catch-up**:
Moving every started ticket whose PR is merged to the status a merged PR moves it to, for the
merges nobody reported to the tracker. A ticket whose status changed after the merge is left.
_Avoid_: sync, reconcile, backfill

**Critical path**:
The longest chain of tickets on the ticket dependency chart in which each one blocks the next.
_Avoid_: longest path, main chain, bottleneck

**Done ticket**:
A ticket whose work is finished as far as the ticket dependency chart is concerned: its status
category is done, or it is in the status a merged PR moves it to. It is not drawn and blocks
nothing.
_Avoid_: finished ticket, closed ticket, merged ticket

**House skill**:
A skill written for this way of working and shipped by the devkit itself, as opposed to a skill
taken from the upstream skills dependency.
_Avoid_: devkit skill, custom skill, vendored skill

**Placeholder**:
What a project made from the template replaces with its own: the template's name, slug, database,
ticket prefix and host ports, and the text that calls the repository a template.
_Avoid_: template name, dummy value, default

**Ready ticket**:
A ticket that has not been started and whose blockers are all done.
_Avoid_: unblocked ticket, available ticket, next ticket

**Runner session**:
A Claude Code session that a Trellisly runner starts for one ticket, with no person watching. The
house standards hold a rule set of their own for it, next to the one for a person's session.
_Avoid_: headless session, unattended session, AFK session

**Setup PR**:
The first pull request of a project created from the template: the one that turns the template
into that project.
_Avoid_: initial PR, bootstrap PR, first PR

**Unlinked dependency**:
A dependency between two tickets that a ticket description states and the tracker holds no
link for, so the ticket dependency chart misses it.
_Avoid_: implicit dependency, hidden dependency, missing link
