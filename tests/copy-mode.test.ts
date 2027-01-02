import { expect, test } from "bun:test";
import type { Register } from "../src/engine/engine.ts";
import { CopyMode, type CopyModeHost } from "../src/transcript/copy-mode.ts";
import type { TranscriptView } from "../src/transcript/port.ts";

type Options = {
  lines?: string[];
  top?: number;
  height?: number;
  fold?: boolean;
  following?: boolean;
};

function setup(options: Options = {}) {
  const lines = options.lines ?? ["alpha beta", "gamma delta"];
  const state = {
    lines: [...lines],
    top: options.top ?? 0,
    height: options.height ?? 1,
    following: options.following ?? true,
    error: undefined as string | undefined,
  };
  const notes: { text: string; type: string }[] = [];
  const copies: Register[] = [];
  let register: Register | undefined;
  const scrolls: number[] = [];
  const activeCalls: boolean[] = [];
  const folds: [string, boolean][] = [];
  let renders = 0;
  const host: CopyModeHost = {
    read() {
      if (state.error !== undefined) return { error: state.error };
      const view: TranscriptView = {
        styled: state.lines,
        lines: [...state.lines],
        get scrollTop() {
          return state.top;
        },
        get viewportHeight() {
          return state.height;
        },
        get isFollowing() {
          return state.following;
        },
        scrollTo(row) {
          scrolls.push(row);
          state.top = row;
          const maxTop = Math.max(0, state.lines.length - state.height);
          state.following = row >= maxTop;
        },
      };
      return { view };
    },
    notify(text, type = "info") {
      notes.push({ text, type });
    },
    getRegister() {
      return register;
    },
    yank(next) {
      register = next;
      copies.push(next);
    },
    requestRender() {
      renders++;
    },
    onActive(active) {
      activeCalls.push(active);
    },
    ...(options.fold
      ? {
          fold(action: "open" | "close" | "toggle", all: boolean) {
            folds.push([action, all]);
          },
        }
      : {}),
  };
  const copy = new CopyMode(host);
  const press = (...items: string[]) => {
    for (const item of items) copy.handleInput(item);
  };
  const typeText = (text: string) => {
    for (const char of text) copy.handleInput(char);
  };
  return {
    copy,
    host,
    notes,
    copies,
    scrolls,
    activeCalls,
    folds,
    state,
    press,
    typeText,
    setLines(next: string[]) {
      state.lines = next;
    },
    setError(message: string | undefined) {
      state.error = message;
    },
    renders: () => renders,
  };
}

test("enters at the bottom visible row in NORMAL mode and reports status/decoration", () => {
  const h = setup({ lines: ["l0", "l1", "l2", "l3"], top: 1, height: 2 });
  expect(h.copy.enter()).toBe(true);
  expect(h.copy.active).toBe(true);
  expect(h.copy.cursor).toEqual({ line: 2, col: 0 });
  expect(h.copy.status()?.label).toBe("COPY MODE · NORMAL");
  expect(h.copy.decoration()).toEqual({
    state: { mode: "normal", keys: [] },
    cursor: { line: 2, col: 0 },
  });
  expect(h.activeCalls).toEqual([true]);
  expect(h.copy.status()?.label).toBe("COPY MODE · NORMAL");
  expect(h.renders()).toBeGreaterThan(0);
  expect(h.copy.enter()).toBe(true); // idempotent
  expect(h.activeCalls).toEqual([true]);
});

test("reports copy mode status on demand", () => {
  const h = setup({ lines: ["alpha beta"] });
  h.copy.enter();
  expect(h.copy.status()).toMatchObject({
    mode: "normal",
    label: "COPY MODE · NORMAL",
    copyMode: true,
  });
  h.press("w");
  expect(h.copy.status()?.label).toBe("COPY MODE · NORMAL");
  h.press("v");
  expect(h.copy.status()?.label).toBe("COPY MODE · VISUAL");
  h.press("y");
  expect(h.copy.status()?.label).toBe("COPY MODE · NORMAL");
  h.press("q");
  expect(h.copy.status()).toBeUndefined();
});

test("reports entry failure and never activates", () => {
  const h = setup();
  h.setError("Copy mode requires Pi's fullscreen TUI.");
  expect(h.copy.enter()).toBe(false);
  expect(h.copy.active).toBe(false);
  expect(h.copy.status()).toBeUndefined();
  expect(h.copy.decoration()).toBeUndefined();
  expect(h.notes).toEqual([
    { text: "Copy mode requires Pi's fullscreen TUI.", type: "warning" },
  ]);
  expect(h.activeCalls).toEqual([]);
  expect(h.copy.handleInput("j")).toBe(false);
});

