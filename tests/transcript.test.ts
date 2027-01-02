import { expect, test } from "bun:test";
import type { CustomEditor } from "@earendil-works/pi-coding-agent";
import { CURSOR_MARKER, stripTerminalSequences } from "@earendil-works/pi-tui";
import extension from "../src/index.ts";
import type { VimEditorCapability } from "../src/status.ts";
import { keybindings, theme } from "./fixtures.ts";

type Factory = (tui: never, theme: never, kb: never) => CustomEditor;
type Handler = (event: unknown, ctx: unknown) => void;
type InputResult = { consume?: boolean; data?: string } | undefined;
const rect = (x: number, y: number, width: number, height: number) => ({
  x,
  y,
  width,
  height,
});

class FakeTui {
  mode: "fullscreen" | "regular" = "fullscreen";
  overlay = false;
  showHardwareCursor = true;
  renders = 0;
  immediateRenders = 0;
  focused: object | undefined;
  layout: unknown;
  currentLayout: unknown;
  scrollView: {
    scrollTop: number;
    viewportHeight: number;
    followEnd: boolean;
    isFollowingEnd: boolean;
    scrollTo(row: number, opts?: { disableFollow?: boolean }): void;
  };
  terminal: {
    rows: number;
    columns: number;
    writes: string[];
    write(text: string): void;
    start(): void;
    stop(): void;
  };
  box: {
    component: object;
    rect: ReturnType<typeof rect>;
    clip: ReturnType<typeof rect>;
    scrollView: FakeTui["scrollView"];
    scrollContentLines: string[];
    children: object[];
  };

  constructor(lines: string[]) {
    let followingEnd = true;
    const maxTop = () => Math.max(0, this.layoutLines.length - 5);
    const scrollView = {
      scrollTop: 0,
      viewportHeight: 5,
      followEnd: true,
      get isFollowingEnd() {
        return followingEnd;
      },
      scrollTo(row: number, opts?: { disableFollow?: boolean }) {
        const next = Math.max(0, Math.min(maxTop(), Math.trunc(row)));
        const suppressed = opts?.disableFollow === true && next === maxTop();
        followingEnd = !suppressed && next === maxTop();
        this.scrollTop = next;
      },
    };
    this.scrollView = scrollView;
    this.layoutLines = lines;
    this.box = {
      component: {},
      rect: rect(0, 0, 80, 10),
      clip: rect(0, 0, 80, 10),
      scrollView,
      scrollContentLines: lines,
      children: [],
    };
    this.layout = {
      root: {
        component: {},
        rect: rect(0, 0, 80, 24),
        clip: rect(0, 0, 80, 24),
        children: [this.box],
      },
      primaryScrollView: scrollView,
    };
    this.currentLayout = this.layout;
    this.terminal = {
      rows: 24,
      columns: 80,
      writes: [],
      write(text: string) {
        this.writes.push(text);
      },
      start() {},
      stop() {},
    };
  }

  layoutLines: string[];

  setTranscript(lines: string[]) {
    this.layoutLines = lines;
    this.box.scrollContentLines = lines;
  }

  requestRender() {
    this.renders++;
  }
  requestImmediateRender() {
    this.immediateRenders++;
  }
  getFocusedComponent() {
    return this.focused;
  }
  hasOverlay() {
    return this.overlay;
  }
  getShowHardwareCursor() {
    return this.showHardwareCursor;
  }
  extractCursorPosition() {
    return null;
  }
  getPrimaryScrollView() {
    return this.scrollView;
  }
  applySelection(screen: string[], _layout?: unknown) {
    return screen;
  }
}

type HarnessOptions = {
  lines?: string[];
  settings?: unknown;
  showHardwareCursor?: boolean;
  tools?: { get(): boolean; set(value: boolean): void };
};

