/**
 * Decorates an editor instance in place: modal input routing and the mode
 * label in the bottom border. See docs/design.md §3.2, §5, and §7.
 */

import {
  decodePrintableKey,
  isKeyRelease,
  type KeybindingsManager,
  matchesKey,
  parseKey,
  visibleWidth,
} from "@earendil-works/pi-tui";
import type { Clipboard } from "../clipboard.js";
import {
  type BlockInsert,
  type Buffer,
  CTRL_B,
  CTRL_D,
  CTRL_F,
  CTRL_R,
  CTRL_U,
  CTRL_V,
  clamp,
  countable,
  type Effect,
  type Extent,
  esc,
  ex,
  extent,
  initial,
  isVisual,
  type LineSpan,
  label,
  type Mode,
  memory,
  overtype,
  type Pos,
  press,
  putText,
  type Register,
  replicate,
  reselect,
  retype,
  type State,
  searchInput,
  selectedSpans,
  type Typed,
  typed,
  uncounted,
  unselect,
  untype,
} from "../engine/engine.js";
import { markers, remark } from "../engine/text.js";
import type { VimEditorStatus } from "../status.js";
import { publish, statusOf, VIM_EDITOR } from "../status.js";
import { type Layout, portFor } from "./port.js";

/** State shared by all decorated editors of one extension instance. */
export type Shared = {
  register: Register | undefined;
  notify(message: string, type: "info" | "warning"): void;
  /** The system clipboard, for yanks and the `"+` register. */
  clipboard: Clipboard;
  /**
   * Use the system clipboard for the unnamed register, like Vim's
   * `clipboard=unnamedplus`: every yank, delete, and change copies to it,
   * and `p` / `P` put it.
   */
  unnamed?: boolean;
  /** Manual prose wrapping width; omitted means 79 columns. */
  textWidth?: number;
  /** Quit Pi. */
  quit(): void;
  /** Pi's tool output expansion, as `ctx.ui` exposes it, if it does. */
  tools?: { expanded(): boolean; expand(expanded: boolean): void };
  /** Whether Pi's settings hide thinking blocks; undefined if unknown. */
  thinkingHidden?(): boolean | undefined;
  /** Where the mode label goes, or "none" to leave borders unchanged. */
  position: Position;
  /** Color the mode label: muted in INSERT, accent otherwise. */
  paint(insert: boolean, text: string): string;
  /** Active transcript copy mode, if any, supplied by the extension entry. */
  copyMode?: { status(): VimEditorStatus | undefined };
  /** Fold the transcript, shared with the transcript host. */
  fold?(action: "open" | "close" | "toggle", all: boolean): void;
};

export type Position =
  "bottom-right" | "bottom-left" | "top-right" | "top-left" | "none";

type Decoratable = {
  handleInput(data: string): void;
  render(width: number): readonly string[];
  renderTopBorder(width: number, hidden: number): string;
  renderBottomBorder(width: number, hidden: number): string;
  borderColor?: (text: string) => string;
};

const PASTE_START = "\x1b[200~";
const PASTE_END = "\x1b[201~";
/** Keys that scroll Pi's transcript in NORMAL and Visual mode. */
const SCROLL_KEYS = [
  ["ctrl+d", CTRL_D],
  ["ctrl+u", CTRL_U],
  ["ctrl+f", CTRL_F],
  ["ctrl+b", CTRL_B],
] as const;
/**
 * An open autocomplete list keeps the scroll keys it pages with: Pi hands
 * those to the list before its own shortcuts, such as `Ctrl-D` quitting.
 */
const LIST_ACTIONS = ["tui.select.pageUp", "tui.select.pageDown"] as const;
/** Pi's actions that submit the prompt and clear it. */
const SUBMIT_ACTIONS = ["tui.input.submit", "app.message.followUp"] as const;
const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
/**
 * Where a decorated editor keeps the function that points it at a new host.
 * A global symbol, since a reload may load a fresh copy of this module.
 */
const HOST = Symbol.for("pi-vim-editor.host");
/** What an extension runtime provides to the editors it decorates. */
type Host = {
  keybindings: KeybindingsManager;
  shared: Shared;
  renderCursor?: (mode: Mode, lines: readonly string[]) => void;
  redraw: () => void;
};

/**
 * Decorate `editor` in place. Returns false if it isn't supported. An
 * editor that's already decorated, as when an inner factory returns the
 * same instance after a reload, keeps its wrappers and Vim state and only
 * switches to the new host.
 */
