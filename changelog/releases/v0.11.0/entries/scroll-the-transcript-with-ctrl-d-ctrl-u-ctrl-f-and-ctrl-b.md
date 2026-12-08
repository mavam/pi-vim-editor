---
title: Scroll the transcript with Ctrl-D, Ctrl-U, Ctrl-F, and Ctrl-B
type: feature
authors:
  - mavam
created: 2026-12-08T06:43:21.869454Z
---

In NORMAL and Visual mode, `Ctrl-D` and `Ctrl-U` now scroll the transcript half a page down and up, and `Ctrl-F` and `Ctrl-B` a full page, like PageDown and PageUp. The prompt, the cursor, and any selection stay as they are, so reaching for Vim's scroll keys no longer deletes the prompt you just typed.

Scrolling needs Pi's fullscreen mode, the default; in regular mode, the keys show a notice instead. INSERT mode keeps Pi's keys. In NORMAL mode, `Ctrl-D` no longer quits Pi on an empty prompt; use `:q` or `ZZ`.