function harness(options: HarnessOptions = {}) {
  const lines = options.lines ?? [
    "line 0",
    "line 1",
    "line 2",
    "line 3",
    "line 4",
    "line 5",
    "line 6",
    "line 7",
  ];
  let settings = options.settings ?? {};
  const tui = new FakeTui(lines);
  tui.showHardwareCursor = options.showHardwareCursor ?? true;
  const notes: { text: string; type?: string }[] = [];
  const listeners = new Set<(data: string) => InputResult>();
  let factory: Factory | undefined;
  let previous: Factory | undefined;
  let sessionStart: Handler | undefined;
  let sessionShutdown: Handler | undefined;
  let toolsExpanded = false;
  let shutdowns = 0;

  extension({
    getSettings: () => settings,
    on: (event: string, handler: Handler) => {
      if (event === "session_start") sessionStart = handler;
      if (event === "session_shutdown") sessionShutdown = handler;
    },
  } as never);

  const ui = {
    notify(text: string, type?: string) {
      notes.push({ text, type });
    },
    theme: { fg: (_color: string, text: string) => text },
    getEditorComponent: () => previous,
    setEditorComponent(next: Factory) {
      factory = next;
    },
    onTerminalInput(handler: (data: string) => InputResult) {
      listeners.add(handler);
      return () => listeners.delete(handler);
    },
    getToolsExpanded: () => toolsExpanded,
    setToolsExpanded(value: boolean) {
      toolsExpanded = value;
      options.tools?.set(value);
    },
  };

  sessionStart?.(
    {},
    {
      mode: "tui",
      ui,
      shutdown() {
        shutdowns++;
      },
    },
  );
  const createdFactory = factory;
  if (!createdFactory) throw new Error("expected an editor factory");
  const editor = createdFactory(
    tui as never,
    theme as never,
    keybindings() as never,
  );
  tui.focused = editor;
  editor.focused = true;

  const dispatch = (data: string): InputResult => {
    for (const handler of [...listeners]) {
      const result = handler(data);
      if (result?.consume) return result;
    }
    editor.handleInput(data);
    return undefined;
  };
  const status = () =>
    (editor as Record<symbol, VimEditorCapability | undefined>)[
      Symbol.for("pi-vim-editor")
    ]?.status();
  return {
    tui,
    editor,
    notes,
    dispatch,
    status,
    settings(value: unknown) {
      settings = value;
    },
    get shutdowns() {
      return shutdowns;
    },
    shutdown() {
      sessionShutdown?.({}, {});
    },
    cleanup() {
      sessionShutdown?.({}, {});
    },
  };
}

test("enters copy mode with settings copyModeBind and reuses the editor border label", () => {
  const h = harness({
    settings: {
      vimEditor: { indicator: "bottom-left", copyModeBind: "alt+x" },
    },
  });
  try {
    expect(h.dispatch("\x1bv")).toBeUndefined();
    expect(h.status()).toMatchObject({ mode: "insert", label: "INSERT" });
    expect(h.dispatch("\x1bx")).toEqual({ consume: true });
    expect(h.status()).toEqual({
      mode: "normal",
      pending: "",
      label: "COPY MODE · NORMAL",
      copyMode: true,
    });
    const border = stripTerminalSequences(h.editor.render(60).at(-1) ?? "");
    expect(border.startsWith("─ COPY MODE · NORMAL ─")).toBe(true);
    h.dispatch("q");
    expect(h.status()).toEqual({
      mode: "insert",
      pending: "",
      label: "INSERT",
    });
    expect(
      stripTerminalSequences(h.editor.render(60).at(-1) ?? "").startsWith(
        "─ INSERT ─",
      ),
    ).toBe(true);
  } finally {
    h.cleanup();
  }
});

test("copyModeBind defaults to alt+v, accepts arrays, and [] disables it", () => {
  const defaults = harness();
  try {
    expect(defaults.dispatch("\x1bv")).toEqual({ consume: true });
    expect(defaults.status()?.copyMode).toBe(true);
    defaults.dispatch("q");
  } finally {
    defaults.cleanup();
  }
  const disabled = harness({ settings: { vimEditor: { copyModeBind: [] } } });
  try {
    expect(disabled.dispatch("\x1bv")).toBeUndefined();
    expect(disabled.status()?.label).toBe("INSERT");
  } finally {
    disabled.cleanup();
  }
  const array = harness({
    settings: { vimEditor: { copyModeBind: ["alt+y", "alt+z"] } },
  });
  try {
    expect(array.dispatch("\x1bz")).toEqual({ consume: true });
    expect(array.status()?.label).toBe("COPY MODE · NORMAL");
    array.dispatch("q");
  } finally {
    array.cleanup();
  }
  const invalid = harness({ settings: { vimEditor: { copyModeBind: 42 } } });
  try {
    expect(invalid.notes.some((n) => n.text.includes("copyModeBind"))).toBe(
      true,
    );
    expect(invalid.dispatch("\x1bv")).toEqual({ consume: true });
    expect(invalid.status()?.copyMode).toBe(true);
  } finally {
    invalid.cleanup();
  }
});