export function attach(
  editor: object,
  keybindings: KeybindingsManager,
  shared: Shared,
  renderCursor?: (mode: Mode, lines: readonly string[]) => void,
  /** Ask Pi to render, for changes that arrive outside input. */
  redraw: () => void = () => {},
): boolean {
  const rebind = (editor as Record<symbol, unknown>)[HOST];
  if (typeof rebind === "function") {
    rebind({ keybindings, shared, renderCursor, redraw } satisfies Host);
    return true;
  }
  if (VIM_EDITOR in editor) return true;
  const target = editor as Decoratable;
  const port = portFor(editor);
  if (
    !port ||
    typeof target.handleInput !== "function" ||
    typeof target.render !== "function" ||
    typeof target.renderTopBorder !== "function" ||
    typeof target.renderBottomBorder !== "function"
  ) {
    shared.notify(
      "pi-vim-editor doesn't support this editor or Pi version; Vim mode is off.",
      "warning",
    );
    return false;
  }
  const passthrough = target.handleInput.bind(editor);
  const top = target.renderTopBorder.bind(editor);
  const bottom = target.renderBottomBorder.bind(editor);
  const render = target.render.bind(editor);
  let state: State = initial;
  // Whether the last render showed Pi's rows unchanged, so `port.view` is
  // what's on screen.
  let shown = false;
  let seen = "";
  // The cursor as last seen on `seenText`: where the selection ended if
  // outside text ends Visual mode.
  let seenCursor: Pos = { line: 0, col: 0 };
  // The text as the last undo or redo left it.
  let undone = "";
  let seenText = "";
  let pasting = false;
  // Buffer query pastes separately; even a cancelled query drains its paste.
  let queryPaste: string | undefined;
  let cancelledQuery = false;
  // The key whose press acknowledged a cancelled query, until the next
  // press: its release must not reach Pi either.
  let acknowledged: string | undefined;
  // A change for `.`: its keys without their count, and what the keys
  // alone don't say: the size of a Visual selection it acted on, what it did
  // in INSERT mode, or its keys in REPLACE mode.
  type Change = {
    keys: readonly string[];
    count?: number;
    visual?: Extent;
    typed?: Typed;
    /** Content of the pasted blocks in `typed`, by id. */
    pasted?: ReadonlyMap<number, string>;
    actions?: (string | null)[];
  };
  // The change being typed in INSERT or REPLACE mode, entered from NORMAL or
  // Visual mode; without `change`, `.` won't repeat it. `buf` is the editor
  // where typing started, `at` the editor as the last key left it.
  let open:
    | {
        change?: Change;
        depth: number;
        buf: Buffer;
        at: Buffer;
        block?: BlockInsert;
        /** The change before a cursor move, in case nothing follows it. */
        done?: Change;
      }
    | undefined;
  // Replace mode: what each typed character overwrote, for Backspace; the
  // keys of the session in order (a character, or null for Backspace), for
  // `.`; and the editor as the last Replace key left it.
  let overwritten: string[] = [];
  let actions: (string | null)[] = [];
  let replaceSeen = "";
  // Start Replace bookkeeping over, e.g. after a click or a paste.
  const restart = () => {
    overwritten = [];
    actions = [];
    replaceSeen = fingerprint(port.read());
  };
  const typing = () => state.mode === "insert" || state.mode === "replace";
  // The last completed change, for `.`.
  let last: Change | undefined;
  // Whether we already warned that this Pi's transcript can't be scrolled.
  let scrollWarned = false;
  // Whether we already warned that tool output or thinking blocks can't be
  // folded; thinking folds also stay off after that.
  let toolsWarned = false;
  let thinkingOff = false;

  // Pi has two global folds: tool output, the common one, and thinking
  // blocks, which only `all` reaches. See docs/design.md §6.3.
  const fold = (action: "open" | "close" | "toggle", all = false) => {
    const { tools } = shared;
    if (tools)
      tools.expand(action === "toggle" ? !tools.expanded() : action === "open");
    else if (!toolsWarned) {
      toolsWarned = true;
      shared.notify(
        "pi-vim-editor can't fold tool output in this Pi version.",
        "warning",
      );
    }
    if (all) hideThinking(action);
  };

  // Thinking blocks have no setter, only Pi's toggle (`Ctrl-T`), which Pi
  // copies into the public `actionHandlers` after the factory returns. The
  // toggle keeps the `hideThinkingBlock` setting in step, unless a project
  // setting pins it; then we can't tell the state and leave it alone.
  const hideThinking = (action: "open" | "close" | "toggle") => {
    if (thinkingOff) return;
    const handlers = (editor as { actionHandlers?: unknown }).actionHandlers;
    const toggle =
      handlers instanceof Map ? handlers.get("app.thinking.toggle") : undefined;
    const hidden = shared.thinkingHidden?.();
    if (typeof toggle !== "function" || hidden === undefined) {
      thinkingOff = true;
      return shared.notify(
        "pi-vim-editor can't fold thinking blocks in this Pi version.",
        "warning",
      );
    }
    const hide = action === "toggle" ? !hidden : action === "close";
    if (hidden === hide) return;
    toggle();
    if (shared.thinkingHidden?.() === hide) return;
    thinkingOff = true;
    shared.notify(
      "zR and zM now leave thinking blocks alone: Pi's hideThinkingBlock setting doesn't follow Ctrl-T here, as when a project setting pins it.",
      "warning",
    );
  };

  shared.fold = fold;

  const run = (effects: readonly Effect[]) => {
    for (const effect of effects) {
      if (effect.kind === "move") port.setCursor(effect.to);
      if (effect.kind === "replace") {
        port.replace(effect.from, effect.to, effect.text, effect.cursor);
        port.clearRedo();
      }
      if (effect.kind === "yank") {
        shared.register = effect.register;
        if (effect.copy || shared.unnamed)
          shared.clipboard.write(effect.register);
      }
      if (effect.kind === "undo" || effect.kind === "redo") {
        // An edit since the last undo or redo ends what can be redone;
        // moving the cursor doesn't.
        if (port.read().lines.join("\n") !== undone) port.clearRedo();
        if (effect.kind === "undo") port.undo();
        else if (!port.redo()) shared.notify("Nothing to redo.", "info");
        undone = port.read().lines.join("\n");
      }
      if (effect.kind === "repeat") repeat(effect.count);
      if (effect.kind === "clipboard")
        putClipboard(effect.before, effect.count, effect.quiet);
      if (effect.kind === "message") shared.notify(effect.text, "info");
      if (effect.kind === "fold") fold(effect.action, effect.all);
      if (effect.kind === "scroll") {
        const scrolled = port.scroll(effect.direction, effect.unit);
        if (scrolled === "regular")
          shared.notify(
            "Scrolling the transcript needs fullscreen mode.",
            "info",
          );
        if (scrolled === "unsupported" && !scrollWarned) {
          scrollWarned = true;
          shared.notify(
            "pi-vim-editor can't scroll the transcript in this Pi version.",
            "warning",
          );
        }
      }
      if (effect.kind === "quit") {
        if (effect.force || port.read().lines.join("") === "") shared.quit();
        else
          shared.notify(
            "The prompt isn't empty. Use :q! or ZQ to quit anyway.",
            "info",
          );
      }
      if (effect.kind === "refuse")
        shared.notify("Vim edits can't touch pasted blocks.", "info");
    }
  };

  // Run keys in NORMAL mode and track the change they make, if any.
  const perform = (key: string) => {
    const depth = port.undoDepth();
    const before = state;
    const buf: Buffer = {
      ...port.read(),
      textWidth: shared.textWidth,
      rows: port.rows,
      // Only a view verified at the last render tells what's visible.
      view: shown ? port.view : undefined,
    };
    const result = press(state, key, buf, shared.register, {
      unnamed: shared.unnamed,
    });
    if (isVisual(result.state.mode) && !port.layout) {
      shared.notify("Visual mode isn't supported by this Pi version.", "info");
      return;
    }
    state = result.state;
    run(result.effects);
    let change: Change | undefined;
    if (result.change) change = uncounted(result.change);
    else if (isVisual(before.mode) && !isVisual(state.mode)) {
      // A Visual change: remember the selection's size along with the keys.
      const edits = result.effects.some(
        (e) => e.kind === "replace" || e.kind === "mode",
      );
      const size = extent(before, buf);
      if (edits && size) change = { keys: [...before.keys, key], visual: size };
    }
    if (state.mode === "replace") restart();
    if (typing()) {
      const now = port.read();
      open = {
        change,
        depth,
        buf: now,
        at: now,
        block: result.block,
      };
    } else {
      if (change) last = change;
      // Edits spanning several lines are still one undo step.
      if (port.undoDepth() > depth + 1) port.collapseUndo(depth);
    }
  };

  // Leave INSERT or REPLACE mode: one undo step and one `.` for the change.
  // Returns true if it placed the cursor itself (after a block insert).
  const close = (): boolean => {
    if (!open) return false;
    const now = port.read();
    const raw = insertion(open.buf, now);
    const plain = raw !== undefined && !markers(raw).length;
    const copied = Boolean(open.block && raw && plain && !raw.includes("\n"));
    if (open.block && copied)
      run(replicate(open.block, raw as string, port.read()));
    else if (open.block && raw && !plain)
      shared.notify("Pasted blocks aren't copied to the other lines.", "info");
    if (open.change && state.mode === "replace")
      last = { ...open.change, actions: [...actions] };
    else if (open.change)
      last = segment(open.change, open.buf, now, !!open.done) ?? open.done;
    if (port.undoDepth() > open.depth) port.collapseUndo(open.depth);
    open = undefined;
    return copied;
  };

  // What INSERT mode did from `from` to `to`, or undefined if nothing.
  // An `optional` segment, typed after a cursor move, is undefined if it
  // did nothing.
  const segment = (
    change: Change,
    from: Buffer,
    to: Buffer,
    optional = false,
  ) => {
    const edit = typed(from, to);
    if (optional && !edit.back && !edit.forward && !edit.text) return undefined;
    // Keep pasted blocks' content, so `.` pastes them again as new blocks.
    const pastes = port.pastes();
    const pasted = new Map<number, string>();
    remark(edit.text, (id, marker) => {
      const content = pastes.get(id);
      if (content !== undefined) pasted.set(id, content);
      return marker;
    });
    return { ...change, typed: edit, pasted };
  };

  // In INSERT mode, a cursor move without an edit (arrows, a click) starts
  // the change over from there, as in Vim; `.` then repeats what was typed
  // after the move, or before it if nothing was.
  const rebase = (buf: Buffer) => {
    if (!open || state.mode !== "insert") return;
    const { at } = open;
    const same = buf.lines.join("\n") === at.lines.join("\n");
    const moved =
      buf.cursor.line !== at.cursor.line || buf.cursor.col !== at.cursor.col;
    if (same && moved) {
      // Vim also starts a new undo step there.
      if (port.undoDepth() > open.depth + 1) port.collapseUndo(open.depth);
      open.depth = port.undoDepth();
      const done =
        (open.change && segment(open.change, open.buf, at, !!open.done)) ??
        open.done;
      open = { ...open, buf, block: undefined, done };
      if (open.change) open.change = { keys: ["i"] };
    }
    open.at = buf;
  };

  // `.`: run the last change again. A count replaces its own count and
  // sticks for the next `.`; for commands without counts, like `i`, `o`,
  // and `R`, it repeats what was typed. Visual changes ignore counts.
  const repeat = (count?: number) => {
    const change = last;
    if (!change) return;
    const depth = port.undoDepth();
    // As in Vim, repeating a Visual change doesn't change what `gv` selects.
    const { area } = state;
    const n = change.visual ? undefined : (count ?? change.count);
    const counted = !change.visual && countable(change.keys);
    const keys =
      counted && n !== undefined ? [...String(n), ...change.keys] : change.keys;
    // Only commands that just start typing repeat their text n times.
    const typesText = /^[iaIAoOR]$/.test(change.keys[0] ?? "");
    replay(change, keys, !counted && typesText ? (n ?? 1) : 1);
    state = { ...state, area };
    last = { ...change, count: n };
    if (port.undoDepth() > depth) port.collapseUndo(depth);
  };

  const replay = (change: Change, keys: readonly string[], times: number) => {
    if (change.visual) {
      const { state: selected, cursor } = reselect(change.visual, port.read());
      port.setCursor(cursor);
      state = { ...memory(state), ...selected };
    }
    for (const key of keys) perform(key);
    const started = open;
    open = undefined;
    if (state.mode === "replace") {
      for (let k = 0; k < times; k++)
        for (const action of change.actions ?? [])
          action === null ? backspace() : overtypeKey(action);
    } else if (state.mode === "insert" && change.typed) {
      // Pasted blocks come back as new pasted blocks, never as live markers.
      const fresh = () =>
        remark(change.typed?.text ?? "", (id, marker) => {
          const content = change.pasted?.get(id);
          return content === undefined ? marker : port.paste(content);
        });
      // `o` and `O` with a count open one line per copy of the text.
      if (change.keys[0] === "o" || change.keys[0] === "O") {
        const text = Array.from({ length: times }, fresh).join("\n");
        run(retype(port.read(), { ...change.typed, text }));
      } else
        for (let k = 0; k < times; k++)
          run(retype(port.read(), { ...change.typed, text: fresh() }));
      const { back, forward, text } = change.typed;
      if (started?.block && !back && !forward && text && !text.includes("\n")) {
        // Typing stopped on the top line, as Esc would have recorded.
        const resume = port.read().cursor;
        run(replicate(started.block, text, port.read()));
        state = { ...memory(state), mode: "normal", keys: [], resume };
        return;
      }
    }
    if (typing()) {
      const result = esc(state, port.read());
      state = result.state;
      run(result.effects);
    }
  };

  // Something else changed the editor since our last key. A moved cursor
  // drops a pending command; changed text also ends Visual mode.
  const reconcile = (buf: Buffer) => {
    if (typing() || fingerprint(buf) === seen) return;
    if (state.query) cancelledQuery = true;
    const changed = buf.lines.join("\n") !== seenText;
    // A click moves a selection's end. If text changes later, `gv` gets the
    // selection as it was last seen, before the change. Each click becomes
    // what was seen, so clicking back to an earlier spot counts, too.
    if (!changed) {
      seen = fingerprint(buf);
      seenCursor = buf.cursor;
    }
    if (changed && isVisual(state.mode)) state = unselect(state, seenCursor);
    else state = { ...state, keys: [], query: undefined };
  };

  // `"+p`: read the clipboard, then put it only if nothing changed meanwhile,
  // so a slow read never lands in a different prompt, place, or mode.
  // `"+p` reads asynchronously. Puts run one at a time, in key order, and
  // each applies only if nothing else happened since its key: `changes` goes
  // up whenever a key changes the text, cursor, or mode, and `settled` is
  // the editor as the last key or put left it, which catches clicks and
  // other extensions. A put itself doesn't count, so `"+p"+p` puts twice.
  let changes = 0;
  let settled = "";
  let puts: Promise<void> = Promise.resolve();
  // The host the editor serves, counted up on each rebind: a put from an
  // earlier host must not land in the next session, even on the same text.
  let generation = 0;
  const snapshot = () =>
    `${state.mode}|${state.query ? label(state) : ""}|${fingerprint(port.read())}`;
  const putClipboard = (before: boolean, count: number, quiet = false) => {
    const at = changes;
    const host = generation;
    puts = puts.then(async () => {
      if (generation !== host) return;
      const { register, warning } = await shared.clipboard.read();
      if (generation !== host) return;
      // A plain `p` falls back to our last copy silently, e.g. over SSH.
      if (warning && !(quiet && register)) shared.notify(warning, "warning");
      if (!register) return;
      const focused = (editor as { focused?: boolean }).focused !== false;
      if (changes !== at || snapshot() !== settled || !focused)
        return shared.notify(
          "The prompt changed; not putting the clipboard.",
          "info",
        );
      // Text that looks like a pasted block would put that block's content.
      if (markers(register.text).length)
        return shared.notify("Vim edits can't touch pasted blocks.", "info");
      const depth = port.undoDepth();
      run(putText(port.read(), register, before, count));
      if (port.undoDepth() > depth + 1) port.collapseUndo(depth);
      settle();
      settled = snapshot();
      redraw();
    });
  };

  const overtypeKey = (char: string) => {
    const { effects, original } = overtype(port.read(), char);
    run(effects);
    if (original !== undefined) {
      overwritten.push(original);
      actions.push(char);
    }
    replaceSeen = fingerprint(port.read());
  };

  const backspace = () => {
    run(untype(port.read(), overwritten.pop()));
    actions.push(null);
    replaceSeen = fingerprint(port.read());
  };

  // Keep the NORMAL-mode cursor on a character, and remember what we saw.
  // Without `clamped`, the cursor stays even where a click put it.
  const settle = (clamped = true) => {
    let buf = port.read();
    if (clamped && !typing()) {
      const to = clamp(buf, buf.cursor);
      if (to.col !== buf.cursor.col) port.setCursor(to);
      buf = port.read();
    }
    seen = fingerprint(buf);
    seenCursor = buf.cursor;
    seenText = buf.lines.join("\n");
  };

  // Whether Pi may submit on `data` with the editor at `buf`: a submit key,
  // or, as in Pi's editor, Enter right after a backslash when Shift+Enter is
  // the submit key.
  const submits = (data: string, buf: Buffer) => {
    if (SUBMIT_ACTIONS.some((action) => keybindings.matches(data, action)))
      return true;
    const keys = keybindings.getKeys("tui.input.submit");
    const { line, col } = buf.cursor;
    return (
      matchesKey(data, "enter") &&
      (keys.includes("shift+enter") || keys.includes("shift+return")) &&
      col > 0 &&
      buf.lines[line]?.[col - 1] === "\\"
    );
  };

  // Pass input to Pi. A submit key that empties the prompt submitted it;
  // emptying it otherwise, as Backspace or Ctrl-U can, is just an edit.
  const forward = (data: string, buf: Buffer) => {
    const before = buf.lines.join("\n");
    const pastes = [...(buf.pastes ?? [])].join();
    passthrough(data);
    // Pi edited (typing, paste, history, Ctrl-K, submit): nothing to redo.
    const after = port.read();
    if (
      after.lines.join("\n") !== before ||
      [...(after.pastes ?? [])].join() !== pastes
    )
      port.clearRedo();
    // Pi's own undo went below the change's start: restart it from here.
    if (open && port.undoDepth() < open.depth) {
      const now = port.read();
      open = { depth: port.undoDepth(), buf: now, at: now };
    }
    if (submits(data, buf) && before !== "" && after.lines.join("\n") === "") {
      state = initial;
      open = undefined;
    }
  };

  // Whether Vim or the editor gets the key `data` in the current state,
  // without acting on it. `handle` gives the editor what this routes there,
  // so it's the one place that decides which keys Vim takes.
  const route = (data: string): "vim" | "editor" => {
    // An open or just-cancelled search owns every key, and Esc is always
    // Vim's, even when it reaches Pi as an interrupt.
    if (state.query || cancelledQuery || isEscape(data)) return "vim";
    if (state.mode === "insert") return "editor";
    const text = printable(data) !== undefined;
    if (state.mode === "replace")
      return text || matchesKey(data, "backspace") ? "vim" : "editor";
    const ex =
      state.keys[0] === ":" &&
      (matchesKey(data, "enter") || matchesKey(data, "backspace"));
    return text || ex || ctrl(data) || jump(data) ? "vim" : "editor";
  };

  // The engine key of a Ctrl key Vim takes in NORMAL or Visual mode:
  // Ctrl-D, Ctrl-U, Ctrl-F, and Ctrl-B scroll unless an open autocomplete
  // list pages with them, Ctrl-V starts Visual block mode, and Ctrl-R redoes
  // in NORMAL mode.
  const ctrl = (data: string): string | undefined => {
    const scroll = SCROLL_KEYS.find(([name]) => matchesKey(data, name))?.[1];
    if (scroll)
      return port.autocompleteOpen() &&
        LIST_ACTIONS.some((action) => keybindings.matches(data, action))
        ? undefined
        : scroll;
    if (matchesKey(data, "ctrl+v")) return CTRL_V;
    if (matchesKey(data, "ctrl+r") && state.mode === "normal") return CTRL_R;
    return undefined;
  };

  // Pi's jump to a character (`Ctrl-]`) would catch the key after it.
  const jump = (data: string) =>
    keybindings.matches(data, "tui.editor.jumpForward") ||
    keybindings.matches(data, "tui.editor.jumpBackward");

  // Give the editor a key Vim doesn't take, keeping Vim's bookkeeping.
  const give = (data: string, buf: Buffer) => {
    if (state.mode === "insert") {
      rebase(buf);
      forward(data, buf);
      if (open) rebase(port.read());
      return;
    }
    if (state.mode === "replace") {
      // If the key moves the cursor or edits, Backspace and `.` start over
      // from there, as after arrow keys in Vim.
      if (fingerprint(buf) !== replaceSeen) restart();
      forward(data, buf);
      if (
        state.mode === "replace" &&
        fingerprint(port.read()) !== fingerprint(buf)
      )
        restart();
      return;
    }
    state = { ...state, keys: [] };
    forward(data, buf);
    reconcile(port.read());
    settle();
  };

  target.handleInput = (data: string) => {
    // Editors that set `wantsKeyRelease` get key releases too, which match
    // like presses. A release goes where its press would go now, so Vim
    // drops the releases of its keys, and the editor gets the others
    // unchanged; a release never runs or cancels a Vim command. The later
    // chunks of a paste go to the paste, since they can look like releases.
    if (!pasting && queryPaste === undefined && isKeyRelease(data)) {
      if (acknowledged !== undefined && parseKey(data) === acknowledged)
        acknowledged = undefined;
      else if (route(data) === "editor") forward(data, port.read());
      return;
    }
    acknowledged = undefined;
    const before = snapshot();
    // A click or another extension changed things: pending puts are stale.
    if (before !== settled) changes++;
    handle(data);
    settled = snapshot();
    if (settled !== before) changes++;
  };

  const handle = (data: string) => {
    const buf = port.read();
    reconcile(buf);
    if (
      queryPaste !== undefined ||
      ((state.query || cancelledQuery) && data.includes(PASTE_START))
    ) {
      queryPaste = (queryPaste ?? "") + data;
      const end = queryPaste.indexOf(PASTE_END);
      if (end !== -1) {
        if (state.query) {
          const text = queryPaste
            .slice(queryPaste.indexOf(PASTE_START) + PASTE_START.length, end)
            .replace(/\r\n?/g, "\n");
          state = searchInput(state, { text }, buf).state;
        }
        queryPaste = undefined;
      }
      // Draining paste chunks doesn't acknowledge an external cancellation;
      // the Enter that would have confirmed this query must still be eaten.
      return settle();
    }
    if (pasting || data.includes(PASTE_START)) {
      pasting =
        data.lastIndexOf(PASTE_START) > data.lastIndexOf(PASTE_END) ||
        (pasting && !data.includes(PASTE_END));
      // A click before the paste still starts the INSERT change over.
      if (state.mode === "insert") rebase(port.read());
      passthrough(data);
      port.clearRedo();
      if (state.mode === "replace") restart();
      if (state.mode === "insert" && open) open.at = port.read();
      return;
    }
    if (route(data) === "editor") return give(data, buf);
    // Even after a render cancelled the query, its next Enter/Esc/text must
    // not submit, interrupt, or turn into an unrelated Normal command.
    if (cancelledQuery) {
      cancelledQuery = false;
      acknowledged = parseKey(data);
      shared.notify("The prompt changed; search cancelled.", "info");
      return settle();
    }
    if (state.query) {
      let result: ReturnType<typeof searchInput> | undefined;
      if (isEscape(data)) {
        port.cancelJump();
        result = searchInput(state, "cancel", buf);
      } else if (matchesKey(data, "enter"))
        result = searchInput(state, "confirm", buf);
      else if (matchesKey(data, "backspace"))
        result = searchInput(state, "backspace", buf);
      else {
        const text = printable(data);
        if (text !== undefined) result = searchInput(state, { text }, buf);
        // Modified shortcuts and navigation are deliberately consumed.
      }
      if (result) {
        state = result.state;
        run(result.effects);
      }
      return settle();
    }
    if (isEscape(data)) {
      // Pi's character jump would otherwise catch the next key we pass on.
      port.cancelJump();
      if (typing() && port.autocompleteOpen()) return port.closeAutocomplete();
      // A click just before Esc still ends the INSERT change there.
      if (state.mode === "insert") rebase(buf);
      const result = esc(state, buf);
      if (result.passthrough) passthrough("\x1b");
      else if (!(typing() && close())) run(result.effects);
      state = result.state;
      return settle();
    }
    const text = printable(data);
    if (state.mode === "replace") {
      // A click or another extension changed things since our last key.
      if (fingerprint(buf) !== replaceSeen) restart();
      if (text === undefined) return backspace();
      for (const { segment } of segmenter.segment(text)) overtypeKey(segment);
      return;
    }
    // A pending Ex command takes Enter and Backspace instead of Pi.
    const enter = matchesKey(data, "enter");
    if (state.keys[0] === ":" && (enter || matchesKey(data, "backspace"))) {
      if (enter) {
        const result = ex(state, buf);
        state = result.state;
        run(result.effects);
      } else {
        const keys = state.keys.slice(0, -1);
        state = { ...state, keys: keys.length > 1 ? keys : [] };
      }
      return settle();
    }
    const key = ctrl(data);
    // Scrolling leaves the prompt and its cursor alone.
    if (key) {
      perform(key);
      return settle(key === CTRL_V || key === CTRL_R);
    }
    // Pi's jump to a character would catch the next key, so its keys are
    // swallowed, even if they're printable.
    if (jump(data) || text === undefined) return;
    let clamped = false;
    for (const { segment } of segmenter.segment(text)) {
      // Folds leave the prompt alone, even a cursor a click left past the
      // last character.
      if ((state.keys[0] ?? segment) !== "z") clamped = true;
      perform(segment);
    }
    settle(clamped);
  };

  // Text that changed from outside ends Visual mode before anyone shows it.
  const current = () => {
    if (isVisual(state.mode) || state.query) reconcile(port.read());
    return state;
  };

  // The borders Pi's render drew during our last render, if any. The rows
  // between them have the layout `port.layout` describes, unless the editor
  // rendered at another width or rearranged the rows afterward.
  let borders: { top?: Border; bottom?: Border } = {};
  target.render = (width: number) => {
    current();
    borders = {};
    const lines = render(width);
    renderCursor?.(state.mode, lines);
    const layout = port.layout?.(width);
    shown = !!layout && native(lines, width, layout, borders);
    if (!isVisual(state.mode) || !layout || !shown) return lines;
    const buf = port.read();
    return highlight(lines, buf.lines, selectedSpans(state, buf), layout);
  };

  const decorate = (line: string, left: boolean) => {
    const color = target.borderColor;
    if (!color) return line;
    const copy = shared.copyMode?.status();
    const insert = !copy && state.mode === "insert" && !state.keys.length;
    const text = shared.paint(insert, ` ${copy?.label ?? label(state)} `);
    return labeled(line, color, text, left);
  };
  target.renderTopBorder = (width: number, hidden: number) => {
    const [vertical, horizontal] = shared.position.split("-");
    const raw = top(width, hidden);
    const line =
      vertical === "top" ? decorate(raw, horizontal === "left") : raw;
    borders.top = { width, line };
    return line;
  };
  target.renderBottomBorder = (width: number, hidden: number) => {
    const [vertical, horizontal] = shared.position.split("-");
    const raw = bottom(width, hidden);
    const line =
      vertical === "bottom" ? decorate(raw, horizontal === "left") : raw;
    borders.bottom = { width, line };
    return line;
  };
  publish(editor, () => shared.copyMode?.status() ?? statusOf(current()));
  // Every closure above reads these bindings, so they all follow the host.
  Object.defineProperty(editor, HOST, {
    value: (host: Host) => {
      ({ keybindings, shared, renderCursor, redraw } = host);
      shared.fold = fold;
      generation++;
    },
    configurable: true,
  });
  return true;
}

