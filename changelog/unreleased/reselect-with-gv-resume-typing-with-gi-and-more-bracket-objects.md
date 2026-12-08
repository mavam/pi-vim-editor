---
title: Reselect with gv, resume typing with gi, and more bracket objects
type: feature
authors:
  - mavam
prs:
  - 23
created: 2026-12-08T07:54:06.673034Z
---

In NORMAL mode, `gv` selects your last Visual selection again, in the same mode, and `gi` resumes typing where you last left INSERT mode: type `foo`, press Esc, move away, then `gi!` gives `foo!`.

New bracket text objects: `ib` and `ab` are shorthands for `i(` and `a(`, `iB` and `aB` for `i{` and `a{`, and `i<` and `a<` select inside or around angle brackets, as in `ci<` on `Vec<String>`.
