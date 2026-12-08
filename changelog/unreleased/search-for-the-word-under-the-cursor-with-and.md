---
title: 'Search for the word under the cursor with * and #'
type: feature
authors:
  - mavam
prs:
  - 25
created: 2026-12-08T09:52:43.557935Z
---

In NORMAL and Visual mode, `*` jumps to the next occurrence of the word under the cursor and `#` to the previous one, matching whole words only: `*` on `foo` skips `foobar`. `g*` and `g#` also find the word inside longer words.

Without a word under the cursor, they use the next one on the line. Like `/`, they're literal and case-sensitive, take counts (`3*`), wrap around the prompt, and set the search that `n` and `N` repeat.
