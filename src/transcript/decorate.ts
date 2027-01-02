/**
 * Pure screen decoration for transcript copy mode: reverse-video selection
 * and an underlined (and reverse when outside selection) cursor cell.
 * Columns are terminal display columns; engine positions are UTF-16 offsets.
 */

import { CURSOR_MARKER, visibleWidth } from "@earendil-works/pi-tui";
import {
  clamp,
  type Pos,
  type State,
  selectedSpans,
} from "../engine/engine.js";
import { findTranscriptBox, plainLines } from "./port.js";

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const EMPTY_PASTES: ReadonlySet<number> = new Set();

/** Map a UTF-16 offset in a plain line to its terminal display column. */
export function columnAt(line: string, index: number): number {
  if (index <= 0) return 0;
  let col = 0;
  for (const segment of graphemes.segment(line)) {
    if (segment.index >= index) break;
    if (segment.index + segment.segment.length <= index) {
      col += visibleWidth(segment.segment);
    } else {
      break;
    }
  }
  return col;
}

function clusterWidthAt(line: string, index: number): number {
  for (const segment of graphemes.segment(line)) {
    if (
      segment.index <= index &&
      index < segment.index + segment.segment.length
    )
      return Math.max(1, visibleWidth(segment.segment));
  }
  return 1;
}

const REVERSE = "\x1b[7m";
const NO_REVERSE = "\x1b[27m";
const UNDERLINE = "\x1b[4m";
const NO_UNDERLINE = "\x1b[24m";
const REVERSE_RESETS = new Set([
  "\x1b[0m",
  "\x1b[m",
  NO_REVERSE,
  "\x1b_pi:/fc\x07",
]);
const UNDERLINE_RESETS = new Set([
  "\x1b[0m",
  "\x1b[m",
  NO_UNDERLINE,
  "\x1b_pi:/fc\x07",
]);
const BOTH_RESETS = new Set([...REVERSE_RESETS, ...UNDERLINE_RESETS]);

// biome-ignore lint/suspicious/noControlCharactersInRegex: terminal escapes
const ESCAPE = /\x1b(?:\[[0-?]*[ -/]*[@-~]|[_\]P][^\x07\x1b]*(?:\x07|\x1b\\))/y;

function styleRange(
  row: string,
  from: number,
  to: number,
  open: string,
  close: string,
  resets: ReadonlySet<string>,
): string {
  if (to <= from) return row;
  let out = "";
  let col = 0;
  let inside = false;
  let i = 0;
  while (i < row.length) {
    ESCAPE.lastIndex = i;
    const code = ESCAPE.exec(row)?.[0];
    if (inside && col >= to) {
      out += close;
      inside = false;
    }
    if (code) {
      out += code;
      if (inside && resets.has(code)) out += open;
      i += code.length;
      continue;
    }
    const next = row.indexOf("\x1b", i + 1);
    const text = row.slice(i, next === -1 ? row.length : next);
    for (const segment of graphemes.segment(text)) {
      if (inside && col >= to) {
        out += close;
        inside = false;
      }
      if (!inside && col >= from && col < to) {
        out += open;
        inside = true;
      }
      out += segment.segment;
      col += visibleWidth(segment.segment);
    }
    i += text.length;
  }
  return inside ? out + close : out;
}

function padTo(row: string, columns: number): string {
  const width = visibleWidth(row);
  if (width >= columns) return row;
  return row + " ".repeat(columns - width);
}

function isImageRow(row: string): boolean {
  return row.includes("\x1b_G") || row.includes("\x1b]1337;File=");
}

export type ScreenDecoration = { state: State; cursor: Pos };

export type DecorationOptions = {
  /** Use Pi's hardware cursor marker instead of painting a software cursor cell. */
  hardwareCursor?: boolean;
};

function stripMarkers(line: string): string {
  return line.includes(CURSOR_MARKER)
    ? line.replaceAll(CURSOR_MARKER, "")
    : line;
}

/** Insert Pi's zero-width cursor marker before the cell at `column`. */
function insertMarker(row: string, column: number): string {
  if (column <= 0) return `${CURSOR_MARKER}${row}`;
  let out = "";
  let col = 0;
  let inserted = false;
  let i = 0;
  while (i < row.length) {
    ESCAPE.lastIndex = i;
    const code = ESCAPE.exec(row)?.[0];
    if (code) {
      out += code;
      i += code.length;
      continue;
    }
    const next = row.indexOf("\x1b", i + 1);
    const text = row.slice(i, next === -1 ? row.length : next);
    for (const segment of graphemes.segment(text)) {
      if (!inserted && col >= column) {
        out += CURSOR_MARKER;
        inserted = true;
      }
      out += segment.segment;
      col += visibleWidth(segment.segment);
    }
    i += text.length;
  }
  if (!inserted) {
    if (col < column) out += " ".repeat(column - col);
    out += CURSOR_MARKER;
  }
  return out;
}

