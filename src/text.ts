/** Pure text helpers: grapheme clusters, character classes, paste markers. */

export type Span = { start: number; end: number };

/** Only spaces and tabs, as Vim's indent and paragraph-object checks see it. */
export const blank = (s: string) => /^[ \t]*$/.test(s);

/** Character class: blank, punctuation, word, or paste marker. */
export type Class = 0 | 1 | 2 | 3;

const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const MARKER = /\[paste #(\d+)( (\+\d+ lines|\d+ chars))?\]/g;

/** Paste marker spans on a line. Without `pastes`, every match counts. */
export function markers(line: string, pastes?: ReadonlySet<number>): Span[] {
  const spans: Span[] = [];
  for (const match of line.matchAll(MARKER))
    if (!pastes || pastes.has(Number(match[1])))
      spans.push({ start: match.index, end: match.index + match[0].length });
  return spans;
}

/**
 * Grapheme clusters of a line; a paste marker is a single cluster. The text
 * between markers is segmented on its own, so a character that would join
 * a marker's bracket (a combining mark, a Prepend character) can't merge
 * into the marker.
 */
export function clusters(line: string, pastes?: ReadonlySet<number>): Span[] {
  const result: Span[] = [];
  let from = 0;
  const plain = (to: number) => {
    for (const { index, segment } of segmenter.segment(line.slice(from, to)))
      result.push({ start: from + index, end: from + index + segment.length });
  };
  for (const marker of markers(line, pastes)) {
    plain(marker.start);
    result.push({ ...marker });
    from = marker.end;
  }
  plain(line.length);
  return result;
}

export function classify(cluster: string): Class {
  if (cluster.length > 1 && cluster.startsWith("[paste #")) return 3;
  if (/^\s+$/.test(cluster)) return 0;
  if (/^[\p{L}\p{N}\p{M}_]/u.test(cluster)) return 2;
  return 1;
}

/** Column of the first non-blank character, or 0. */
export function firstNonBlank(line: string): number {
  const span = clusters(line).find(
    (c) => !/^\s+$/.test(line.slice(c.start, c.end)),
  );
  return span?.start ?? 0;
}

/** Whether `[start, end)` overlaps a paste marker. */
export function touchesMarker(
  line: string,
  start: number,
  end: number,
  pastes?: ReadonlySet<number>,
): boolean {
  return markers(line, pastes).some(
    (span) => span.start < end && start < span.end,
  );
}

const WIDE =
  /^(?:\p{Emoji_Presentation}|\p{Regional_Indicator}|[\u1100-\u115F\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFF60\uFFE0-\uFFE6\u{20000}-\u{3FFFD}])/u;

/**
 * Terminal columns a cluster takes: 2 for wide characters, else 1. A fallback
 * for when the host doesn't pass its own measure (see `Buffer.measure`).
 */
export function width(cluster: string): number {
  if (cluster.length > 1 && cluster.startsWith("[paste #"))
    return cluster.length;
  return WIDE.test(cluster) ? 2 : 1;
}

/** `text` with each paste marker replaced by `fn(id, marker)`. */
export function remark(
  text: string,
  fn: (id: number, marker: string) => string,
) {
  return text.replace(MARKER, (match, id) => fn(Number(id), match));
}
