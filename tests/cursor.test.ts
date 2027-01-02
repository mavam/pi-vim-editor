import { expect, test } from "bun:test";
import { CustomEditor } from "@earendil-works/pi-coding-agent";
import {
  Container,
  CURSOR_MARKER,
  renderFakeCursor,
  TuiAltScreen,
  TuiMainScreen,
  visibleWidth,
} from "@earendil-works/pi-tui";
import { attach } from "../src/prompt/attach.ts";
import {
  type CursorShapes,
  cursorFor,
  cursorShapes,
} from "../src/prompt/cursor.ts";
import { keybindings, theme, tui } from "./fixtures.ts";

// Pi's software cursor right after the focus marker, an APC.
const SOFTWARE_CURSOR = new RegExp(
  `${CURSOR_MARKER.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")}\x1b_pi:fc\x07`,
);

const DEFAULTS = cursorShapes(true) as CursorShapes;

function setup(shapes = DEFAULTS) {
  const writes: string[] = [];
  let hardware = true;
  const host = {
    ...tui,
    terminal: {
      ...tui.terminal,
      write: (text: string) => writes.push(text),
      start: () => {
        writes.push("start");
      },
      stop: () => {
        writes.push("stop");
      },
    },
    getShowHardwareCursor: () => hardware,
  };
  const kb = keybindings();
  const editor = new CustomEditor(host as never, theme as never, kb);
  editor.focused = true;
  const cursor = cursorFor(editor, host as never, shapes);
  if (!cursor) throw new Error("Expected cursor support for CustomEditor");
  attach(
    editor,
    kb,
    {
      register: undefined,
      notify() {},
      copy() {},
      quit() {},
      position: "bottom-right",
      paint: (_insert, text) => text,
    },
    cursor.render,
  );
  const render = () => editor.render(40);
  const type = (...keys: string[]) => {
    for (const key of keys) editor.handleInput(key);
    return render();
  };
  return {
    editor,
    cursor,
    host,
    writes,
    render,
    type,
    hardware: (enabled: boolean) => {
      hardware = enabled;
    },
  };
}

test("uses a bar for INSERT, underline for REPLACE, and block for NORMAL and Visual", () => {
  const { editor, type, writes, render, cursor } = setup();
  editor.setText("abc\ndef");
  render();
  type("\x1b");
  type("v");
  type("V");
  type("\x16");
  type("\x1b", "R");
  type("\x1b", "i");
  render();
  expect(writes).toEqual(["\x1b[6 q", "\x1b[2 q", "\x1b[4 q", "\x1b[6 q"]);
  editor.onSubmit = () => {};
  type("\x1b");
  type("\r");
  expect(writes.at(-1)).toBe("\x1b[6 q");
  expect(editor.getText()).toBe("");
  cursor.dispose();
});

test("applies a per-mode style map to every mode, including all Visual modes", () => {
  const shapes = cursorShapes({
    insert: "blinking-bar",
    normal: "blinking-block",
    visual: "reset",
    replace: "blinking-underline",
  });
  if (!shapes) throw new Error("Expected a style map");
  const { editor, type, writes, render, cursor } = setup(shapes);
  editor.setText("abc\ndef");
  render();
  type("\x1b");
  type("v");
  type("\x1b", "V");
  type("\x1b", "\x16");
  type("\x1b", "R");
  type("\x1b", "i");
  // Each type() renders once: V and Ctrl-V keep Visual's shape, so no writes.
  expect(writes).toEqual([
    "\x1b[5 q",
    "\x1b[1 q",
    "\x1b[0 q",
    "\x1b[3 q",
    "\x1b[5 q",
  ]);
  cursor.dispose();
});

test.each([
  [undefined, undefined],
  [false, undefined],
  ["steady-bar", undefined],
  [1, undefined],
  [null, undefined],
  [[], undefined],
  [true, [6, 2, 2, 2, 2, 4]],
  [{}, [6, 2, 2, 2, 2, 4]],
  [{ insert: "blinking-bar" }, [5, 2, 2, 2, 2, 4]],
  [{ visual: "steady-underline" }, [6, 2, 4, 4, 4, 4]],
  [{ normal: "reset", replace: "steady-block" }, [6, 0, 2, 2, 2, 2]],
  [
    { insert: 5, normal: "bar", replace: "toString", other: "reset" },
    [6, 2, 2, 2, 2, 4],
  ],
] as const)(
  "reads cursorShape %j as off, the defaults, or overrides",
  (value, expected) => {
    const shapes = cursorShapes(value);
    expect(
      shapes &&
        (
          ["insert", "normal", "visual", "vline", "vblock", "replace"] as const
        ).map((mode) => shapes[mode]),
    ).toEqual(expected as never);
  },
);