type Border = { width: number; line: string };

/**
 * Whether `rendered` is Pi's editor layout at `width`: the borders drawn at
 * that width, with the layout's rows between them. Another editor may render
 * Pi's at a smaller width, or drop, add, or indent rows; then a highlight
 * would land in the wrong cells.
 */
function native(
  rendered: readonly string[],
  width: number,
  layout: Layout,
  { top, bottom }: { top?: Border; bottom?: Border },
): boolean {
  return (
    top?.width === width &&
    bottom?.width === width &&
    rendered[0] === top.line &&
    rendered[layout.rows.length + 1] === bottom.line
  );
}

function isEscape(data: string): boolean {
  return matchesKey(data, "escape") || matchesKey(data, "ctrl+[");
}

/** Printable text in `data`, or undefined for control and modified keys. */
function printable(data: string): string | undefined {
  // Kitty CSI-u and xterm modifyOtherKeys sequences of printable keys.
  const key = decodePrintableKey(data);
  if (key !== undefined) return key;
  for (const char of data) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 32 || code === 127) return undefined;
  }
  return data;
}

/**
 * Put `label` into a border line, one dash in from the left or right edge.
 * The line must end in enough plain border dashes to make room, which keeps
 * Pi's scroll indicator and embedded working status intact. Otherwise the
 * line stays as it is.
 */
