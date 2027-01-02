---
title: Experimental Vim keys in Pi Roam
type: feature
authors:
  - mavam
created: 2027-01-02T08:00:23.498789Z
---

The package now also contains a plugin for Pi Roam, which brings the same Vim keys to its message field:

```sh
pi-roam plugin install npm:pi-vim-editor
```

Press `Esc` for NORMAL mode, then use motions, operators, text objects, search, and Visual mode as in Pi. Mentions and files count as single characters, so `dw` deletes one and `p` puts it back. Each command is one undo step.

The plugin is for desktops only and adds nothing on phones and tablets. It's experimental: some keys still only work in Pi, such as `.`, `R`, and Visual block mode.