test("copy mode defaults to the same steady block as Visual mode and accepts its own style", () => {
  expect(cursorShapes(true)?.copy).toBe(2);
  expect(cursorShapes({})?.copy).toBe(2);
  expect(cursorShapes({ visual: "blinking-bar" })?.copy).toBe(2);
  expect(cursorShapes({ copy: "blinking-block" })?.copy).toBe(1);
});

test("keeps Pi's fake cursor whole for Pi to drop, preserving the marker, Unicode, layout, and Visual selection", () => {
  const { editor, type, render, cursor } = setup();
  editor.setText("a👩‍💻界é");
  type("\x1b", "0", "l", "i");
  const lines = render();
  expect(lines[1]).toContain(`a${CURSOR_MARKER}${renderFakeCursor("👩‍💻")}`);
  expect(lines[1]).toContain("界é");
  expect(visibleWidth(lines[1])).toBe(40);
  const visual = type("\x1b", "0", "v", "l");
  expect(visual[1]).toContain("\x1b[7ma");
  expect(visual[1]).toContain(CURSOR_MARKER);
  expect(visibleWidth(visual[1])).toBe(40);
  cursor.dispose();
});

test("leaves Pi's software cursor intact when the hardware cursor is hidden", () => {
  const { hardware, writes, render, cursor } = setup();
  hardware(false);
  expect(render()[1]).toMatch(SOFTWARE_CURSOR);
  expect(writes).toEqual([]);
  hardware(true);
  render();
  hardware(false);
  expect(render()[1]).toMatch(SOFTWARE_CURSOR);
  expect(writes).toEqual(["\x1b[6 q", "\x1b[0 q"]);
  cursor.dispose();
});

test.each([
  ["steady-underline", 4],
  ["reset", 0],
] as const)(
  "restores the terminal default on focus loss, even if the editor isn't rendered (REPLACE: %s)",
  (replace, code) => {
    const shapes = cursorShapes({ replace });
    if (!shapes) throw new Error("Expected a style map");
    const { editor, writes, render, type, cursor } = setup(shapes);
    type("\x1b", "R");
    editor.focused = false;
    expect(writes).toEqual([`\x1b[${code} q`, "\x1b[0 q"]);
    render();
    expect(writes).toHaveLength(2);
    editor.focused = true;
    render();
    expect(writes.at(-1)).toBe(`\x1b[${code} q`);
    cursor.dispose();
  },
);

test("restores before yielding the terminal and reapplies after resume", () => {
  const { host, writes, render, cursor } = setup();
  render();
  host.terminal.stop();
  expect(writes).toEqual(["\x1b[6 q", "\x1b[0 q", "stop"]);
  // Fullscreen renders once more after stopping to print the transcript.
  expect(render()[1]).toMatch(SOFTWARE_CURSOR);
  expect(writes).toHaveLength(3);
  host.terminal.start();
  render();
  expect(writes.at(-1)).toBe("\x1b[6 q");
  cursor.dispose();
  cursor.dispose();
  render();
  expect(writes).toEqual([
    "\x1b[6 q",
    "\x1b[0 q",
    "stop",
    "start",
    "\x1b[6 q",
    "\x1b[0 q",
  ]);
});

test("leaves Vim editing available when cursor decoration isn't supported", () => {
  const { editor, host, cursor, type, writes } = setup();
  cursor.dispose();
  Object.defineProperty(editor, "focused", { configurable: false });
  expect(cursorFor(editor, host as never, DEFAULTS)).toBeUndefined();
  type("abc", "\x1b", "0", "x");
  expect(editor.getText()).toBe("bc");
  expect(writes).toEqual([]);
});

