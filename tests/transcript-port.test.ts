import { expect, test } from "bun:test";
import {
  findTranscriptBox,
  plainLines,
  readTranscript,
  transcriptCompatibilityIssue,
} from "../src/transcript/port.ts";

type Rect = { x: number; y: number; width: number; height: number };

const rect = (x: number, y: number, width: number, height: number): Rect => ({
  x,
  y,
  width,
  height,
});

type FakeScroll = {
  scrollTop: number;
  viewportHeight: number;
  calls: { row: number; options: unknown }[];
  scrollTo(row: number, options?: { disableFollow?: boolean }): void;
};

function fakeScroll(scrollTop = 0, viewportHeight = 10): FakeScroll {
  const calls: { row: number; options: unknown }[] = [];
  return {
    scrollTop,
    viewportHeight,
    calls,
    scrollTo(row, options) {
      this.scrollTop = row;
      calls.push({ row, options });
    },
  };
}

function layoutOf(options: {
  lines?: readonly string[];
  scroll?: FakeScroll;
  rect?: Rect;
  clip?: Rect;
  extraFirst?: boolean;
}) {
  const scroll = options.scroll ?? fakeScroll();
  const lines = options.lines ?? ["one", "two"];
  const box = {
    component: {},
    rect: options.rect ?? rect(0, 0, 40, 10),
    clip: options.clip ?? rect(0, 0, 40, 10),
    scrollView: scroll,
    scrollContentLines: lines,
    children: [],
  };
  const children = options.extraFirst
    ? [
        {
          component: {},
          rect: rect(0, 0, 40, 2),
          clip: rect(0, 0, 40, 2),
          scrollView: fakeScroll(0, 2),
          scrollContentLines: ["decoy"],
          children: [],
        },
        box,
      ]
    : [box];
  return {
    layout: {
      root: {
        component: {},
        rect: rect(0, 0, 40, 24),
        clip: rect(0, 0, 40, 24),
        children,
      },
      primaryScrollView: scroll,
    },
    scroll,
    box,
  };
}

const tuiOf = (layout: unknown, mode = "fullscreen") => ({
  mode,
  currentLayout: layout,
});

test("plainLines strips ANSI, trims trailing spaces/tabs, and keeps indentation", () => {
  const lines = [
    "\x1b[31mhello\x1b[0m  \t",
    "  indented  ",
    "wide 中文 👩‍💻   ",
    "\x1b[1m\x1b[0m",
  ];
  expect(plainLines(lines)).toEqual([
    "hello",
    "  indented",
    "wide 中文 👩‍💻",
    "",
  ]);
  // Cached per rendered lines array.
  expect(plainLines(lines)).toBe(plainLines(lines));
});

test("reads fullscreen transcript lines, viewport, and scrollTo with follow disabled", () => {
  const { layout, scroll } = layoutOf({
    lines: ["\x1b[32malpha\x1b[0m  ", "beta  "],
    scroll: fakeScroll(1, 1),
  });
  const got = readTranscript(tuiOf(layout));
  expect(got.error).toBeUndefined();
  if (!got.view) throw new Error("expected a transcript view");
  const view = got.view;
  expect(view.styled).toEqual(["\x1b[32malpha\x1b[0m  ", "beta  "]);
  expect(view.lines).toEqual(["alpha", "beta"]);
  expect(view.scrollTop).toBe(1);
  expect(view.viewportHeight).toBe(1);
  scroll.scrollTop = 0;
  expect(view.scrollTop).toBe(0);
  view.scrollTo(0);
  expect(scroll.calls).toEqual([{ row: 0, options: { disableFollow: true } }]);
});

test("re-enables follow when scrolling to the transcript end", () => {
  const lines = Array.from({ length: 20 }, (_, i) => `line ${i}`);
  const { layout, scroll } = layoutOf({
    lines,
    scroll: fakeScroll(0, 5),
  });
  const got = readTranscript(tuiOf(layout));
  if (!got.view) throw new Error("expected a transcript view");
  const view = got.view;
  view.scrollTo(15); // maxScrollTop = 20 - 5
  expect(scroll.calls).toEqual([{ row: 15, options: undefined }]);
  view.scrollTo(99);
  expect(scroll.calls.at(-1)).toEqual({ row: 15, options: undefined });
  view.scrollTo(14);
  expect(scroll.calls.at(-1)).toEqual({
    row: 14,
    options: { disableFollow: true },
  });
});

