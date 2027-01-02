# ⌨️ pi-vim-editor

Edit prompts by sentence and paragraph, reshape blocks, and reflow prose—
without replacing your editor. pi-vim-editor adds Vim-style INSERT and NORMAL
modes by decorating the installed editor. Editor-extension compatibility
depends on load order; see [Usage](#-usage).

<table>
  <tr>
    <td width="50%"><img src="https://github.com/mavam/pi-vim-editor/raw/main/demo/vim.gif" alt="Visual block insert formats a file list, ciw fixes a typo, and a Visual selection changes the prompt before submission."></td>
    <td width="50%"><img src="https://github.com/mavam/pi-vim-editor/raw/main/demo/replace.gif" alt="Replace mode overtypes a timeout, Backspace restores a space, dot repeats the edit, undo restores the second timeout, and Ctrl-R redoes the change."></td>
  </tr>
  <tr>
    <td align="center">
      <strong>Shape prompts with Vim motions</strong><br>
      <small>Fix a typo, format a list, and rewrite a selection before submitting.</small>
    </td>
    <td align="center">
      <strong>Replace mode, undo, and redo</strong><br>
      <small>Overtype text, restore it with Backspace, repeat with <code>.</code>, and undo and redo.</small>
    </td>
  </tr>
</table>

## 🚀 Installation

```sh
pi install npm:pi-vim-editor
```

## ✨ Usage

The prompt starts in INSERT mode. Press `Esc` for NORMAL mode, where the
common Vim motions, operators, and text objects edit the prompt, and `v`, `V`,
or `Ctrl-V` start Visual mode. Press `Esc` again in NORMAL mode to interrupt
the agent, as usual. By default, the current mode shows in a corner of the
editor border.

In Pi's fullscreen TUI, `Alt-V` (configurable with `vimEditor.copyModeBind`)
enters read-only copy mode over the transcript. It uses the same Vim engine,
modes, motions, operators, and search as the prompt. The arrow keys move like
`h`, `j`, `k`, and `l`; `y` yanks text into the shared unnamed register and
clipboard, so `p` in the prompt pastes it. `q`, `Esc`, or `Ctrl-C` exits. The
border label reads `COPY MODE · …` in the configured `vimEditor.indicator`
corner, and the status capability reports copy mode with `copyMode: true`.
Copy mode requires fullscreen mode and the transcript is never edited.

Usually, load pi-vim-editor after extensions that customize the editor. For
framing extensions, order also affects Visual highlighting and `H`/`M`/`L`:
these are disabled if the editor pi-vim-editor decorates has already
rearranged Pi's rows. A framing extension can instead wrap the Vim-decorated
editor and show the Vim status itself. See
[docs/integration.md](https://github.com/mavam/pi-vim-editor/blob/main/docs/integration.md).

## ⌨️ Key bindings

Counts work on motions and most edits, as in `3w`, `d3w`, or `2dd`. Keys Vim
doesn't use, such as Enter, Tab, arrows, and Ctrl or Alt shortcuts, keep
doing what they do in Pi. The exceptions in NORMAL mode are `Ctrl-V`, which
starts Visual block mode instead of pasting an image, `Ctrl-R`, which redoes,
`Ctrl-D`, `Ctrl-U`, `Ctrl-F`, and `Ctrl-B`, which scroll the transcript
instead of editing, and `Ctrl-]`. While a search query is open, its keys stay
with search instead of Pi (see **Literal prompt search**).

**Copy mode**

In fullscreen mode, the entry binding from `vimEditor.copyModeBind` (default
`Alt-V`) enters read-only transcript copy mode. NORMAL/Visual motions, counts,
text objects, literal search, arrow keys (`←/→/↑/↓` as `h/l/k/j`), scrolling,
and folding work as for the prompt; edits, paste, undo, redo, repeat, and quit
commands are refused with a notice. `y` and Visual `y` yank to the shared
register and clipboard while staying in copy mode. `Esc` cancels a pending
command, Visual mode, or exits from NORMAL; `q` or `Ctrl-C` exits.

**Modes and Esc**

| Key | Action |
| --- | --- |
| `Esc` / `Ctrl-[` | INSERT or REPLACE → NORMAL; closes autocomplete first if it's open |
| `Esc` in NORMAL | Cancels a pending command, otherwise interrupts the agent as usual |
| `i` `a` / `I` `A` | INSERT before / after the cursor, at the first non-blank / line end |
| `gi` | INSERT where you last stopped typing |
| `o` / `O` | Open a line below / above |
| `R` | REPLACE: typed characters overwrite; Backspace restores |
| `v` / `V` / `Ctrl-V` | Visual, Visual line, Visual block |
| `gv` | Select the last Visual selection again |

After you submit a prompt, the editor is back in INSERT mode.

**Motions**

| Key | Motion |
| --- | --- |
| `h` `j` `k` `l` | Left, down, up, right |
| `w` `b` `e` / `W` `B` `E` | Word / WORD start, back, end |
| `ge` / `gE` | Back to the end of the previous word / WORD |
| `0` `^` `$` | Line start, first non-blank, last character |
| `gj` / `gk` | Down / up one screen row through wrapped lines |
| `g0` `g^` `g$` | Screen row start, first non-blank, last character |
| `H` / `M` / `L` | Top, middle, bottom visible row |
| `gg` / `G` / `{n}G` | First line, last line, line n |
| `f` `F` `t` `T` + char | To / till a character on the line |
| `;` / `,` | Repeat the last `f F t T` / in reverse |
| `%` | Jump to the matching bracket |
| `(` / `)` | Back / forward to a sentence start |
| `{` / `}` | Back / forward to an empty-line paragraph boundary |

Use `2}` to move forward two paragraph boundaries or `d}` to delete up to the
next boundary. Only empty lines separate paragraphs for these motions;
space/tab-only lines do not. Consecutive empty lines form one separator run.
These motions do not recognize Markdown, nroff macros, or section markers.

**Scrolling the transcript**

In NORMAL and Visual mode, these keys scroll the conversation above the
prompt, by the same amounts as Pi's own scrolling keys. The prompt, the cursor,
and any selection stay as they are.

| Key | Action |
| --- | --- |
| `Ctrl-D` / `Ctrl-U` | Scroll down / up half a page |
| `Ctrl-F` / `Ctrl-B` | Scroll down / up a page, like PageDown / PageUp |

Scrolling needs Pi's fullscreen mode, the default. In regular mode, the
terminal owns the scrollback, so these keys only show a notice. They never
edit the prompt in NORMAL mode, and `Ctrl-D` no longer quits Pi there; use
`:q` or `ZZ`. INSERT mode keeps Pi's keys: `Ctrl-U` deletes to the line start,
and `Ctrl-D` deletes forward or quits on an empty prompt. On Windows and WSL,
`Ctrl-F` keeps opening Pi's transcript search, its default binding there in
fullscreen mode.

**Folding the transcript**

In NORMAL and Visual mode, these keys fold the conversation above the prompt
by setting Pi's defaults for tool output and thinking blocks, as `Ctrl-O` and
`Ctrl-T` do. Blocks you opened or closed with the mouse keep their state
unless the default changes.

| Key | Action |
| --- | --- |
| `zo` / `zc` / `za` | Expand / collapse / toggle tool output, like `Ctrl-O` |
| `zR` / `zM` | Expand / collapse tool output and show / hide thinking blocks |

Like `Ctrl-T`, `zR` and `zM` save whether thinking blocks are hidden. The
prompt, the cursor, and any selection stay as they are.

**Literal prompt search**

In NORMAL or Visual mode, type `/text` and press Enter to search forward, or
`?text` to search backward. Search is **literal and case-sensitive**, not Vim
or JavaScript regex: `.*`, brackets, and backslashes match themselves. It
searches only the prompt, never the transcript or pasted-block contents or
markers. Matches respect grapheme boundaries.

Use `n` to repeat in the accepted direction and `N` in reverse; `N` doesn't
change the direction of later `n`. Counts work (`2/text`, `3n`). Search wraps
with a notice. Enter on an empty query repeats the last accepted search in the
chosen `/` or `?` direction. No match leaves the cursor in place with a notice.

| Key | Action |
| --- | --- |
| `*` / `#` | Search forward / backward for the word under the cursor, as a whole word |
| `g*` / `g#` | Same, also inside longer words |

Without a word under the cursor, `*` and `#` use the next one on the line.
They take counts, match case-sensitively, and set the search `n` and `N`
repeat. A new `/` or `?` query drops whole-word matching; an empty one keeps
it.

The border shows a `/` or `?` query unless `indicator` is `none`. Backspace
deletes its last grapheme; Esc or `Ctrl-[` cancels without moving. Enter
confirms, **never submits**. Paste adds to the query, including line breaks;
other shortcuts and navigation keys are ignored until you confirm or cancel.
External cursor or text changes cancel the query. Search memory is private
to each editor and resets after submit.

Operator search (`d/text`, `cn`, `d*`, and similar) isn't supported: it cancels
without editing. Instead, use `v/text`, Enter, then `d`, `c`, or `y` to act on
the inclusive selection. There is no regex, query history UI, or live preview.

**Operators and text objects**

`d` deletes, `c` changes, `y` yanks, `gu` lowercases, and `gU` uppercases.
`gq` and `gw` reflow prose into hard-wrapped lines.
Combine them with a motion (`dw`, `c$`, `y3j`, `d%`, `d)`, `d}`), double them for whole
lines (`dd`, `cc`, `yy`, `guu`, `gUU`), or use a text object:

| Object | Inner / around |
| --- | --- |
| word / WORD | `iw` `aw` / `iW` `aW` |
| sentence | `is` `as` |
| paragraph (whole lines) | `ip` `ap` |
| quotes | `i"` `a"`, `i'` `a'`, `` i` `` `` a` `` |
| brackets | `i(` `a(` or `ib` `ab`, `i[` `a[`, `i{` `a{` or `iB` `aB`, `i<` `a<` (closing brackets work too) |

Sentence objects can span lines: `cis` changes the whole current sentence,
even from its middle, and `das` also takes adjacent separator whitespace.
Use `d2as` for two sentences. Quote and bracket objects stay on the current line.
With the cursor inside `` `src/old.ts` ``, type `` ci` `` to replace the path
while keeping the backticks.

Use `cip` to rewrite an instruction paragraph, `dap` to delete it with adjacent
blank lines, or `yip` to copy its whole lines. Empty and space/tab-only lines
separate paragraphs. `ap` prefers trailing blank lines, falling back to leading
ones at the prompt’s end; `d2ap` deletes two paragraphs. These are prose objects,
not Markdown heading, list, or fence objects.

**Manual prose reflow**

Use `gwap` to wrap the current paragraph and keep your place in the text, or
`gqap` to wrap it and move to its end. Both retain blank paragraph separators;
`gwip` and `gqip` leave those separators outside the formatting range.
`gqq` and `gww` format the current line; `3gqq` and `3gwgw` format three lines.
You can also use motions (`gq}`, `gwj`) or format a Visual selection with `gq`
or `gw`. Formatting always covers whole touched lines, preserves the register,
and supports one-step `u` and `.` repeat.

The default width is a fixed **79 display columns**, configurable with
`vimEditor.textWidth`. Wrapping keeps the first line’s indentation, leaves
long words intact, and refuses ranges containing pasted blocks. It only runs
when requested: there is no automatic formatting while typing and no Markdown,
comment, or filetype parsing.

**Edits, undo, and repeat**

| Key | Action |
| --- | --- |
| `x` / `X` | Delete the character under / before the cursor |
| `s` / `S` | Substitute a character / the line |
| `r` + char | Replace the character under the cursor |
| `~` | Toggle case and move right |
| `D` / `C` / `Y` | Delete / change to the line end, yank the line |
| `J` | Join with the next line |
| `>>` / `<<` | Indent / outdent by two spaces |
| `p` / `P` | Put after / before the cursor |
| `u` | Undo a whole change, such as `ciwfoo<Esc>` |
| `Ctrl-R` | Redo what `u` undid |
| `.` / `{n}.` | Repeat the last change, including Visual changes and typed text |

Deletes, changes, and yanks share one register. Yanks also go to the system
clipboard. Prefix a command with `"+` or `"*` to use the system clipboard
explicitly: `"+dd` cuts a line to it, and `"+p` puts it. Edits that would cut
into a pasted block (`[paste #1 +24 lines]`) are refused.

**Visual modes**

Motions and text objects (`viw`, `vi(`, `vis`, `v2as`, `vip`, `v2ap`) extend the
selection. `vip` and `vap` start whole-line paragraph selections.

| Key | Action |
| --- | --- |
| `o` / `O` | Jump to the other end / the other corner of a block |
| `d` `x` / `c` `s` / `y` | Delete / change / yank the selection |
| `p` | Replace the selection with the register (not in a block) |
| `r` + char | Replace every selected character |
| `~` / `u` / `U` | Toggle case, lowercase, uppercase |
| `J` / `>` / `<` | Join, indent, outdent the selected lines |
| `gq` / `gw` | Reflow whole selected lines; `gw` keeps the active cursor’s place in the text |
| `$` | Block: extend to the end of every line |
| `I` / `A` | Block: insert / append on every line |

**Quitting Pi**

| Keys | Action |
| --- | --- |
| `ZZ`, `:q`, `:qa` | Quit if the prompt is empty |
| `ZQ`, `:q!`, `:qa!` | Quit, dropping the prompt |

The full spec, including where it differs from Vim, is in
[docs/ux.md](https://github.com/mavam/pi-vim-editor/blob/main/docs/ux.md).

## 🆚 Comparison

How pi-vim-editor compares with other Vim extensions for Pi, based on their
documented features as of 2026-12-08. This table describes current `main`; the
published npm release may not yet include its latest features.

| | **pi‑vim‑editor** | [pi‑vim](https://www.npmjs.com/package/pi-vim) | [pi‑command‑deck](https://www.npmjs.com/package/@ian-pascoe/pi-command-deck) | [pi‑vim‑keys](https://www.npmjs.com/package/@0xkahi/pi-vim-keys) | [pixit](https://www.npmjs.com/package/@sentomk/pixit) | [pi‑vimmode](https://www.npmjs.com/package/pi-vimmode) | [pi‑vimify](https://www.npmjs.com/package/pi-vimify) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Editor integration | Wraps the installed editor | Replaces it | Replaces it | Replaces it | Replaces it | Replaces it | Wraps the installed editor |
| Visual modes | `v` `V` `Ctrl-V` | `v` `V` | `v` `V` | `v` `V` | ❌ | `v` `V`; block configurable | `v` `V` `Ctrl-V` |
| Operators | `d` `c` `y` `gu` `gU` | `d` `c` `y` | `d` `c` `y` `gu` `gU` `g~` | limited | `d` `c` `y` | `d` `c` `y` `gu` `gU` `g~` | `d` `c` `y` `gu` `gU` `>` `<` |
| Text objects | word, sentence, paragraph, quotes, brackets | word, quotes, brackets | word, paragraph | ❌ | word | word, quotes, brackets, paragraphs, Markdown, tags, error blocks | word, sentence, paragraph, quotes, brackets, tags, chat blocks |
| Paragraph motions | Navigation and operators | Navigation only | Navigation and operators | not documented | not documented | Navigation and operators | Navigation and operators |
| Prose reflow | `gq` / `gw` operators | not documented | not documented | not documented | not documented | `:reflow`; `gq` line action | `gq` / `gw` operators |
| Counts | ✅ | ✅ | ✅ | ❌ | ✅ | ✅ | ✅ |
| `.` repeat | ✅ | ✅ | ✅ | ❌ | ❌ | ⚠️ limited | ✅ |
| Redo | `Ctrl-R` | `Ctrl-R` | `Ctrl-R` | `U` | `Ctrl-R` | `Ctrl-R` | `Ctrl-R` |
| Replace mode `R` | ✅ | ❌ | ✅ | ✅ | ❌ | ❌ | ✅ |
| Search `/` `?` `*` `#` | ✅ literal | ❌ | ✅ | ❌ | ❌ | ✅ | ✅ smart-case |
| Scrolling `Ctrl-D` | Transcript² | Prompt | ❌ | Transcript², opt-in | ❌ | Prompt | Prompt, transcript |
| Folds `zo` `zc` | Global | ❌ | ❌ | ❌ | ❌ | ❌ | Per block |
| Macros, named registers | ❌ | ❌ | ❌ | ❌ | ❌ | ✅ | ❌ |
| System clipboard | both ways | both ways | yanks | ❌ | ❌ | both ways | both ways |
| Ex commands | `:q` | Pi commands | Pi commands | ❌ | ❌ | Pi commands, editing | ❌ |
| Cursor shape per mode | ✅ opt-in¹ | ✅ | ✅ | ✅ | ❌ | ✅ | ❌ |

¹ Requires Pi's hardware cursor and a terminal that supports cursor shapes.

² Requires Pi's fullscreen mode, the default.

## ⚙️ Configuration

Choose the copy-mode entry binding in Pi's `settings.json`:

```json
{ "vimEditor": { "copyModeBind": "alt+v" } }
```

The default is `alt+v`. A string or an array of key strings is accepted; an
empty array (`[]`) disables copy mode entry, and an invalid value warns and
falls back to the default. Settings are read when a session starts.

Set the manual prose wrapping width in Pi’s `settings.json`:

```json
{ "vimEditor": { "textWidth": 72 } }
```

`textWidth` accepts a positive integer in display columns. Missing or invalid
values (including `0`) use **79**, regardless of terminal or editor width.
This is a fixed default, not Vim’s window-dependent `textwidth=0` fallback.

To make plain `p` paste the system clipboard, and every delete and change
copy to it, as with Vim's `clipboard=unnamedplus`:

```json
{ "vimEditor": { "clipboard": "unnamedplus" } }
```

Move the mode label to another corner in Pi's `settings.json`:

```json
{ "vimEditor": { "indicator": "top-left" } }
```

Choose `bottom-right` (default), `bottom-left`, `top-right`, `top-left`, or
`none`. To hide the label entirely:

```json
{ "vimEditor": { "indicator": "none" } }
```

With `none`, mode text, pending commands, and search queries are visible only
if another extension renders them from the
[status capability](https://github.com/mavam/pi-vim-editor/blob/main/docs/integration.md).
Vim editing, Visual highlighting, and optional cursor shapes remain active.
Settings are read when a session starts, including for an existing editor.

To also show the mode through the cursor shape, enable both settings:

```json
{
  "showHardwareCursor": true,
  "vimEditor": { "cursorShape": true }
}
```

`cursorShape` defaults to `false`. When enabled, INSERT uses a steady bar,
NORMAL and Visual modes a steady block, REPLACE a steady underline, and copy
mode a steady block. In copy mode the cursor shape is applied to Pi's hardware
cursor marker when `showHardwareCursor` is on; without a hardware cursor, a
software underline cursor is drawn. Pi still controls cursor visibility.

To pick the style per mode, set `cursorShape` to a map instead of `true`:

```json
{
  "showHardwareCursor": true,
  "vimEditor": {
    "cursorShape": {
      "insert": "blinking-bar",
      "normal": "blinking-block",
      "replace": "blinking-underline"
    }
  }
}
```

The keys are `insert`, `normal`, `visual` (all Visual modes), `replace`, and
`copy` (all copy-mode states). The styles are `steady-bar`, `blinking-bar`,
`steady-block`, `blinking-block`, `steady-underline`, `blinking-underline`,
and `reset` for the terminal's default. Missing or invalid entries keep their
default style.
Pi merges maps across global and project settings, so a project map only
overrides the entries it names; `{}` doesn't reset inherited entries. Set
`cursorShape` to `false` to turn off a map inherited from your global
settings.

Cursor shapes require DECSCUSR support in your terminal and, if used, tmux
or another multiplexer. Disable `cursorShape` if your terminal ignores the
sequences. The extension resets the shape with DECSCUSR 0, the terminal's
default (a blinking block in xterm), when the prompt loses focus, Pi opens an external editor or suspends,
or the extension shuts down or reloads. It does not query or restore your
pre-Pi cursor shape.