test("shared register carries a transcript yank into the prompt", () => {
  const h = harness({ lines: ["copy this", "second line"] });
  try {
    h.dispatch("\x1bv");
    h.dispatch("k"); // move up to "copy this"
    h.dispatch("y");
    h.dispatch("y");
    h.dispatch("q");
    h.dispatch("\x1b"); // prompt NORMAL
    h.dispatch("p");
    expect(h.editor.getText()).toContain("copy this");
  } finally {
    h.cleanup();
  }
});

test("copy mode re-enables follow at the bottom and restores state on exit", () => {
  const h = harness({
    lines: Array.from({ length: 12 }, (_, i) => `line ${i}`),
  });
  h.tui.scrollView.scrollTop = 7;
  try {
    h.dispatch("\x1bv");
    h.dispatch("g");
    h.dispatch("g");
    expect(h.tui.scrollView.isFollowingEnd).toBe(false);
    h.dispatch("G");
    expect(h.tui.scrollView.isFollowingEnd).toBe(true);
    expect(h.status()?.label).toBe("COPY MODE · NORMAL");
    h.dispatch("\x1b");
    expect(h.status()?.label).toBe("INSERT");
  } finally {
    h.cleanup();
  }
});

test("copy cursor honors cursorShape.copy and hardware cursor markers", () => {
  const h = harness({
    settings: {
      showHardwareCursor: true,
      vimEditor: { cursorShape: { copy: "blinking-bar" } },
    },
  });
  try {
    h.editor.render(60);
    h.dispatch("\x1bv");
    const screen = h.tui.applySelection(
      ["line 0", "line 1", "line 2", "line 3", "line 4", "", "", ""],
      h.tui.layout,
    );
    expect(screen.some((row) => row.includes(CURSOR_MARKER))).toBe(true);
    expect(h.tui.terminal.writes.at(-1)).toBe("\x1b[5 q");
  } finally {
    h.cleanup();
  }
});

test("fold changes above the cursor keep the cursor on the same transcript line", () => {
  const base = Array.from({ length: 8 }, (_, i) => `line ${i}`);
  const h = harness({
    lines: base,
    tools: {
      set() {
        h.tui.setTranscript(["expanded tool output", ...base]);
      },
    },
  });
  try {
    h.dispatch("\x1bv");
    h.dispatch("j"); // entry is line 4; move to line 5
    expect(h.status()?.label).toBe("COPY MODE · NORMAL");
    h.dispatch("z");
    h.dispatch("o");
    h.dispatch("y");
    h.dispatch("y");
    h.dispatch("q");
    h.dispatch("\x1b");
    h.dispatch("p");
    expect(h.editor.getText()).toContain("line 5");
    expect(h.editor.getText()).not.toContain("line 4");
  } finally {
    h.cleanup();
  }
});

test("regular mode warns on copyModeBind and does not enter", () => {
  const h = harness();
  try {
    h.tui.mode = "regular";
    expect(h.dispatch("\x1bv")).toEqual({ consume: true });
    expect(h.notes.at(-1)?.text).toContain("fullscreen");
    expect(h.status()?.label).toBe("INSERT");
  } finally {
    h.cleanup();
  }
});

test("cleanup removes copy-mode input listener and restores applySelection", () => {
  const h = harness();
  const original = FakeTui.prototype.applySelection;
  h.dispatch("\x1bv");
  expect(FakeTui.prototype.applySelection).not.toBe(original);
  h.shutdown();
  expect(FakeTui.prototype.applySelection).toBe(original);
  expect(h.dispatch("\x1bv")).toBeUndefined();
});
