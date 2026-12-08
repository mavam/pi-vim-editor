Vim's scroll keys now work in NORMAL and Visual mode: `Ctrl-D` and `Ctrl-U` scroll Pi's transcript by half a page, and `Ctrl-F` and `Ctrl-B` by a full page, without touching the prompt. This release also requires Pi 1.8.

## 🚀 Features

### Scroll the transcript with Ctrl-D, Ctrl-U, Ctrl-F, and Ctrl-B

In NORMAL and Visual mode, `Ctrl-D` and `Ctrl-U` now scroll the transcript half a page down and up, and `Ctrl-F` and `Ctrl-B` a full page, like PageDown and PageUp. The prompt, the cursor, and any selection stay as they are, so reaching for Vim's scroll keys no longer deletes the prompt you just typed.

Scrolling needs Pi's fullscreen mode, the default; in regular mode, the keys show a notice instead. INSERT mode keeps Pi's keys. In NORMAL mode, `Ctrl-D` no longer quits Pi on an empty prompt; use `:q` or `ZZ`.

*By @mavam.*

## 🔧 Changes

### Require Pi 1.8

pi-vim-editor now requires Pi 1.8.0 or newer and only supports the latest Pi release. Older Pi versions are no longer tested.

*By @mavam in #22.*
