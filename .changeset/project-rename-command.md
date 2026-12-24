---
'@coding-with-hassan/devkit': minor
---

Add `hassan-devkit project:rename` and `hassan-devkit project:check`. `project:rename --name "Field Notes"` gives a repository made from the template its own names: the package names, the compose project, the database, the image names, the titles, the ticket prefix, the i18n package, the host ports and the `hassan-devkit` block. `--slug`, `--prefix` and `--ports` override what it derives from the name, `--dry-run` prints what it would change. It has no prompts and a second run changes nothing. `project:check` exits 1 while a placeholder is left and names each place, and exits 0 in a repository that was not made from the template.

The `project-setup` skill runs both in step 3 instead of its own search and replace.
