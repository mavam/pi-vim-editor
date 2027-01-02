/**
 * Modal copy-mode controller over the pure Vim engine.
 * The host supplies transcript reads, register/clipboard writes, folds, and
 * activation hooks; no Pi UI imports live here.
 */

import {
  decodePrintableKey,
  isKeyRelease,
  matchesKey,
  visibleWidth,
} from "@earendil-works/pi-tui";
import {
  type Buffer,
  CTRL_B,
  CTRL_D,
  CTRL_F,
  CTRL_U,
  CTRL_V,
  clamp,
  type Effect,
  esc,
  isVisual,
  type Pos,
  press,
  type Register,
  type State,
  searchInput,
} from "../engine/engine.js";
import { statusOf, type VimEditorStatus } from "../status.js";
import type { TranscriptView } from "./port.js";

export type CopyModeReading =
  | { view: TranscriptView; error?: undefined }
  | { error: string; view?: undefined };

export type CopyModeHost = {
  /** Fresh plain transcript lines and viewport; called on entry and every key. */
  read(): CopyModeReading;
  notify(message: string, type?: "info" | "warning"): void;
  requestRender(): void;
  /** Called when copy mode turns on/off (capture viewport input, etc.). */
  onActive(active: boolean): void;
  getRegister(): Register | undefined;
  /** Store a yank in the shared register; copy it according to `copy`. */
  yank(register: Register, copy: boolean): void;
  fold?(action: "open" | "close" | "toggle", all: boolean): void;
};

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const PASTE_START = "\x1b[200~";
const PASTE_END = "\x1b[201~";
const EMPTY_PASTES: ReadonlySet<number> = new Set();
const READ_ONLY_MESSAGE = "Copy mode is read-only; use y to yank.";

function printable(data: string): string | undefined {
  const key = decodePrintableKey(data);
  if (key !== undefined) return key;
  for (const char of data) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 32 || code === 127) return undefined;
  }
  return data;
}

function isEscape(data: string): boolean {
  return matchesKey(data, "escape") || matchesKey(data, "ctrl+[");
}

const ARROW_MOTIONS = [
  ["left", "h"],
  ["down", "j"],
  ["up", "k"],
  ["right", "l"],
] as const;

function arrowMotion(data: string): string | undefined {
  for (const [key, motion] of ARROW_MOTIONS) {
    if (matchesKey(data, key)) return motion;
  }
  return undefined;
}

function isDestructive(effect: Effect): boolean {
  switch (effect.kind) {
    case "replace":
    case "clipboard":
    case "undo":
    case "redo":
    case "repeat":
    case "quit":
    case "refuse":
      return true;
    case "mode":
      return effect.mode === "insert" || effect.mode === "replace";
    default:
      return false;
  }
}

/**
 * Map a row from an old transcript snapshot onto a new one. Prefix/suffix
 * alignment handles folds and streaming on either side of the cursor; a
 * context search handles multiple changes around it.
 */
function mapLine(
  oldLines: readonly string[],
  newLines: readonly string[],
  row: number,
): number {
  if (newLines.length === 0) return 0;
  if (oldLines.length === 0)
    return Math.max(0, Math.min(newLines.length - 1, row));
  const r = Math.max(0, Math.min(oldLines.length - 1, row));
  let prefix = 0;
  while (
    prefix < oldLines.length &&
    prefix < newLines.length &&
    oldLines[prefix] === newLines[prefix]
  )
    prefix++;
  let suffix = 0;
  while (
    suffix < oldLines.length - prefix &&
    suffix < newLines.length - prefix &&
    oldLines[oldLines.length - 1 - suffix] ===
      newLines[newLines.length - 1 - suffix]
  )
    suffix++;
  if (r < prefix) return r;
  if (r >= oldLines.length - suffix)
    return Math.max(
      0,
      Math.min(
        newLines.length - 1,
        newLines.length - suffix + (r - (oldLines.length - suffix)),
      ),
    );
  const target = oldLines[r];
  let best = -1;
  let bestScore = Number.NEGATIVE_INFINITY;
  const context = 3;
  for (let i = 0; i < newLines.length; i++) {
    if (newLines[i] !== target) continue;
    let score = 0;
    for (let d = 1; d <= context; d++) {
      if (oldLines[r - d] !== undefined && newLines[i - d] === oldLines[r - d])
        score++;
      if (oldLines[r + d] !== undefined && newLines[i + d] === oldLines[r + d])
        score++;
    }
    score -= Math.abs(i - r) * 0.001;
    if (score > bestScore) {
      bestScore = score;
      best = i;
    }
  }
  if (best !== -1) return best;
  return Math.max(0, Math.min(newLines.length - 1, r));
}