function labeled(
  line: string,
  color: (text: string) => string,
  label: string,
  left: boolean,
): string {
  const [open, close] = color("\0").split("\0");
  const size = visibleWidth(label);
  const dashes = "─".repeat(left ? size : size + 1);
  const suffix = dashes + close;
  if (!line.endsWith(suffix) || visibleWidth(line) < size + 4) return line;
  const rest = line.slice(0, line.length - suffix.length);
  if (!left) return `${rest}${close}${label}${color("─")}`;
  if (!rest.startsWith(`${open}─`)) return line;
  return `${color("─")}${label}${open}${rest.slice(open.length + 1)}${close}`;
}

const REVERSE = "\x1b[7m";
const UNREVERSE = "\x1b[27m";
// Codes that end reverse video: SGR resets and Pi's fake cursor end marker.
const RESETS = new Set(["\x1b[0m", "\x1b[m", UNREVERSE, "\x1b_pi:/fc\x07"]);
// biome-ignore lint/suspicious/noControlCharactersInRegex: terminal escapes
const ESCAPE = /\x1b(?:\[[0-?]*[ -/]*[@-~]|[_\]P][^\x07\x1b]*(?:\x07|\x1b\\))/y;

/** Reverse-video the selection in a copy of the editor rows Pi rendered. */
function highlight(
  rendered: readonly string[],
  lines: readonly string[],
  spans: readonly LineSpan[],
  { padding, rows }: Layout,
): string[] {
  const out = [...rendered];
  rows.forEach((row, i) => {
    const span = spans.find((s) => s.line === row.line);
    const line = lines[row.line];
    // Never style rows or lines that aren't there.
    if (!span || line === undefined || out[i + 1] === undefined) return;
    const { start, end } = span;
    const a = Math.max(start, row.start);
    const b = Math.min(end, row.start + row.length);
    let first = padding + visibleWidth(line.slice(row.start, a));
    let last = first + visibleWidth(line.slice(a, b));
    // An empty line in the selection shows one highlighted cell.
    if (line === "" && span.eol) [first, last] = [padding, padding + 1];
    if (last > first) out[i + 1] = reverse(out[i + 1], first, last);
  });
  return out;
}

