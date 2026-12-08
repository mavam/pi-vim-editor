---
title: Emptying the prompt no longer counts as a submit
type: bugfix
authors:
  - mavam
prs:
  - 23
created: 2026-12-08T08:03:30.675744Z
---

Emptying the prompt with an edit, such as Backspace or `Ctrl-U` in INSERT mode, `Ctrl-K` in NORMAL mode, or Pi's `Ctrl-C` clear, no longer counts as a submit. Previously, the editor then switched back to INSERT mode and split the current change: after `A`, Backspace over the only character, typing, and Esc, `u` left an empty prompt instead of restoring the text, and `.` didn't repeat the change.

Only submitting the prompt, for example with Enter or Pi's follow-up key, returns to INSERT mode.