test("selects the primary scroll view even when another scroll box comes first", () => {
  const { layout, scroll } = layoutOf({
    lines: ["main"],
    scroll: fakeScroll(0, 8),
    extraFirst: true,
  });
  const found = findTranscriptBox(layout);
  expect(found?.scrollView).toBe(scroll);
  expect(found?.lines).toEqual(["main"]);
  expect(readTranscript(tuiOf(layout)).view?.lines).toEqual(["main"]);
});

test("reports regular mode separately", () => {
  const { layout } = layoutOf({});
  expect(readTranscript(tuiOf(layout, "regular"))).toEqual({
    error: "regular",
  });
});

test.each([
  ["missing tui", undefined],
  ["unknown mode", tuiOf(undefined, "print")],
  ["missing layout", { mode: "fullscreen" }],
  ["layout without root", { mode: "fullscreen", currentLayout: {} }],
  [
    "no matching primary box",
    tuiOf({
      ...layoutOf({ extraFirst: true }).layout,
      primaryScrollView: fakeScroll(),
    }),
  ],
])("reports unavailable for %s", (_name, tui) => {
  expect(readTranscript(tui)).toEqual({ error: "unsupported" });
});

test("rejects malformed scroll view declarations", () => {
  const { layout, box, scroll } = layoutOf({});
  // A primary scroll view that does not match the box is unsupported.
  const other = fakeScroll();
  expect(
    readTranscript(tuiOf({ ...layout, primaryScrollView: other })),
  ).toEqual({ error: "unsupported" });

  // Invalid lines array.
  const badLines = {
    ...layout,
    root: {
      ...layout.root,
      children: [{ ...box, scrollContentLines: ["ok", 3] }],
    },
  };
  expect(readTranscript(tuiOf(badLines))).toEqual({ error: "unsupported" });

  // Invalid viewport dimensions.
  const badRect = {
    ...layout,
    root: {
      ...layout.root,
      children: [{ ...box, rect: rect(0, 0, Number.NaN, 10) }],
    },
  };
  expect(readTranscript(tuiOf(badRect))).toEqual({ error: "unsupported" });

  // Invalid scrollTo.
  const badScroll = { ...scroll, scrollTo: undefined };
  const badScrollLayout = {
    ...layout,
    primaryScrollView: badScroll,
    root: {
      ...layout.root,
      children: [{ ...box, scrollView: badScroll }],
    },
  };
  expect(readTranscript(tuiOf(badScrollLayout))).toEqual({
    error: "unsupported",
  });
});

test("reports an empty transcript", () => {
  const { layout } = layoutOf({ lines: [] });
  expect(readTranscript(tuiOf(layout))).toEqual({ error: "empty" });
});

test("reports unsupported when the transcript viewport is clipped to zero", () => {
  const { layout } = layoutOf({
    rect: rect(0, 0, 40, 10),
    clip: rect(0, 20, 40, 10),
  });
  expect(readTranscript(tuiOf(layout))).toEqual({ error: "unsupported" });
});

test("describes changed transcript API endpoints for compatibility warnings", () => {
  const { layout, box } = layoutOf({});
  expect(transcriptCompatibilityIssue(tuiOf(layout))).toBeUndefined();
  expect(
    transcriptCompatibilityIssue(tuiOf(layout, "regular")),
  ).toBeUndefined();

  expect(
    transcriptCompatibilityIssue({ mode: "fullscreen", currentLayout: {} }),
  ).toEqual({
    endpoint: "TuiAltScreen.currentLayout.root",
    detail: expect.stringContaining("root"),
  });

  const badBox = {
    ...layout,
    root: {
      ...layout.root,
      children: [{ ...box, scrollContentLines: ["ok", 3] }],
    },
  };
  expect(transcriptCompatibilityIssue(tuiOf(badBox))).toEqual({
    endpoint: "TuiAltScreen.currentLayout.root",
    detail: expect.stringContaining("scrollContentLines"),
  });
});