test("exits with Esc, q, or Ctrl-C and clears status", () => {
  for (const key of ["\x1b", "q", "\x03"]) {
    const h = setup();
    h.copy.enter();
    expect(h.copy.handleInput(key)).toBe(true);
    expect(h.copy.active).toBe(false);
    expect(h.copy.status()).toBeUndefined();
    expect(h.activeCalls).toEqual([true, false]);
    expect(h.copy.status()).toBeUndefined();
  }
});

test("cancels pending keys and leaves visual mode before escaping out", () => {
  const h = setup({ lines: ["alpha beta"] });
  h.copy.enter();
  h.press("d");
  expect(h.copy.status()?.label).toBe("COPY MODE · d");
  h.press("\x1b");
  expect(h.copy.active).toBe(true);
  expect(h.copy.status()?.label).toBe("COPY MODE · NORMAL");
  h.press("v");
  expect(h.copy.status()?.label).toBe("COPY MODE · VISUAL");
  h.press("\x1b");
  expect(h.copy.active).toBe(true);
  expect(h.copy.status()?.label).toBe("COPY MODE · NORMAL");
  h.press("\x1b");
  expect(h.copy.active).toBe(false);
});

test("runs motions, counts, find, and word/text objects through the engine", () => {
  const h = setup({ lines: ["alpha beta gamma", "second line"] });
  h.copy.enter();
  h.press("w");
  expect(h.copy.cursor).toEqual({ line: 0, col: 6 });
  h.press("2", "w");
  expect(h.copy.cursor).toEqual({ line: 1, col: 0 });
  h.press("b");
  expect(h.copy.cursor).toEqual({ line: 0, col: 11 });
  h.press("g", "g");
  expect(h.copy.cursor).toEqual({ line: 0, col: 0 });
  h.press("G");
  expect(h.copy.cursor).toEqual({ line: 1, col: 0 });
  h.press("0", "d", "i", "w"); // edit command: refused
  expect(h.copy.cursor).toEqual({ line: 1, col: 0 });
  expect(h.notes.at(-1)?.text).toContain("read-only");

  const commas = setup({ lines: ["alpha, beta"] });
  commas.copy.enter();
  commas.press("f", ",");
  expect(commas.copy.cursor).toEqual({ line: 0, col: 5 });
  commas.press("f", ","); // no further match
  expect(commas.copy.cursor).toEqual({ line: 0, col: 5 });
  commas.press(";");
  expect(commas.copy.cursor).toEqual({ line: 0, col: 5 });
  commas.press("0", "t", ",");
  expect(commas.copy.cursor).toEqual({ line: 0, col: 4 });
});

test("visual character selection copies with y and stays in copy mode", () => {
  const h = setup({ lines: ["alpha beta", "gamma delta"] });
  h.copy.enter();
  h.press("v", "l", "l");
  expect(h.copy.status()?.label).toBe("COPY MODE · VISUAL");
  expect(h.copy.decoration()?.state.mode).toBe("visual");
  h.press("y");
  expect(h.copies).toEqual([{ text: "alp", linewise: false }]);
  expect(h.copy.active).toBe(true);
  expect(h.copy.status()?.label).toBe("COPY MODE · NORMAL");
  expect(h.copy.cursor).toEqual({ line: 0, col: 0 });
});

test("visual line and block selections preserve their register shape", () => {
  const line = setup({ lines: ["alpha beta", "gamma delta"] });
  line.copy.enter();
  line.press("V", "j", "y");
  expect(line.copies).toEqual([
    { text: "alpha beta\ngamma delta", linewise: true },
  ]);
  expect(line.scrolls).toEqual([1, 0]);

  const block = setup({ lines: ["abcd", "efgh", "ijkl"] });
  block.copy.enter();
  block.press("\x16", "l", "j", "y");
  expect(block.copies).toEqual([
    { text: "ab\nef", linewise: false, block: true, width: 2 },
  ]);
  expect(block.copies[0].block).toBe(true);
});

test("yanks operators and objects without changing the transcript", () => {
  const h = setup({ lines: ["foo bar baz", "qux quux"] });
  h.copy.enter();
  h.press("y", "i", "w");
  expect(h.copies.at(-1)?.text).toBe("foo");
  h.press("y", "y");
  expect(h.copies.at(-1)).toEqual({ text: "foo bar baz", linewise: true });
  h.press("y", "a", "w");
  expect(h.copies.at(-1)?.text).toBe("foo ");
});

