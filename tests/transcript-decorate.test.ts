import { expect, test } from "bun:test";
import {
  CURSOR_MARKER,
  stripTerminalSequences,
  visibleWidth,
} from "@earendil-works/pi-tui";
import type { State } from "../src/engine/engine.ts";
import { columnAt, decorateScreen } from "../src/transcript/decorate.ts";

type Rect = { x: number; y: number; width: number; height: number };
const rect = (x: number, y: number, width: number, height: number): Rect => ({
  x,
  y,
  width,
  height,
});

function layoutOf(
  lines: readonly string[],
  options: {
    scrollTop?: number;
    rect?: Rect;
    clip?: Rect;
  } = {},
) {
  const scrollView = {
    scrollTop: options.scrollTop ?? 0,
    viewportHeight: 10,
    scrollTo() {},
  };
  const box = {
    component: {},
    rect: options.rect ?? rect(0, 0, 40, 10),
    clip: options.clip ?? rect(0, 0, 40, 10),
    scrollView,
    scrollContentLines: lines,
    children: [],
  };
  return {
    root: {
      component: {},
      rect: rect(0, 0, 40, 24),
      clip: rect(0, 0, 40, 24),
      children: [box],
    },
    primaryScrollView: scrollView,
  };
}

const normal = (): State => ({ mode: "normal", keys: [] });
const visual = (line: number, col: number): State => ({
  mode: "visual",
  keys: [],
  anchor: { line, col },
});

test("columnAt maps UTF-16 offsets to terminal columns, including wide graphemes", () => {
  expect(columnAt("abc", 0)).toBe(0);
  expect(columnAt("abc", 2)).toBe(2);
  expect(columnAt("abc", 3)).toBe(3);
  expect(columnAt("a中b", 0)).toBe(0);
  expect(columnAt("a中b", 1)).toBe(1);
  expect(columnAt("a中b", 2)).toBe(3);
  expect(columnAt("a中b", 3)).toBe(4);
  const emoji = "a👩‍💻b";
  const b = emoji.indexOf("b");
  expect(columnAt(emoji, 1)).toBe(1);
  expect(columnAt(emoji, b)).toBe(1 + visibleWidth("👩‍💻"));
  expect(columnAt("abc", 99)).toBe(3);
});

test("returns the original screen unchanged when inactive or layout is missing", () => {
  const screen = ["hello", "world"];
  expect(decorateScreen(screen, undefined, undefined)).toBe(screen);
  expect(
    decorateScreen(screen, undefined, {
      state: normal(),
      cursor: { line: 0, col: 0 },
    }),
  ).toBe(screen);
  const layout = layoutOf(screen);
  expect(decorateScreen(screen, layout, undefined)).toBe(screen);
  const bad = {
    root: { rect: rect(0, 0, 1, 1), clip: rect(0, 0, 1, 1), children: [] },
  };
  expect(
    decorateScreen(screen, bad, {
      state: normal(),
      cursor: { line: 0, col: 0 },
    }),
  ).toBe(screen);
});

test("highlights a character visual selection in reverse and underlines the cursor inside it", () => {
  const screen = ["hello world", "second line"];
  const layout = layoutOf(screen);
  const out = decorateScreen(screen, layout, {
    state: visual(0, 0),
    cursor: { line: 0, col: 4 },
  });
  expect(out[0]).toBe("\x1b[7mhell\x1b[4mo\x1b[24m\x1b[27m world");
  expect(out[1]).toBe("second line");
  expect(stripTerminalSequences(out[0])).toBe("hello world");
});

test("draws the cursor with reverse and underline outside a selection", () => {
  const screen = ["hello", "world"];
  const layout = layoutOf(screen);
  const out = decorateScreen(screen, layout, {
    state: normal(),
    cursor: { line: 0, col: 2 },
  });
  expect(out[0]).toBe("he\x1b[7m\x1b[4ml\x1b[24m\x1b[27mlo");
  expect(out[1]).toBe("world");
});

test("highlights wide and emoji columns at the right cells", () => {
  const line = "a中b👩‍💻c";
  const screen = [line];
  const layout = layoutOf(screen);
  // Select from 中 (index 1) through b (index 2).
  const out = decorateScreen(screen, layout, {
    state: visual(0, 1),
    cursor: { line: 0, col: 2 },
  });
  const plain = stripTerminalSequences(out[0]);
  expect(plain).toBe(line);
  expect(out[0]).toBe("a\x1b[7m中\x1b[4mb\x1b[24m\x1b[27m👩‍💻c");
  // Emoji cursor alone spans its full two-column width.
  const c = decorateScreen(screen, layout, {
    state: normal(),
    cursor: { line: 0, col: line.indexOf("👩‍💻") },
  });
  expect(c[0]).toContain(`\x1b[7m\x1b[4m👩‍💻\x1b[24m\x1b[27m`);
});

test("highlights visual line selections, including an empty line cell", () => {
  const screen = ["alpha", "", "omega", "tail"];
  const layout = layoutOf(screen);
  const out = decorateScreen(screen, layout, {
    state: { mode: "vline", keys: [], anchor: { line: 0, col: 0 } },
    cursor: { line: 2, col: 0 },
  });
  expect(out[0]).toBe("\x1b[7malpha\x1b[27m");
  expect(out[1]).toBe("\x1b[7m \x1b[27m");
  expect(out[2]).toBe("\x1b[7m\x1b[4mo\x1b[24mmega\x1b[27m");
  expect(out[3]).toBe("tail");
  const emptyCursor = decorateScreen(["", "next"], layoutOf(["", "next"]), {
    state: normal(),
    cursor: { line: 0, col: 0 },
  });
  expect(emptyCursor[0]).toBe("\x1b[7m\x1b[4m \x1b[24m\x1b[27m");
});

