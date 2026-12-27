---
title: Support Pi 1.11+ editor layout
type: bugfix
authors:
  - ibhagwan
created: 2026-12-27T18:20:00.000000Z
---

Visual mode, `gv`, and the screen-row motions (`gj`, `gk`, `H`, `M`, `L`) work again with Pi 1.11 and newer. Pi replaced the editor's wrapped-row layout method (`buildVisualLineMap`) with `getVisualLayout(width).rows`; `pi-vim-editor` now reads the new layout and falls back to the old one on earlier Pi versions.