export class CopyMode {
  private activeState = false;
  private state: State = { mode: "normal", keys: [] };
  private cursor: Pos = { line: 0, col: 0 };
  private pasting = false;
  private foldWarned = false;
  private lastLines: readonly string[] | undefined;

  constructor(private readonly host: CopyModeHost) {}

  get active(): boolean {
    return this.activeState;
  }

  status(): VimEditorStatus | undefined {
    return this.activeState ? statusOf(this.state, true) : undefined;
  }

  decoration(): { state: State; cursor: Pos } | undefined {
    return this.activeState
      ? { state: this.state, cursor: { ...this.cursor } }
      : undefined;
  }

  enter(): boolean {
    if (this.activeState) return true;
    const reading = this.host.read();
    if (reading.error !== undefined || !reading.view) {
      this.host.notify(
        reading.error ?? "The transcript is unavailable.",
        "warning",
      );
      return false;
    }
    const view = reading.view;
    if (view.lines.length === 0) {
      this.host.notify("The transcript is empty.", "warning");
      return false;
    }
    this.activeState = true;
    this.state = { mode: "normal", keys: [] };
    this.pasting = false;
    this.lastLines = view.lines;
    const top = Math.max(0, Math.floor(view.scrollTop));
    const height = Math.max(1, Math.floor(view.viewportHeight));
    const row = Math.max(0, Math.min(view.lines.length - 1, top + height - 1));
    const wanted = { line: row, col: 0 };
    this.cursor = clamp(
      { lines: view.lines, cursor: wanted, pastes: EMPTY_PASTES },
      wanted,
    );
    this.host.onActive(true);
    this.host.requestRender();
    return true;
  }

  exit(): void {
    if (!this.activeState) return;
    this.activeState = false;
    this.state = { mode: "normal", keys: [] };
    this.pasting = false;
    this.lastLines = undefined;
    this.host.onActive(false);
    this.host.requestRender();
  }

  /** Handle raw terminal input while active; returns whether it was consumed. */
  handleInput(data: string): boolean {
    if (!this.activeState) return false;
    if (isKeyRelease(data)) return true;
    if (this.pasting || data.includes(PASTE_START)) {
      if (data.includes(PASTE_START)) this.pasting = true;
      if (this.pasting && data.includes(PASTE_END)) this.pasting = false;
      return true;
    }
    const view = this.readView();
    if (!view) return true;
    this.clampCursor(view);
    const buf = this.buffer(view);

    if (this.state.query) {
      this.handleQuery(view, buf, data);
      return true;
    }
    if (isEscape(data)) {
      this.handleEscape(view, buf);
      return true;
    }
    if (matchesKey(data, "ctrl+c")) {
      this.exit();
      return true;
    }

    const arrow = arrowMotion(data);
    if (arrow !== undefined) {
      this.perform(view, arrow);
      return true;
    }

    const text = printable(data);
    if (text !== undefined && this.state.keys.length === 0 && text === ":") {
      this.host.notify("Ex commands aren't supported in copy mode.", "info");
      this.finish(view);
      return true;
    }

    const key = this.controlKey(data);
    if (key !== undefined) {
      this.perform(view, key);
      return true;
    }
    if (text === undefined) {
      this.finish(view);
      return true;
    }
    for (const segment of graphemes.segment(text)) {
      const char = segment.segment;
      if (this.state.keys.length === 0 && char === "q") {
        this.exit();
        return true;
      }
      this.perform(view, char);
    }
    return true;
  }

  private readView(): TranscriptView | undefined {
    const reading = this.host.read();
    if (reading.error !== undefined || !reading.view) {
      this.host.notify(
        reading.error ?? "The transcript is unavailable.",
        "warning",
      );
      this.exit();
      return undefined;
    }
    const view = reading.view;
    if (view.lines.length === 0) {
      this.host.notify("The transcript is empty.", "warning");
      this.exit();
      return undefined;
    }
    this.remap(view.lines);
    this.lastLines = view.lines;
    return view;
  }

  private remap(nextLines: readonly string[]): void {
    const prev = this.lastLines;
    if (!prev || prev === nextLines) return;
    if (
      prev.length === nextLines.length &&
      prev.every((line, i) => line === nextLines[i])
    )
      return;
    this.cursor = {
      line: mapLine(prev, nextLines, this.cursor.line),
      col: this.cursor.col,
    };
    if (this.state.anchor) {
      this.state = {
        ...this.state,
        anchor: {
          line: mapLine(prev, nextLines, this.state.anchor.line),
          col: this.state.anchor.col,
        },
      };
    }
  }

