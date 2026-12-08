---
title: Act on Esc, Ctrl-V, and Ctrl-R once with editors that receive key releases
type: bugfix
authors:
  - mavam
prs:
  - 24
created: 2026-12-08T09:21:21.232019Z
---

With an editor that receives key releases, Esc, `Ctrl-V`, and `Ctrl-R` no longer act twice. Releasing the Esc that left INSERT mode no longer interrupts the agent, releasing the Esc that closed autocomplete no longer leaves INSERT mode, `Ctrl-V` no longer ends Visual block mode right away, and `Ctrl-R` no longer redoes twice. Pi's default editor doesn't receive key releases and wasn't affected.
