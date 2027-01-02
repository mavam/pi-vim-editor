/** Vim's modes for one composer: takes keys before the field does. */

import {
  apply,
  type Buffer,
  CTRL_R,
  clamp,
  type Effect,
  esc,
  ex,
  initial,
  isVisual,
  label,
  press,
  type Register,
  type Result,
  type State,
  searchInput,
  selectedSpans,
} from "../src/engine/engine.js";
import { clusters } from "../src/engine/text.js";
import { type Field, posAt } from "./field.ts";

/** A Vim change, from the command that started it until Esc. */
type Change = { readonly before: string; readonly after: string };

/** One for the whole page, so a yank in one session can be put in another. */
let register: Register | undefined;

/** What only Pi's prompt does so far. Quitting Pi makes no sense on a page. */
const MISSING: ReadonlySet<Effect["kind"]> = new Set([
  "repeat",
  "clipboard",
  "scroll",
  "fold",
  "quit",
]);

const apple = /Mac|iPhone|iPad/.test(navigator.platform);

export class Vim {
  #state: State = initial;
  #done: Change[] = [];
  #undone: Change[] = [];
  /** The text before the change that INSERT mode continues. */
  #open: string | undefined;
  /** The text as our last key left it, to tell our edits from a send. */
  #left = "";
  /** What the last key has to say, shown instead of the mode. */
  #note: string | undefined;
  #painted = false;
  readonly #stop = new AbortController();
  readonly field: Field;
  readonly show: (label: string | undefined) => void;

  /** `show` gets the mode to show; undefined in INSERT mode. */
  constructor(field: Field, show: (label: string | undefined) => void) {
    this.field = field;
    this.show = show;
    const { element } = field;
    const { signal } = this.#stop;
    element.addEventListener("keydown", (e) => this.#key(e), { signal });
    element.addEventListener("blur", () => this.#paint(), { signal });
    element.ownerDocument.addEventListener(
      "selectionchange",
      () => this.#paint(),
      { signal },
    );
  }

  dispose(): void {
    this.#stop.abort();
    this.#state = initial;
    this.#paint();
  }

  /** The field is empty: after a send, start over in INSERT mode. */
  emptied(): void {
    if (this.#left === "" || this.#state.mode === "insert") return;
    this.#state = initial;
    this.#open = undefined;
    this.#refresh();
  }

  #key(event: KeyboardEvent): void {
    // An input method's keys are its own, and an open list takes its keys.
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229)
      return;
    if (this.field.element.hasAttribute("data-popup-open")) return;
    const key = this.#translate(event);
    if (key === undefined) return;
    // Nothing to leave: Esc stops the agent, as without Vim.
    if (key === "Escape" && this.#idle()) return;
    event.preventDefault();
    this.#note = undefined;
    this.#press(key);
    this.#left = this.field.text();
    this.#refresh();
  }

  #idle(): boolean {
    const { mode, keys, query } = this.#state;
    return mode === "normal" && keys.length === 0 && query === undefined;
  }

  /** The engine's name of a key Vim takes, or undefined for one it doesn't. */
  #translate(event: KeyboardEvent): string | undefined {
    const { key, ctrlKey, metaKey } = event;
    if (key === "Escape" || (ctrlKey && key === "[")) return "Escape";
    if (this.#state.mode === "insert") return undefined;
    if (metaKey) return undefined;
    const typed = key.length === 1 || [...key].length === 1;
    // AltGr types characters with Ctrl and Alt down; Option does on a Mac.
    if (typed && (!ctrlKey || event.getModifierState("AltGraph"))) return key;
    if (ctrlKey && key === "r") return CTRL_R;
    const pending = this.#state.query || this.#state.keys[0] === ":";
    if (key === "Enter" && pending) return "Enter";
    if (key === "Backspace") return pending ? "Backspace" : "h";
    // A Mac's Ctrl-D, Ctrl-K, and the like edit text.
    if (ctrlKey && apple && typed) return "";
    return undefined;
  }

  #press(key: string): void {
    if (key === "") return;
    const now = this.field.read();
    const buf = this.#typing()
      ? now
      : { ...now, cursor: clamp(now, now.cursor) };
    // Backspace in a pending `:` command.
    if (key === "Backspace" && !this.#state.query) {
      this.#state = { ...this.#state, keys: this.#state.keys.slice(0, -1) };
      return;
    }
    this.#take(this.#result(key, buf), buf);
  }

