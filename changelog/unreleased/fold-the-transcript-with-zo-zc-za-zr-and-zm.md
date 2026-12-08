---
title: Fold the transcript with zo, zc, za, zR, and zM
type: feature
authors:
  - mavam
created: 2026-12-08T08:06:56.409433Z
---

In NORMAL and Visual mode, `zo`, `zc`, and `za` now expand, collapse, and toggle tool output in the transcript, like `Ctrl-O`. `zR` and `zM` also show or hide thinking blocks, like `Ctrl-T`, which saves the choice in Pi's settings. These keys set Pi's defaults for tool output and thinking blocks, not the state of a single block, so blocks you opened or closed with the mouse keep their state unless the default changes.

Folding leaves the prompt, the cursor, any selection, undo, and `.` as they are. Counts aren't supported: `2zo` does nothing.