test("refuses every editing, paste, undo, repeat, insert/replace and quit command", () => {
  const h = setup({ lines: ["alpha beta", "gamma delta"] });
  h.copy.enter();
  const check = () => {
    expect(h.copy.cursor).toEqual({ line: 0, col: 0 });
    expect(h.copy.active).toBe(true);
    expect(h.copy.status()?.label).toBe("COPY MODE · NORMAL");
    expect(h.notes.at(-1)?.text).toContain("read-only");
  };
  h.press("d", "w");
  check();
  h.press("x");
  check();
  h.press("i");
  check();
  h.press("a");
  check();
  h.press("o");
  check();
  h.press("R");
  check();
  h.press("p");
  check();
  h.press("u");
  check();
  h.press(".");
  check();
  h.press("Z", "Z");
  check();
  // Visual edit keeps the selection intact.
  h.press("v", "l");
  h.press("d");
  expect(h.copy.status()?.label).toBe("COPY MODE · VISUAL");
  expect(h.copy.decoration()?.state.anchor).toEqual({ line: 0, col: 0 });
  expect(h.notes.at(-1)?.text).toContain("read-only");
  h.press("y");
  expect(h.copies.at(-1)?.text).toBe("al");
});

test("refuses Ex commands with a notice and swallows unknown special keys", () => {
  const h = setup();
  h.copy.enter();
  h.press(":");
  expect(h.notes.at(-1)?.text).toContain("Ex commands");
  expect(h.copy.active).toBe(true);
  expect(h.copy.handleInput("\x1b[A")).toBe(true);
  expect(h.copy.cursor).toEqual({ line: 0, col: 0 });
  expect(h.copy.status()?.label).toBe("COPY MODE · NORMAL");
});

test("supports literal search queries, confirmation, cancel, and n/N", () => {
  const h = setup({ lines: ["plain", "needle one", "other", "needle two"] });
  h.copy.enter();
  h.press("/");
  expect(h.copy.status()?.label).toBe("COPY MODE · /");
  h.typeText("need");
  expect(h.copy.status()?.label).toBe("COPY MODE · /need");
  h.press("\x7f");
  expect(h.copy.status()?.label).toBe("COPY MODE · /nee");
  h.press("\x1b");
  expect(h.copy.status()?.label).toBe("COPY MODE · NORMAL");
  expect(h.copy.cursor).toEqual({ line: 0, col: 0 });
  h.typeText("/needle");
  expect(h.copy.status()?.label).toBe("COPY MODE · /needle");
  h.press("\r");
  expect(h.copy.cursor.line).toBe(1);
  expect(h.copy.cursor.col).toBe(0);
  expect(h.copy.status()?.label).toBe("COPY MODE · NORMAL");
  h.press("n");
  expect(h.copy.cursor.line).toBe(3);
  h.press("N");
  expect(h.copy.cursor.line).toBe(1);
  h.press("*"); // no word? finds needle-like word under cursor? status stays normal
  expect(h.copy.active).toBe(true);
});

test("scroll keys move the cursor by pages and keep it visible", () => {
  const h = setup({
    lines: Array.from({ length: 10 }, (_, i) => `line ${i}`),
    height: 4,
  });
  h.copy.enter();
  expect(h.copy.cursor.line).toBe(3);
  h.press("\x04"); // Ctrl-D half page (2)
  expect(h.copy.cursor.line).toBe(5);
  expect(h.scrolls).toEqual([2]);
  h.press("\x15"); // Ctrl-U
  expect(h.copy.cursor.line).toBe(3);
  h.press("\x06"); // Ctrl-F page (height - 2 = 2? see impl)
  expect(h.copy.active).toBe(true);
  h.press("G");
  expect(h.copy.cursor.line).toBe(9);
  expect(h.scrolls.at(-1)).toBe(6);
  h.press("g", "g");
  expect(h.copy.cursor.line).toBe(0);
  expect(h.scrolls.at(-1)).toBe(0);
});

test("re-enables follow when already at the end with follow suppressed", () => {
  const h = setup({
    lines: Array.from({ length: 10 }, (_, i) => `line ${i}`),
    top: 6,
    height: 4,
    following: false,
  });
  h.copy.enter();
  expect(h.copy.cursor.line).toBe(9);
  h.press("G");
  expect(h.scrolls).toEqual([6]);
  expect(h.state.following).toBe(true);
});