test.each(["get", "set"] as const)(
  "preserves earlier accessors and a later %s wrapper",
  (accessor) => {
    const { editor, host, cursor, render, writes } = setup();
    cursor.dispose();
    let focused = true;
    let changes = 0;
    Object.defineProperty(editor, "focused", {
      configurable: true,
      get: () => focused,
      set: (value: boolean) => {
        changes++;
        focused = value;
      },
    });
    const next = cursorFor(editor, host as never, DEFAULTS);
    if (!next) throw new Error("Expected cursor support for accessors");
    next.render("insert", render());
    const stop = host.terminal.stop;
    const laterStop = () => stop();
    host.terminal.stop = laterStop;
    const focus = Object.getOwnPropertyDescriptor(editor, "focused");
    if (!focus) throw new Error("Expected a focus accessor");
    const laterFocus =
      accessor === "get"
        ? () => focus.get?.()
        : (value: boolean) => focus.set?.(value);
    Object.defineProperty(editor, "focused", {
      ...focus,
      [accessor]: laterFocus,
    });
    next.dispose();
    expect(host.terminal.stop).toBe(laterStop);
    expect(Object.getOwnPropertyDescriptor(editor, "focused")?.[accessor]).toBe(
      laterFocus,
    );
    editor.focused = false;
    expect(changes).toBe(1);
    host.terminal.stop();
    expect(writes).toEqual(["\x1b[6 q", "\x1b[0 q", "stop"]);
  },
);

/** A Pi `Terminal` that records output, with start/stop on the prototype. */
class RecordingTerminal {
  output: string[] = [];
  columns = 40;
  rows = 10;
  kittyProtocolActive = false;
  start() {
    this.output.push("start");
  }
  stop() {
    this.output.push("stop");
  }
  async drainInput() {}
  write(data: string) {
    this.output.push(data);
  }
  hideCursor() {}
  showCursor() {}
  moveBy() {}
  clearLine() {}
  clearFromCursor() {}
  clearScreen() {}
  setTitle() {}
  setProgress() {}
  setProgramStatus() {}
}

test.each([
  ["regular", TuiMainScreen],
  ["fullscreen", TuiAltScreen],
] as const)("works with Pi's %s renderer", (_name, Renderer) => {
  const terminal = new RecordingTerminal();
  const ui = new Renderer(terminal as never, true);
  const kb = keybindings();
  const editor = new CustomEditor(ui, theme as never, kb);
  if (ui instanceof TuiAltScreen) {
    const root = new Container();
    root.addChild(editor);
    ui.setLayoutRoot(root);
  } else ui.addChild(editor);
  ui.setFocus(editor);
  ui.start();
  const cursor = cursorFor(editor, ui, DEFAULTS);
  if (!cursor) throw new Error("Expected cursor support for CustomEditor");
  attach(
    editor,
    kb,
    {
      register: undefined,
      notify() {},
      copy() {},
      quit() {},
      position: "bottom-right",
      paint: (_insert, text) => text,
    },
    cursor.render,
  );
  ui.renderNow();
  const frame = terminal.output.findIndex((text) => text.includes("INSERT"));
  expect(terminal.output.indexOf("\x1b[6 q")).toBeLessThan(frame);
  expect(terminal.output[frame]).not.toContain("\x1b[7m");
  // The hardware cursor replaces Pi's fake cursor; text after it stays.
  editor.setText("abcdef");
  editor.handleInput("\x1b[D");
  editor.handleInput("\x1b[D");
  const typed = terminal.output.length;
  ui.renderNow();
  const written = terminal.output.slice(typed).join("");
  expect(written).toContain("abcdef");
  expect(written).not.toContain("\x1b_pi:");
  expect(written).not.toContain("\x1b[7m");
  editor.handleInput("\x1b");
  ui.renderNow();
  expect(terminal.output).toContain("\x1b[2 q");
  ui.stop();
  const stop = terminal.output.lastIndexOf("stop");
  expect(terminal.output[stop - 1]).toBe("\x1b[0 q");
  // Fullscreen prints the transcript after stopping: Pi's cursor, no shape.
  const stopped = terminal.output.length;
  ui.renderNow();
  expect(terminal.output.slice(stopped).join("")).not.toMatch(/\[\d q/);
  cursor.dispose();
  expect(Object.hasOwn(terminal, "start")).toBe(false);
  expect(Object.hasOwn(terminal, "stop")).toBe(false);
});
