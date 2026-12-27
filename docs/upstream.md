# Upstream asks for Pi (drafts)

Draft issues for `earendil-works/pi`. Not filed yet. Each one removes a
workaround from pi-vim-editor and helps any extension that decorates the
prompt editor.

## 1. Public cursor, range-edit, and undo API on `Editor`

**What do you want to change?**

Add public methods to `Editor` in `pi-tui` (and optional members on
`EditorComponent`):

```ts
setCursor(pos: { line: number; col: number }): void;
replaceRange(
  from: { line: number; col: number },
  to: { line: number; col: number },
  text: string,
  cursor?: { line: number; col: number },
): void;
undo(): void;
beginUndoGroup(): void;
endUndoGroup(): void;
```

`replaceRange` would do the same bookkeeping as `insertTextAtCursor()`:
cancel autocomplete, push one undo snapshot, reset undo coalescing, exit
history browsing, keep the paste registry consistent, and fire `onChange`.
Between `beginUndoGroup()` and `endUndoGroup()`, all edits (including typed
input) would collapse into one undo step.

**Why?**

Extensions that edit the prompt (modal editing, snippets, refactors of the
draft) can only read the buffer today (`getLines()`, `getCursor()`). Moving
the cursor or editing a range needs private members (`setCursorCol`,
`pushUndoSnapshot`, `undo`, `state`) or synthetic key input, which breaks
when users remap keys. `setText()` isn't an option because it clears the paste
registry. A Vim change like `ciwfoo<Esc>` should undo in one step, but Pi's
typing coalescing splits it.

## 2. Preserve editor state across `setEditorComponent()`

**What do you want to change?**

When `setEditorComponent()` installs a new editor, Pi only transfers
`getExpandedText()` (or `getText()`) through `setText()`
(`interactive-mode.ts`, `setCustomEditorComponent`). Cursor, undo history,
and the paste registry are lost, so pasted blocks turn into their full
content in the prompt.

Transfer the paste registry, cursor, and undo history when both editors are
`Editor` instances, or hand the factory the previous instance.

**Why?**

Any extension that installs an editor while the prompt has content (e.g.
toggling a mode, or a factory change after `/reload`) expands pasted blocks
and drops the cursor and undo history.

## 3. Export `decodePrintableKey` from `pi-tui`

Done: `pi-tui` exports it, and pi-vim-editor uses it.

**What did we ask for?**

Export `decodePrintableKey()` (`packages/tui/src/keys.ts`) from the package
entry point, next to the already exported `decodeKittyPrintable()`.

**Why?**

Editor decorators need to know whether raw input is a printable character
across legacy, Kitty CSI-u, and `modifyOtherKeys` encodings, the same way
`Editor` decides. Reimplementing it outside Pi drifts from Pi's behavior.

## 4. Highlight buffer ranges in `Editor`

**What do you want to change?**

Add a way for extensions to highlight ranges of the buffer, for example:

```ts
setHighlights(ranges: Array<{ from: Pos; to: Pos; style?: (s: string) => string }>): void;
```

The editor would apply the style while rendering, across wrapped rows and
scrolling, and keep its own cursor rendering intact.

**Why?**

Visual selections, search matches, and lint-style markers all need to mark
text in the prompt. Today an extension has to post-process `render()` output
and map rows back to buffer columns through private members
(`getVisualLayout(width).rows` on Pi 1.11+, `buildVisualLineMap` before it,
`lastWidth`, `scrollOffset`, `renderedVisibleLineCount`), while working around
the fake cursor's reverse video.

## 5. Export `readClipboardText` from `pi-coding-agent`

**What do you want to change?**

Export `readClipboardText()` (`packages/coding-agent/src/utils/clipboard.ts`)
from the package entry point, next to the already exported
`copyToClipboard()`.

**Why?**

Extensions that put the system clipboard, like a Vim `"+p`, can use
`pi-tui`'s `getNativeClipboard()` for macOS, Windows, and X11, but have to
reimplement Pi's Wayland and Termux fallbacks (`wl-paste`,
`termux-clipboard-get`). Exporting the reader keeps them in line with how Pi
itself reads the clipboard.

## 6. Let a focused component scroll the fullscreen transcript

**What do you want to change?**

Add public members to `ViewportTUI` (and the interactive TUI reference):

```ts
readonly viewportHeight: number; // rows of the primary scroll view
scrollBy(lines: number): void;
```

or a single `scrollViewport(action)` that runs a `tui.altScreen.*`
scrolling action, such as `"halfPageDown"`. Scrolling from a focused
component's `handleInput` should only need a view render, like the
`tui.altScreen.*` keys get.

Alternatively, let viewport bindings depend on a focused component: for
example, a `capturesViewportInput`-like hook that receives the key and
decides per key.

**Why?**

Modal editors want `Ctrl-D` and `Ctrl-U` to scroll the transcript in NORMAL
mode while keeping Pi's editing keys in INSERT mode. Binding
`tui.altScreen.halfPageDown` to `ctrl+d` scrolls in every mode, because the
fullscreen TUI handles viewport keys before the focused editor. So the editor
must scroll itself, which needs `TuiAltScreen.scrollBy()` (public, but not on
`ViewportTUI`) and the private `getPrimaryScrollView().viewportHeight` for
page sizes. And after the editor's `handleInput()`, the TUI requests an
immediate render with changed content, so every scroll key re-renders the
transcript.

## 7. Read and set thinking-block visibility from extensions

**What do you want to change?**

Add to `ExtensionUIContext`, next to `getToolsExpanded()` and
`setToolsExpanded()`:

```ts
getThinkingBlocksHidden(): boolean;
setThinkingBlocksHidden(hidden: boolean): void;
```

**Why?**

Modal editors map Vim's `zR` and `zM` onto Pi's folds: tool output and
thinking blocks. Tool output has a getter and setter. Thinking blocks only
have the `app.thinking.toggle` action handler, which an editor can call
through `CustomEditor.actionHandlers`, and the `hideThinkingBlock` setting
to tell the current state. That setting stops reflecting the state when a
project's settings pin it, since toggles go to the global settings, so the
extension has to give up on thinking blocks there.

Both states are also only defaults: clicks override single tool results and
thinking runs, and an unchanged value keeps those overrides, since
`setToolsExpanded()` skips it. So `zc` can't collapse a result the user
clicked open while tool output is collapsed. Letting the setters reset
per-component overrides, for example with a `{ reset: true }` option, would
make `zc` and `zM` collapse everything.