  private clampCursor(view: TranscriptView): void {
    const line = Math.max(0, Math.min(view.lines.length - 1, this.cursor.line));
    const wanted = { line, col: Math.max(0, this.cursor.col) };
    this.cursor = clamp(
      { lines: view.lines, cursor: wanted, pastes: EMPTY_PASTES },
      wanted,
    );
  }

  private buffer(view: TranscriptView): Buffer {
    return {
      lines: view.lines,
      cursor: this.cursor,
      pastes: EMPTY_PASTES,
      measure: visibleWidth,
      view: () => ({
        top: Math.max(0, Math.floor(view.scrollTop)),
        height: Math.max(1, Math.floor(view.viewportHeight)),
      }),
    };
  }

  private controlKey(data: string): string | undefined {
    if (matchesKey(data, "ctrl+d")) return CTRL_D;
    if (matchesKey(data, "ctrl+u")) return CTRL_U;
    if (matchesKey(data, "ctrl+f")) return CTRL_F;
    if (matchesKey(data, "ctrl+b")) return CTRL_B;
    if (matchesKey(data, "ctrl+v")) return CTRL_V;
    return undefined;
  }

  private handleQuery(view: TranscriptView, buf: Buffer, data: string): void {
    let result: ReturnType<typeof searchInput>;
    if (isEscape(data)) {
      result = searchInput(this.state, "cancel", buf);
    } else if (matchesKey(data, "enter")) {
      result = searchInput(this.state, "confirm", buf);
    } else if (matchesKey(data, "backspace")) {
      result = searchInput(this.state, "backspace", buf);
    } else {
      const text = printable(data);
      if (text === undefined) {
        this.finish(view);
        return;
      }
      let state = this.state;
      const effects: Effect[] = [];
      for (const segment of graphemes.segment(text)) {
        const next = searchInput(state, { text: segment.segment }, buf);
        state = next.state;
        effects.push(...next.effects);
      }
      result = { state, effects };
    }
    this.state = result.state;
    this.applyEffects(view, result.effects);
    this.finish(view);
  }

  private handleEscape(view: TranscriptView, buf: Buffer): void {
    if (this.state.keys.length > 0) {
      this.state = { ...this.state, keys: [] };
      this.finish(view);
      return;
    }
    if (isVisual(this.state.mode)) {
      const result = esc(this.state, buf);
      this.state = result.state;
      this.applyEffects(view, result.effects);
      this.finish(view);
      return;
    }
    this.exit();
  }

  private perform(view: TranscriptView, key: string): void {
    const buf = this.buffer(view);
    const before = this.state;
    const result = press(this.state, key, buf, this.host.getRegister());
    if (result.effects.some(isDestructive)) {
      this.state = { ...before, keys: [] };
      this.host.notify(READ_ONLY_MESSAGE, "info");
      this.finish(view);
      return;
    }
    this.state = result.state;
    this.applyEffects(view, result.effects);
    this.finish(view);
  }

  private applyEffects(view: TranscriptView, effects: readonly Effect[]): void {
    for (const effect of effects) {
      switch (effect.kind) {
        case "move":
          this.cursor = { ...effect.to };
          break;
        case "yank":
          this.host.yank(effect.register, effect.copy);
          break;
        case "message":
          this.host.notify(effect.text, "info");
          break;
        case "scroll": {
          const height = Math.max(1, Math.floor(view.viewportHeight));
          const step =
            effect.unit === "half"
              ? Math.max(1, Math.floor(height / 2))
              : Math.max(1, height - 2);
          const line = Math.max(
            0,
            Math.min(
              view.lines.length - 1,
              this.cursor.line + effect.direction * step,
            ),
          );
          const wanted = { line, col: this.cursor.col };
          this.cursor = clamp(
            { lines: view.lines, cursor: wanted, pastes: EMPTY_PASTES },
            wanted,
          );
          break;
        }
        case "fold":
          if (this.host.fold) {
            this.host.fold(effect.action, Boolean(effect.all));
          } else if (!this.foldWarned) {
            this.foldWarned = true;
            this.host.notify(
              "pi-vim-editor can't fold the transcript in this Pi version.",
              "warning",
            );
          }
          break;
        default:
          break;
      }
    }
  }

  private finish(view: TranscriptView): void {
    this.clampCursor(view);
    const top = Math.max(0, Math.floor(view.scrollTop));
    const height = Math.max(1, Math.floor(view.viewportHeight));
    let target = top;
    if (this.cursor.line < top) target = this.cursor.line;
    else if (this.cursor.line >= top + height)
      target = this.cursor.line - height + 1;
    const maxTop = Math.max(0, view.lines.length - height);
    if (target !== top || (target >= maxTop && view.isFollowing === false))
      view.scrollTo(Math.max(0, target));
    this.host.requestRender();
  }
}
