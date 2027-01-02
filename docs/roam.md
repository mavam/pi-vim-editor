# Pi Roam

`roam/` is a plugin that brings Vim keys to the message field of
[Pi Roam](https://github.com/earendil-works/pi/tree/main/apps/roam). It's a
prototype: it shows that the engine works there, and what Pi Roam would have
to offer for the rest.

## How it works

The npm package serves both: Pi loads `src/index.ts` (`pi.extensions`), and
Pi Roam loads the plugin in `roam/` (`chord.plugins`), which bundles
`src/engine/` for the page. The host packages are optional peers, so neither
install brings the other's.

```text
roam/
├── web.tsx     # adds the mode to the composer's footer, which starts Vim
├── vim.ts      # keys in, engine effects out, for one composer
└── field.ts    # the only module that touches the field
```

- **Edits.** A composer part renders inside Elanor's `Composer.Root`, so
  `Composer.useActions()` works: `getValue()`, `insert()` at a range, `undo()`,
  and `redo()`. The engine's `apply()` runs a whole command on the text, and
  the result goes in as one `insert()`, so as one undo step.
- **Undo.** The composer splits typing into steps of its own. `u` goes
  through them until the text from before the Vim change is back.
- **Mentions and files.** The composer's value holds chips between the text.
  The engine sees each as one private-use character, so motions and edits
  treat it as a character and a yanked one can be put back as a chip.
- **Cursor and selection.** NORMAL's block cursor and Visual selections are
  CSS custom highlights, which leave the field's DOM alone.
- **Desktop only.** On touch devices the plugin adds nothing to the page. It
  asks the same query as Pi Roam's composer, `(pointer: coarse)`, not the
  window's width, so a narrow window on a desktop keeps Vim.
- **Esc.** An open mention list gets it first. In NORMAL mode with nothing
  pending, it goes to Pi Roam, which stops the agent.

## Not supported yet

`.`, `R`, `"+p`, Visual block mode, scrolling, and folds. The first four don't
depend on Pi, but live in `src/prompt/attach.ts`. They should move to a part
that both hosts share rather than be written again. The mode shows "Not supported in Pi
Roam yet" for them, except for `Ctrl-V`, which stays with the browser.

There are no automated tests: they need Pi Roam's own test runner and a
browser.

## Upstream asks

Two things have no API, so `field.ts` reads the field's DOM, which can change
in any release:

1. **The cursor.** `ComposerActions` can focus the start, the end, or the last
   caret. It needs a way to read the selection as offsets into the value and
   to set it. Elanor has both internally (`EditorView.selection()` and
   `select()`).
2. **Keys.** A plugin needs to see a key before the field does, and to take
   it. Elanor has this internally for its suggestions (`setKeyHandler()`),
   for one handler. Pi Roam would offer it to plugins as a composer part, so
   that it stays clear who gets a key first.

It would also help if Pi Roam documented that composer parts render inside
`Composer.Root`. The plugin depends on it for every edit.