test("highlights a rectangular visual block per line", () => {
  const screen = ["abcd", "efgh", "ijkl"];
  const layout = layoutOf(screen);
  const out = decorateScreen(screen, layout, {
    state: {
      mode: "vblock",
      keys: [],
      anchor: { line: 0, col: 1 },
      columns: undefined,
    },
    cursor: { line: 2, col: 2 },
  } as { state: State; cursor: { line: number; col: number } });
  // Block from columns 1..2 (b/c, f/g, j/k) across rows.
  expect(out[0]).toBe("a\x1b[7mbc\x1b[27md");
  expect(out[1]).toBe("e\x1b[7mfg\x1b[27mh");
  expect(out[2]).toBe("i\x1b[7mj\x1b[4mk\x1b[24m\x1b[27ml");
});

test("respects box offsets, clipping, and scroll position", () => {
  const lines = ["line 0", "line 1", "line 2", "line 3"];
  const layout = layoutOf(lines, {
    scrollTop: 1,
    rect: rect(2, 3, 10, 3),
    clip: rect(2, 3, 10, 3),
  });
  const screen = [
    "outside",
    "outside",
    "outside",
    "  line 1",
    "  line 2",
    "  line 3",
  ];
  const out = decorateScreen(screen, layout, {
    state: { mode: "vline", keys: [], anchor: { line: 0, col: 0 } },
    cursor: { line: 1, col: 0 },
  });
  // line 0 is scrolled above and not drawn.
  expect(out[3]).toContain("\x1b[7m");
  expect(out[4]).toBe("  line 2");
  // line 3 is not selected and the rows below stay unchanged.
  expect(out[5]).toBe("  line 3");
  // Selection starts at box x=2, so the two leading spaces stay untouched.
  expect(out[3].startsWith("  \x1b[7m")).toBe(true);
});

test("reapplies styling after an ANSI reset inside a selection", () => {
  const screen = ["\x1b[31mhello\x1b[0m world"];
  const layout = layoutOf(screen);
  const out = decorateScreen(screen, layout, {
    state: visual(0, 0),
    cursor: { line: 0, col: 6 },
  });
  expect(out[0]).toContain("\x1b[7m");
  expect(out[0]).toContain("\x1b[0m");
  // The reset lies inside the selection, so reverse video resumes after it.
  expect(out[0].split("\x1b[0m")[1]).toContain("\x1b[7m");
  expect(stripTerminalSequences(out[0])).toBe("hello world");
});

test("treats literal paste-marker text in the transcript as ordinary characters", () => {
  const screen = ["[paste #1] x"];
  const out = decorateScreen(screen, layoutOf(screen), {
    state: visual(0, 0),
    cursor: { line: 0, col: 1 },
  });
  expect(out[0]).toBe("\x1b[7m[\x1b[4mp\x1b[24m\x1b[27maste #1] x");
});

test("skips image rows and clamps out-of-range cursors safely", () => {
  const image = "\x1b_Ga=T;AAAA\x1b\\";
  const layout = layoutOf([image, "text"]);
  const out = decorateScreen([image, "text"], layout, {
    state: visual(0, 0),
    cursor: { line: 99, col: 99 },
  });
  expect(out[0]).toBe(image);
  expect(out[1]).toContain("\x1b[4m"); // cursor on the last line's last character
});

test("hardware cursor mode positions Pi's CURSOR_MARKER and strips stale markers", () => {
  const screen = [`al${CURSOR_MARKER}pha`, "beta"];
  const out = decorateScreen(
    screen,
    layoutOf(screen),
    { state: normal(), cursor: { line: 1, col: 2 } },
    { hardwareCursor: true },
  );
  expect(out[0]).toBe("alpha");
  expect(out[1]).toBe(`be${CURSOR_MARKER}ta`);
  expect(visibleWidth(out[1].slice(0, out[1].indexOf(CURSOR_MARKER)))).toBe(2);
});

test("hardware cursor mode keeps the whole Visual selection reverse-video", () => {
  const screen = ["hello world"];
  const layout = layoutOf(screen);
  const forward = decorateScreen(
    screen,
    layout,
    { state: visual(0, 0), cursor: { line: 0, col: 4 } },
    { hardwareCursor: true },
  );
  expect(forward[0]).toBe(`\x1b[7mhell${CURSOR_MARKER}o\x1b[27m world`);
  expect(forward[0]).not.toContain("\x1b[4m");
  const backward = decorateScreen(
    ["hello"],
    layoutOf(["hello"]),
    { state: visual(0, 4), cursor: { line: 0, col: 2 } },
    { hardwareCursor: true },
  );
  expect(backward[0]).toBe(`he\x1b[7m${CURSOR_MARKER}llo\x1b[27m`);
});

test("hardware cursor marker maps wide characters and empty-line offsets", () => {
  const wide = decorateScreen(
    ["a中b"],
    layoutOf(["a中b"]),
    { state: normal(), cursor: { line: 0, col: 2 } },
    { hardwareCursor: true },
  );
  expect(wide[0]).toBe(`a中${CURSOR_MARKER}b`);
  const empty = decorateScreen(
    [""],
    layoutOf([""], {
      rect: rect(2, 0, 10, 5),
      clip: rect(2, 0, 10, 5),
    }),
    { state: normal(), cursor: { line: 0, col: 0 } },
    { hardwareCursor: true },
  );
  expect(empty[0]).toBe(`  ${CURSOR_MARKER}`);
});