  #result(key: string, buf: Buffer): Result {
    const state = this.#state;
    if (key === "Escape") return esc(state, buf);
    if (state.query) {
      if (key === "Enter") return searchInput(state, "confirm", buf);
      if (key === "Backspace") return searchInput(state, "backspace", buf);
      return searchInput(state, { text: key }, buf);
    }
    if (key === "Enter") return ex(state, buf);
    return press(state, key, buf, register);
  }

  #take({ state, effects }: Result, buf: Buffer): void {
    const before = this.field.text();
    const missing =
      state.mode === "replace" || effects.some(({ kind }) => MISSING.has(kind));
    if (missing) {
      this.#state = { ...this.#state, keys: [] };
      this.#note = "Not supported in Pi Roam yet";
      return;
    }
    this.#state = state;
    const edits: Effect[] = [];
    for (const effect of effects) {
      if (effect.kind === "message") this.#note = effect.text;
      if (effect.kind === "move" || effect.kind === "replace")
        edits.push(effect);
      if (effect.kind === "yank") this.#yank(effect.register, effect.copy);
      if (effect.kind === "undo" || effect.kind === "redo") {
        this.#travel(effect.kind);
        return;
      }
    }
    const after = apply(buf, edits);
    this.field.write(after.lines);
    this.field.setCursor(
      this.#typing() ? after.cursor : clamp(after, after.cursor),
    );
    if (this.#typing()) {
      this.#open ??= before;
      return;
    }
    const start = this.#open ?? before;
    this.#open = undefined;
    const text = this.field.text();
    if (text === start) return;
    this.#done.push({ before: start, after: text });
    this.#undone = [];
  }

  #typing(): boolean {
    return this.#state.mode === "insert";
  }

  #yank(yanked: Register, copy: boolean): void {
    register = yanked;
    if (copy)
      void navigator.clipboard
        .writeText(this.field.plain(yanked.text))
        .catch(() => undefined);
  }

  /**
   * The composer splits typing into undo steps of its own, so go through
   * them until the whole Vim change is undone or redone.
   */
  #travel(way: "undo" | "redo"): void {
    const [from, to] =
      way === "undo" ? [this.#done, this.#undone] : [this.#undone, this.#done];
    const change = from.at(-1);
    const [now, goal] = change
      ? way === "undo"
        ? [change.after, change.before]
        : [change.before, change.after]
      : [];
    const step = () => {
      const text = this.field.text();
      this.field.actions[way]();
      return this.field.text() !== text;
    };
    if (change && this.field.text() === now) {
      while (step() && this.field.text() !== goal);
      from.pop();
      to.push(change);
    } else step();
    // Where the change starts, as in Vim.
    const buf = this.field.read();
    const at = change ? firstDifference(change) : undefined;
    this.field.setCursor(
      clamp(buf, at === undefined ? buf.cursor : posAt(this.field.text(), at)),
    );
  }

  #refresh(): void {
    const { mode } = this.#state;
    this.show(
      mode === "insert" ? undefined : (this.#note ?? label(this.#state)),
    );
    this.#paint();
  }

  /** Paints the block cursor and the selection, without changing the field. */
  #paint(): void {
    const { element } = this.field;
    const focused = element.ownerDocument.activeElement === element;
    const on = focused && !this.#typing();
    const buf = on ? this.field.read() : undefined;
    const ranges: Range[] = [];
    let cursor: Range | undefined;
    if (buf) {
      const at = clamp(buf, buf.cursor);
      const cell = clusters(buf.lines[at.line]).find((c) => c.start === at.col);
      if (cell) cursor = this.field.range(at, { line: at.line, col: cell.end });
      if (isVisual(this.#state.mode))
        for (const { line, start, end } of selectedSpans(this.#state, {
          ...buf,
          cursor: at,
        }))
          ranges.push(
            this.field.range({ line, col: start }, { line, col: end }),
          );
    }
    element.toggleAttribute("data-vim-block", cursor !== undefined);
    if (!on && !this.#painted) return;
    this.#painted = on;
    CSS.highlights.set("vim-selection", new Highlight(...ranges));
    const block = new Highlight(...(cursor ? [cursor] : []));
    block.priority = 1;
    CSS.highlights.set("vim-cursor", block);
  }
}

function firstDifference({ before, after }: Change): number {
  let at = 0;
  while (at < before.length && before[at] === after[at]) at++;
  return at;
}