/** Reverse video for visible columns `[from, to)` of a rendered row. */
function reverse(row: string, from: number, to: number): string {
  let out = "";
  let col = 0;
  let inside = false;
  let i = 0;
  while (i < row.length) {
    ESCAPE.lastIndex = i;
    const code = ESCAPE.exec(row)?.[0];
    if (code) {
      out += code;
      if (inside && RESETS.has(code)) out += REVERSE;
      i += code.length;
      continue;
    }
    const next = row.indexOf("\x1b", i + 1);
    const text = row.slice(i, next === -1 ? row.length : next);
    for (const { segment } of segmenter.segment(text)) {
      if (inside && col >= to) {
        out += UNREVERSE;
        inside = false;
      }
      if (!inside && col >= from && col < to) {
        out += REVERSE;
        inside = true;
      }
      out += segment;
      col += visibleWidth(segment);
    }
    i += text.length;
  }
  return inside ? out + UNREVERSE : out;
}

/** Text inserted at the cursor of `before` to get `after`, if that's all. */
function insertion(before: Buffer, after: Buffer): string | undefined {
  const { lines, cursor } = before;
  const old = lines.join("\n");
  const now = after.lines.join("\n");
  let offset = cursor.col;
  for (let n = 0; n < cursor.line; n++) offset += lines[n].length + 1;
  const head = old.slice(0, offset);
  const tail = old.slice(offset);
  if (now.length < old.length || !now.startsWith(head) || !now.endsWith(tail))
    return undefined;
  return now.slice(offset, now.length - tail.length);
}

function fingerprint(buf: Buffer): string {
  return `${buf.cursor.line}:${buf.cursor.col}:${buf.lines.join("\n")}`;
}