test("H, M, L use the visible viewport", () => {
  const h = setup({
    lines: Array.from({ length: 10 }, (_, i) => `line ${i}`),
    top: 2,
    height: 4,
  });
  h.copy.enter();
  expect(h.copy.cursor.line).toBe(5);
  h.press("H");
  expect(h.copy.cursor.line).toBe(2);
  h.press("M");
  expect(h.copy.cursor.line).toBe(3);
  h.press("L");
  expect(h.copy.cursor.line).toBe(5);
});

test("clamps safely when the transcript shrinks or disappears", () => {
  const h = setup({ lines: ["a", "b", "c"], height: 3 });
  h.copy.enter();
  expect(h.copy.cursor.line).toBe(2);
  h.setLines(["only"]);
  h.press("\x1b[A"); // unknown key still clamps the cursor to the new lines
  expect(h.copy.cursor).toEqual({ line: 0, col: 0 });
  h.setError("The transcript is empty.");
  h.press("j");
  expect(h.copy.active).toBe(false);
  expect(h.notes.at(-1)).toEqual({
    text: "The transcript is empty.",
    type: "warning",
  });
});

test("swallows paste chunks and ignores key releases", () => {
  const h = setup();
  h.copy.enter();
  h.press("\x1b[200~");
  h.typeText("hello");
  h.press("\x1b[201~");
  expect(h.copy.cursor).toEqual({ line: 0, col: 0 });
  expect(h.copy.active).toBe(true);
  expect(h.copy.handleInput("\x1b[100;5:3u")).toBe(true); // Ctrl-D release
  expect(h.scrolls).toEqual([]);
  expect(h.copy.cursor).toEqual({ line: 0, col: 0 });
  // Pasting start and end in one chunk.
  h.press("l", "\x1b[200~abc\x1b[201~");
  expect(h.copy.cursor).toEqual({ line: 0, col: 1 });
});

test("forwards z folds to the host and warns once when unavailable", () => {
  const withFold = setup({ fold: true });
  withFold.copy.enter();
  withFold.press("z", "a");
  expect(withFold.folds).toEqual([["toggle", false]]);
  withFold.press("z", "R");
  expect(withFold.folds.at(-1)).toEqual(["open", true]);

  const withoutFold = setup();
  withoutFold.copy.enter();
  withoutFold.press("z", "o");
  withoutFold.press("z", "c");
  expect(withoutFold.notes.filter((n) => /fold/i.test(n.text))).toHaveLength(1);
  expect(withoutFold.copy.active).toBe(true);
});

test("support arrow keys in normal mode", () => {
  const h = setup({
    lines: ["alpha beta", "gamma delta", "epsilon zeta"],
    height: 1,
  });
  h.copy.enter();
  expect(h.copy.cursor).toEqual({ line: 0, col: 0 });
  h.press("\x1b[B");
  expect(h.copy.cursor).toEqual({ line: 1, col: 0 });
  h.press("\x1b[C");
  expect(h.copy.cursor).toEqual({ line: 1, col: 1 });
  h.press("\x1b[A");
  expect(h.copy.cursor).toEqual({ line: 0, col: 1 });
  h.press("\x1b[D");
  expect(h.copy.cursor).toEqual({ line: 0, col: 0 });
  h.press("2", "\x1b[C");
  expect(h.copy.cursor).toEqual({ line: 0, col: 2 });
  h.press("\x1bOC");
  expect(h.copy.cursor).toEqual({ line: 0, col: 3 });
});

test("support arrow keys in visual mode", () => {
  const h = setup({ lines: ["alpha beta", "gamma delta"], height: 1 });
  h.copy.enter();
  h.press("v", "\x1b[C", "\x1b[C", "y");
  expect(h.copies).toEqual([{ text: "alp", linewise: false }]);
  expect(h.copy.active).toBe(true);
});

test("keeps the cursor on the same line when rows above it change", () => {
  const h = setup({
    lines: Array.from({ length: 10 }, (_, i) => `line ${i}`),
    height: 5,
  });
  h.copy.enter();
  expect(h.copy.cursor).toEqual({ line: 4, col: 0 });
  h.setLines(Array.from({ length: 8 }, (_, i) => `line ${i + 2}`));
  h.press("y", "y");
  expect(h.copies.at(-1)).toEqual({ text: "line 4", linewise: true });
});

test("maps a stale status to undefined after exit", () => {
  const h = setup({ lines: ["alpha"] });
  h.copy.enter();
  const status = h.copy.status();
  expect(status?.label).toBe("COPY MODE · NORMAL");
  h.press("q");
  expect(h.copy.status()).toBeUndefined();
});
