import { expect, test } from "bun:test";
import {
  apply,
  type Buffer,
  type Effect,
  esc,
  press,
  type State,
  searchInput,
} from "../src/engine/engine.ts";

function run(before: string, keys: string[], pastes?: ReadonlySet<number>) {
  const lines = before.split("\n");
  const line = lines.findIndex((text) => text.includes("|"));
  let buf: Buffer = {
    lines: lines.map((text) => text.replace("|", "")),
    cursor: { line, col: lines[line].indexOf("|") },
    pastes,
  };
  let state: State = { mode: "normal", keys: [] };
  const effects: Effect[] = [];
  for (const key of keys) {
    const result =
      key === "<enter>"
        ? searchInput(state, "confirm", buf)
        : key === "<esc>"
          ? esc(state, buf)
          : key === "<bs>"
            ? searchInput(state, "backspace", buf)
            : press(state, key, buf, undefined);
    state = result.state;
    effects.push(...result.effects);
    buf = apply(buf, result.effects);
  }
  const text = buf.lines
    .map((text, row) =>
      row === buf.cursor.line
        ? `${text.slice(0, buf.cursor.col)}|${text.slice(buf.cursor.col)}`
        : text,
    )
    .join("\n");
  return { text, state, effects };
}

test.each([
  ["|foo Foo foo", ["/", "foo", "<enter>"], "foo Foo |foo"],
  ["foo Foo |foo", ["?", "foo", "<enter>"], "|foo Foo foo"],
  ["|a.* aZZ a.*", ["/", "a.*", "<enter>"], "a.* aZZ |a.*"],
  ["|aaa", ["/", "aa", "<enter>"], "a|aa"],
  ["|a a a", ["2", "/", "a", "<enter>"], "a a |a"],
  ["|a a a", ["/", "a", "<enter>", "4", "n"], "a a |a"],
  ["|a a a", ["?", "a", "<enter>", "N", "n"], "a a |a"],
  ["|a a a", ["/", "a", "<enter>", "?", "<enter>", "n"], "a a |a"],
  ["|a a a", ["/", "a", "<enter>", "/", "x", "<esc>", "n"], "a a |a"],
  ["|a\nb\na\nb", ["/", "a\nb", "<enter>"], "a\nb\n|a\nb"],
  ["|a\n\nb", ["/", "\n", "<enter>"], "a\n|\nb"],
  ["|a é e", ["/", "e", "<enter>"], "a é |e"],
  ["|a é é", ["/", "é", "<enter>"], "a |é é"],
  ["|a 👩‍💻 👩", ["/", "👩", "<enter>"], "a 👩‍💻 |👩"],
  ["|a 👩‍💻", ["/", "💻", "<enter>"], "|a 👩‍💻"],
  ["|a z", ["/", "é", "<bs>", "z", "<enter>"], "a |z"],
  [
    "|a [paste #1 +3 lines] paste",
    ["/", "paste", "<enter>"],
    "a [paste #1 +3 lines] |paste",
  ],
  ["|a [paste #1] z", ["/", "[paste #1]", "<enter>"], "|a [paste #1] z"],
  ["|a [paste #1] z", ["/", "a [paste #1] z", "<enter>"], "|a [paste #1] z"],
  ["|a a", ["f", "a", "/", "a", "<enter>", ";"], "a |a"],
  ["|a / a", ["f", "/"], "a |/ a"],
])("literal search: %s %j", (before, keys, expected) => {
  const result = run(before, keys);
  expect(result.text).toBe(expected);
  expect(
    result.effects.every(
      (effect) => effect.kind === "move" || effect.kind === "message",
    ),
  ).toBe(true);
});

