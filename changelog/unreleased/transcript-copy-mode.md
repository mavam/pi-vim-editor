---
title: Read-only Vim copy mode for the transcript
type: feature
authors:
  - ibhagwan
created: 2027-01-02T12:00:00.000000Z
---

Pi's fullscreen transcript now has a read-only Vim copy mode, entered with
`vimEditor.copyModeBind` (default `Alt-V`) in `settings.json`. It reuses the
same Vim engine, modes, motions, text objects, search, scrolling, folds, and
shared register as the prompt, so a transcript yank can be put in the prompt
with `p`. Arrow keys move like `h`, `j`, `k`, and `l`. The mode label reuses
`vimEditor.indicator` with a `COPY MODE · …` prefix, and the status capability
reports `copyMode: true`. `vimEditor.cursorShape` gains a `copy` style (steady
block by default) for the hardware cursor on the transcript, with a software
cursor fallback when Pi's hardware cursor is hidden.