export function decorateScreen(
  screen: string[],
  layout: unknown,
  decoration: ScreenDecoration | undefined,
  options: DecorationOptions = {},
): string[] {
  if (!decoration) return screen;
  const found = findTranscriptBox(layout);
  if (!found) return screen;
  const { box, scrollView, lines: styled } = found;
  const plain = plainLines(styled);
  if (plain.length === 0) return screen;

  const line = Math.max(0, Math.min(plain.length - 1, decoration.cursor.line));
  const wanted = { line, col: Math.max(0, decoration.cursor.col) };
  const cursor = clamp(
    { lines: plain, cursor: wanted, pastes: EMPTY_PASTES },
    wanted,
  );
  const buf = {
    lines: plain,
    cursor,
    pastes: EMPTY_PASTES,
    measure: visibleWidth,
  };
  const spans = selectedSpans(decoration.state, buf);

  const minX = Math.max(box.rect.x, box.clip.x);
  const maxX = Math.min(
    box.rect.x + box.rect.width,
    box.clip.x + box.clip.width,
  );
  const minY = Math.max(box.rect.y, box.clip.y);
  const maxY = Math.min(
    box.rect.y + box.rect.height,
    box.clip.y + box.clip.height,
  );
  if (maxX <= minX || maxY <= minY) return screen;

  const hardwareCursor = options.hardwareCursor === true;
  const out = hardwareCursor ? screen.map(stripMarkers) : [...screen];
  const selectedRows = new Map<number, { start: number; end: number }[]>();
  for (const span of spans) {
    if (span.line < 0 || span.line >= plain.length) continue;
    const screenRow = box.rect.y + span.line - scrollView.scrollTop;
    if (screenRow < minY || screenRow >= maxY) continue;
    if (screenRow < 0 || screenRow >= out.length) continue;
    const row = out[screenRow];
    if (row === undefined || isImageRow(row)) continue;
    const text = plain[span.line];
    const startCol = columnAt(text, span.start);
    let endCol = columnAt(text, span.end);
    if (span.eol && endCol <= startCol) endCol = startCol + 1;
    const x1 = Math.max(minX, box.rect.x + startCol);
    const x2 = Math.min(maxX, box.rect.x + endCol);
    if (x2 <= x1) continue;
    out[screenRow] = styleRange(
      padTo(row, x2),
      x1,
      x2,
      REVERSE,
      NO_REVERSE,
      REVERSE_RESETS,
    );
    const ranges = selectedRows.get(screenRow) ?? [];
    ranges.push({ start: x1, end: x2 });
    selectedRows.set(screenRow, ranges);
  }

  const cursorRow = box.rect.y + cursor.line - scrollView.scrollTop;
  const cursorVisible =
    cursorRow >= minY &&
    cursorRow < maxY &&
    cursorRow >= 0 &&
    cursorRow < out.length;
  const cursorText = plain[cursor.line] ?? "";
  const cursorStartCol = columnAt(cursorText, cursor.col);

  if (hardwareCursor) {
    if (cursorVisible) {
      const row = out[cursorRow];
      if (row !== undefined && !isImageRow(row)) {
        const column = box.rect.x + cursorStartCol;
        if (column >= minX && column < maxX)
          out[cursorRow] = insertMarker(row, column);
      }
    }
    return out;
  }

  if (cursorVisible) {
    const row = out[cursorRow];
    if (row !== undefined && !isImageRow(row)) {
      const width = clusterWidthAt(cursorText, cursor.col);
      const x1 = Math.max(minX, box.rect.x + cursorStartCol);
      const x2 = Math.min(maxX, box.rect.x + cursorStartCol + width);
      if (x2 > x1) {
        const inSelection =
          selectedRows
            .get(cursorRow)
            ?.some((range) => x1 < range.end && x2 > range.start) ?? false;
        out[cursorRow] = inSelection
          ? styleRange(
              padTo(row, x2),
              x1,
              x2,
              UNDERLINE,
              NO_UNDERLINE,
              UNDERLINE_RESETS,
            )
          : styleRange(
              padTo(row, x2),
              x1,
              x2,
              `${REVERSE}${UNDERLINE}`,
              `${NO_UNDERLINE}${NO_REVERSE}`,
              BOTH_RESETS,
            );
      }
    }
  }
  return out;
}