test.each([
  // The keyword: the word under the cursor, from its start, as a whole word.
  ["f|oo foobar foo", ["*"], "foo foobar |foo"],
  ["|foo foo_1 foo", ["*"], "foo foo_1 |foo"],
  ["foo foobar f|oo", ["#"], "|foo foobar foo"],
  ["|漢 漢字 漢", ["*"], "漢 漢字 |漢"],
  // Else the first word after the cursor on the line, even past punctuation.
  ["|  foo x foo", ["*"], "  foo x |foo"],
  ["|... foo ... foo", ["*"], "... foo ... |foo"],
  // Else the run of other non-blank characters there, which Vim searches
  // without word boundaries.
  ["-->\nx -|->", ["*"], "|-->\nx -->"],
  ["foo->bar |->", ["*"], "foo|->bar ->"],
  // `g*` and `g#` find parts of words too.
  ["f|oo foobar foo", ["g", "*"], "foo |foobar foo"],
  ["foo foobar f|oo", ["g", "#"], "foo |foobar foo"],
  ["|漢 漢字 漢", ["g", "*"], "漢 |漢字 漢"],
  // Counts choose the nth match and wrap.
  ["|a a a a", ["2", "*"], "a a |a a"],
  ["a a a |a", ["2", "#"], "a |a a a"],
  ["|a ab a", ["2", "g", "*"], "a ab |a"],
  ["a |a", ["3", "*"], "|a a"],
  ["foo x |foo", ["*"], "|foo x foo"],
  ["foo |bar foo", ["*"], "foo |bar foo"],
  // Pasted blocks are neither keywords nor word characters, and stay opaque.
  ["|[paste #1] foo foo", ["*"], "[paste #1] foo |foo"],
  ["|foo [paste #1]foo", ["*"], "foo [paste #1]|foo"],
  ["|lines [paste #1 +3 lines]", ["*"], "|lines [paste #1 +3 lines]"],
  // A Prepend character (U+0D4E) doesn't merge into a paste marker.
  ["foo \u0d4e[paste #1]fo|o", ["*"], "|foo \u0d4e[paste #1]foo"],
  // `n` and `N` repeat with the whole-word flag and direction.
  ["|foo xfoo foo foo", ["*", "n"], "foo xfoo foo |foo"],
  ["|foo xfoo foo foo", ["*", "N"], "|foo xfoo foo foo"],
  ["foo foo xfoo |foo", ["#", "n"], "|foo foo xfoo foo"],
  ["foo foo xfoo |foo", ["#", "N"], "foo foo xfoo |foo"],
  ["|foo xfoo foo", ["g", "*", "n"], "foo xfoo |foo"],
  // An empty query repeats the flag; a new one drops it.
  ["|foo xfoo foo", ["*", "?", "<enter>"], "|foo xfoo foo"],
  ["|foo xfoo foo", ["*", "/", "foo", "<enter>", "n"], "foo x|foo foo"],
])("word search: %s %j", (before, keys, expected) => {
  const result = run(before, keys, new Set([1]));
  expect(result.text).toBe(expected);
  expect(
    result.effects.every(
      (effect) => effect.kind === "move" || effect.kind === "message",
    ),
  ).toBe(true);
});

test("word search remembers its text, direction, and flag, and reports when there's no word", () => {
  expect(run("f|oo", ["#"]).state.search).toEqual({
    text: "foo",
    direction: -1,
    word: true,
  });
  expect(run("f|oo", ["g", "*"]).state.search).toEqual({
    text: "foo",
    direction: 1,
  });
  expect(run("fo|o", ["*"]).effects).toContainEqual({
    kind: "message",
    text: "Search wrapped around the prompt.",
  });
  for (const before of ["|", "foo |  ", "foo |[paste #1]"]) {
    const result = run(before, ["*"], new Set([1]));
    expect(result.text).toBe(before);
    expect(result.state.search).toBeUndefined();
    expect(result.effects).toEqual([
      { kind: "message", text: "No word under the cursor." },
    ]);
  }
});

test("search reports wrap and failure without changing the cursor; an accepted miss is remembered", () => {
  expect(run("|a", ["/", "a", "<enter>"]).effects).toContainEqual({
    kind: "message",
    text: "Search wrapped around the prompt.",
  });
  const missed = run("|a", ["/", "z", "<enter>"]);
  expect(missed.text).toBe("|a");
  expect(missed.state.search).toEqual({ text: "z", direction: 1 });
  expect(missed.effects).toEqual([
    { kind: "message", text: "Search: no match in the prompt." },
  ]);
  for (const keys of [["/", "<enter>"], ["n"], ["N"]]) {
    expect(run("|a", keys).effects).toEqual([
      { kind: "message", text: "No previous search." },
    ]);
  }
});

test("only registered paste markers are opaque", () => {
  expect(run("|a [paste #1]", ["/", "paste", "<enter>"], new Set()).text).toBe(
    "a [|paste #1]",
  );
});

test.each(["v", "V", "\x16"])(
  "search keeps the %s selection and cancel keeps its anchor",
  (mode) => {
    const found = run("|a a a", [mode, "2", "/", "a", "<enter>"]);
    expect(found.text).toBe("a a |a");
    expect(found.state.anchor).toEqual({ line: 0, col: 0 });
    const cancelled = run("|a a a", [mode, "l", "/", "a", "<esc>"]);
    expect(cancelled.text).toBe("a| a a");
    expect(cancelled.state.anchor).toEqual({ line: 0, col: 0 });
    expect(cancelled.state.mode).not.toBe("normal");
    const star = run("a |b\nb ab b", [mode, "2", "*"]);
    expect(star.text).toBe("a b\nb ab |b");
    expect(star.state.anchor).toEqual({ line: 0, col: 2 });
    expect(star.state.mode).toBe(found.state.mode);
  },
);

test.each(["d", "c", "y", "gu", "gU", "gq", "gw", "2d3", '"+d', ">"])(
  "unsupported %s/search consumes the whole query without edits",
  (operator) => {
    const result = run("|a a", [...operator, "/", ..."ixx", "<enter>"]);
    expect(result.text).toBe("|a a");
    expect(result.state.query).toBeUndefined();
    expect(result.effects).toEqual([
      {
        kind: "message",
        text: "Operator search isn't supported; use Visual search, then an operator.",
      },
    ]);
    for (const keys of ["n", "N", "*", "#", "g*", "g#"]) {
      const cancelled = run("|a a", [...operator, ...keys]);
      expect(cancelled.text).toBe("|a a");
      expect(cancelled.state.keys).toEqual([]);
      expect(cancelled.effects).toEqual(result.effects);
    }
  },
);
