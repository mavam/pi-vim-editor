/**
 * The only module that touches the composer's field. Text and edits go
 * through Elanor's public composer actions. Elanor has no API for the cursor
 * and for keys, so those use the field's DOM: text nodes, an element per
 * chip (`data-chip-id`), zero-width spaces around it, and a final `<br>`.
 * See docs/roam.md.
 */

import type { Composer } from "@earendil-works/elanor-react";
import type { Buffer, Pos } from "../src/engine/engine.js";

type Chip = { readonly id: string; readonly label: string };
export type Actions = ReturnType<typeof Composer.useActions<Chip>>;

const ZERO_WIDTH_SPACE = "\u200b";
const CHIP = "data-chip-id";

/** The field of the composer around `inside`, or undefined if it looks different. */
export function fieldAround(inside: Element | null): HTMLElement | undefined {
  const field = inside
    ?.closest("[data-composer]")
    ?.querySelector<HTMLElement>('[role="textbox"][contenteditable]');
  return field ?? undefined;
}

export class Field {
  /**
   * Mentions and files as the engine sees them: one private-use character
   * each, kept for the field's lifetime so that yanked ones can be put back.
   */
  readonly #characters = new Map<string, string>();
  readonly #chips = new Map<string, Chip>();
  #next = 0xe000;
  readonly element: HTMLElement;
  readonly actions: Actions;

  constructor(element: HTMLElement, actions: Actions) {
    this.element = element;
    this.actions = actions;
  }

  text(): string {
    const value = this.actions.getValue();
    const typed = value.filter((segment) => typeof segment === "string");
    return value
      .map((segment) =>
        typeof segment === "string"
          ? segment
          : this.#characterOf(segment, typed),
      )
      .join("");
  }

  /** The text, and the end of the browser's selection that moves. */
  read(): Buffer {
    const text = this.text();
    const selection = this.element.ownerDocument.getSelection();
    const node = selection?.focusNode ?? null;
    const at =
      node && this.element.contains(node)
        ? this.#offsetOf(node, selection?.focusOffset ?? 0)
        : text.length;
    return { lines: text.split("\n"), cursor: posAt(text, at) };
  }

  /** Changes the text to `lines` in one edit, so in one undo step. */
  write(lines: readonly string[]): void {
    const before = this.text();
    const after = lines.join("\n");
    if (before === after) return;
    let start = 0;
    while (start < before.length && before[start] === after[start]) start++;
    let end = 0;
    while (
      end < Math.min(before.length, after.length) - start &&
      before.at(-1 - end) === after.at(-1 - end)
    )
      end++;
    this.actions.insert(
      this.#segments(after.slice(start, after.length - end)),
      { at: { start, end: before.length - end } },
    );
  }

  setCursor(pos: Pos): void {
    const [node, offset] = this.#pointAt(offsetOf(this.text(), pos));
    this.element.ownerDocument.getSelection()?.collapse(node, offset);
    this.#reveal(node, offset);
  }

  range(from: Pos, to: Pos): Range {
    const text = this.text();
    const range = this.element.ownerDocument.createRange();
    range.setStart(...this.#pointAt(offsetOf(text, from)));
    range.setEnd(...this.#pointAt(offsetOf(text, to)));
    return range;
  }

  /** `text` for other programs: mentions and files by their names. */
  plain(text: string): string {
    return [...text].map((c) => this.#chips.get(c)?.label ?? c).join("");
  }

  #characterOf(chip: Chip, typed: readonly string[]): string {
    let character = this.#characters.get(chip.id);
    if (character === undefined) {
      // Skip characters that somebody typed, such as an icon font's.
      do character = String.fromCharCode(this.#next++);
      while (typed.some((text) => text.includes(character as string)));
      this.#characters.set(chip.id, character);
    }
    this.#chips.set(character, chip);
    return character;
  }

  #segments(text: string): (string | Chip)[] {
    const segments: (string | Chip)[] = [];
    let plain = "";
    for (const character of text) {
      const chip = this.#chips.get(character);
      if (!chip) plain += character;
      else {
        segments.push(plain, chip);
        plain = "";
      }
    }
    return [...segments, plain];
  }

  #offsetOf(node: Node, offset: number): number {
    const chip = (node instanceof Element ? node : node.parentElement)?.closest(
      `[${CHIP}]`,
    );
    if (chip && this.element.contains(chip)) return this.#before(chip);
    if (node instanceof Text)
      return this.#before(node) + visible(node.data.slice(0, offset));
    if (node !== this.element) return this.#before(node);
    return sum([...node.childNodes].slice(0, offset).map(length));
  }

  #before(node: Node): number {
    const nodes = [...this.element.childNodes];
    return sum(nodes.slice(0, nodes.indexOf(node as ChildNode)).map(length));
  }

  #pointAt(offset: number): [Node, number] {
    let rest = offset;
    for (const node of this.element.childNodes) {
      const size = length(node);
      if (node instanceof Text && rest <= size) {
        // Past the zero-width space after a chip, where a caret shows.
        let at = node.data.startsWith(ZERO_WIDTH_SPACE) ? 1 : 0;
        for (; rest > 0; at++) if (node.data[at] !== ZERO_WIDTH_SPACE) rest--;
        return [node, Math.min(at, node.data.length)];
      }
      rest -= size;
    }
    return [this.element, this.element.childNodes.length];
  }

  /** Scrolls a long message, as the browser does for its own caret. */
  #reveal(node: Node, offset: number): void {
    const range = this.element.ownerDocument.createRange();
    range.setStart(node, offset);
    const caret = range.getBoundingClientRect();
    if (!caret.height) return;
    for (let box = this.element.parentElement; box; box = box.parentElement) {
      if (box.scrollHeight <= box.clientHeight) continue;
      const { top, bottom } = box.getBoundingClientRect();
      if (caret.top < top) box.scrollTop -= top - caret.top;
      else if (caret.bottom > bottom) box.scrollTop += caret.bottom - bottom;
      return;
    }
  }
}

const sum = (sizes: readonly number[]) => sizes.reduce((a, b) => a + b, 0);
const visible = (text: string) => text.replaceAll(ZERO_WIDTH_SPACE, "").length;
const length = (node: Node): number =>
  node instanceof Text
    ? visible(node.data)
    : node instanceof Element && node.hasAttribute(CHIP)
      ? 1
      : 0;

export function posAt(text: string, offset: number): Pos {
  const before = text.slice(0, offset).split("\n");
  return { line: before.length - 1, col: before[before.length - 1].length };
}

export function offsetOf(text: string, { line, col }: Pos): number {
  const lines = text.split("\n").slice(0, line);
  return sum(lines.map((l) => l.length + 1)) + col;
}
