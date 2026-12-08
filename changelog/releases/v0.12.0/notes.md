You can now fold Pi's transcript with `zo`, `zc`, `za`, `zR`, and `zM`, search for the word under the cursor with `*` and `#`, reselect the last selection with `gv`, and resume typing where you stopped with `gi`. This release also adds `ib`, `iB`, and angle bracket text objects, and emptying the prompt no longer splits your undo history.

## 🚀 Features

### Fold the transcript with zo, zc, za, zR, and zM

In NORMAL and Visual mode, `zo`, `zc`, and `za` now expand, collapse, and toggle tool output in the transcript, like `Ctrl-O`. `zR` and `zM` also show or hide thinking blocks, like `Ctrl-T`, which saves the choice in Pi's settings. These keys set Pi's defaults for tool output and thinking blocks, not the state of a single block, so blocks you opened or closed with the mouse keep their state unless the default changes.

Folding leaves the prompt, the cursor, any selection, undo, and `.` as they are. Counts aren't supported: `2zo` does nothing.

*By @mavam.*

### Reselect with gv, resume typing with gi, and more bracket objects

In NORMAL mode, `gv` selects your last Visual selection again, in the same mode, and `gi` resumes typing where you last left INSERT mode: type `foo`, press Esc, move away, then `gi!` gives `foo!`.

New bracket text objects: `ib` and `ab` are shorthands for `i(` and `a(`, `iB` and `aB` for `i{` and `a{`, and `i<` and `a<` select inside or around angle brackets, as in `ci<` on `Vec<String>`.

*By @mavam in #23.*

### Search for the word under the cursor with * and

In NORMAL and Visual mode, `*` jumps to the next occurrence of the word under the cursor and `#` to the previous one, matching whole words only: `*` on `foo` skips `foobar`. `g*` and `g#` also find the word inside longer words.

Without a word under the cursor, they use the next one on the line. Like `/`, they're literal and case-sensitive, take counts (`3*`), wrap around the prompt, and set the search that `n` and `N` repeat.

*By @mavam in #25.*

## 🐞 Bug fixes

### Act on Esc, Ctrl-V, and Ctrl-R once with editors that receive key releases

With an editor that receives key releases, Esc, `Ctrl-V`, and `Ctrl-R` no longer act twice. Releasing the Esc that left INSERT mode no longer interrupts the agent, releasing the Esc that closed autocomplete no longer leaves INSERT mode, `Ctrl-V` no longer ends Visual block mode right away, and `Ctrl-R` no longer redoes twice. Pi's default editor doesn't receive key releases and wasn't affected.

*By @mavam in #24.*

### Emptying the prompt no longer counts as a submit

Emptying the prompt with an edit, such as Backspace or `Ctrl-U` in INSERT mode, `Ctrl-K` in NORMAL mode, or Pi's `Ctrl-C` clear, no longer counts as a submit. Previously, the editor then switched back to INSERT mode and split the current change: after `A`, Backspace over the only character, typing, and Esc, `u` left an empty prompt instead of restoring the text, and `.` didn't repeat the change.

Only submitting the prompt, for example with Enter or Pi's follow-up key, returns to INSERT mode.

*By @mavam in #23.*
