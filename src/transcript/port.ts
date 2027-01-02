/**
 * Validated adapter over Pi's private fullscreen transcript surface.
 * All access to TuiAltScreen internals lives here and fails closed.
 */

import { stripTerminalSequences } from "@earendil-works/pi-tui";

export type Rect = { x: number; y: number; width: number; height: number };

export type ScrollViewLike = {
  readonly scrollTop: number;
  readonly viewportHeight: number;
  readonly isFollowingEnd?: boolean;
  scrollTo(row: number, options?: { disableFollow?: boolean }): void;
};

export type LayoutBoxLike = {
  readonly rect: Rect;
  readonly clip: Rect;
  readonly children?: readonly LayoutBoxLike[];
  readonly scrollView?: ScrollViewLike;
  readonly scrollContentLines?: readonly string[];
};

export type LayoutLike = {
  readonly root?: LayoutBoxLike;
  readonly primaryScrollView?: ScrollViewLike;
};

export type TranscriptBox = {
  readonly box: LayoutBoxLike;
  readonly scrollView: ScrollViewLike;
  readonly lines: readonly string[];
};

export type TranscriptView = {
  readonly styled: readonly string[];
  readonly lines: readonly string[];
  readonly scrollTop: number;
  readonly viewportHeight: number;
  readonly isFollowing?: boolean;
  scrollTo(row: number): void;
};

export type TranscriptError =
  "regular" | "unsupported" | "empty" | "unavailable";

export type TranscriptRead =
  | { view: TranscriptView; error?: undefined }
  | { error: TranscriptError; view?: undefined };

const plainCache = new WeakMap<readonly string[], readonly string[]>();

/** Strip ANSI and trailing spaces/tabs from rendered transcript rows. */
export function plainLines(styled: readonly string[]): readonly string[] {
  const cached = plainCache.get(styled);
  if (cached) return cached;
  const plain = styled.map((line) =>
    stripTerminalSequences(line).replace(/[ \t]+$/u, ""),
  );
  plainCache.set(styled, plain);
  return plain;
}

function isRecord(value: unknown): value is Record<PropertyKey, unknown> {
  return typeof value === "object" && value !== null;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isRect(value: unknown): value is Rect {
  if (!isRecord(value)) return false;
  return (
    isFiniteNumber(value.x) &&
    isFiniteNumber(value.y) &&
    isFiniteNumber(value.width) &&
    isFiniteNumber(value.height) &&
    value.width >= 0 &&
    value.height >= 0
  );
}

function isScrollView(value: unknown): value is ScrollViewLike {
  if (!isRecord(value)) return false;
  return (
    isFiniteNumber(value.scrollTop) &&
    isFiniteNumber(value.viewportHeight) &&
    value.viewportHeight >= 0 &&
    typeof value.scrollTo === "function"
  );
}

function isBoxShallow(value: unknown): value is LayoutBoxLike {
  if (!isRecord(value)) return false;
  if (!isRect(value.rect) || !isRect(value.clip)) return false;
  if (value.children !== undefined && !Array.isArray(value.children))
    return false;
  if (value.scrollView !== undefined && !isScrollView(value.scrollView))
    return false;
  if (
    value.scrollContentLines !== undefined &&
    (!Array.isArray(value.scrollContentLines) ||
      !value.scrollContentLines.every((line) => typeof line === "string"))
  )
    return false;
  return true;
}

function collectBoxes(
  node: unknown,
  out: LayoutBoxLike[],
  ancestors = new Set<object>(),
): boolean {
  if (!isBoxShallow(node) || !isRecord(node)) return false;
  if (ancestors.has(node)) return false;
  out.push(node);
  ancestors.add(node);
  const children = node.children ?? [];
  for (const child of children) {
    if (!collectBoxes(child, out, ancestors)) return false;
  }
  ancestors.delete(node);
  return true;
}

export type TranscriptCompatibilityIssue = { endpoint: string; detail: string };

type LocatedBox =
  | {
      ok: true;
      box: LayoutBoxLike;
      scrollView: ScrollViewLike;
      lines: readonly string[];
    }
  | { ok: false; endpoint: string; detail: string };

function locateTranscriptBox(layout: unknown): LocatedBox {
  if (!isRecord(layout))
    return {
      ok: false,
      endpoint: "TuiAltScreen.currentLayout",
      detail: "currentLayout is missing or not an object",
    };
  const primaryRaw = layout.primaryScrollView;
  if (primaryRaw !== undefined && !isScrollView(primaryRaw))
    return {
      ok: false,
      endpoint: "TuiAltScreen.currentLayout.primaryScrollView",
      detail: "primaryScrollView shape changed",
    };
  const root = layout.root;
  if (root === undefined)
    return {
      ok: false,
      endpoint: "TuiAltScreen.currentLayout.root",
      detail: "layout root box is missing",
    };
  const boxes: LayoutBoxLike[] = [];
  if (!collectBoxes(root, boxes))
    return {
      ok: false,
      endpoint: "TuiAltScreen.currentLayout.root",
      detail:
        "layout box shape changed (expected rect, clip, children, scrollView, scrollContentLines)",
    };
  const candidates = boxes.filter(
    (
      box,
    ): box is LayoutBoxLike & {
      scrollView: ScrollViewLike;
      scrollContentLines: readonly string[];
    } =>
      isScrollView(box.scrollView) &&
      Array.isArray(box.scrollContentLines) &&
      box.scrollContentLines.every((line) => typeof line === "string"),
  );
  if (primaryRaw !== undefined) {
    const match = candidates.find((box) => box.scrollView === primaryRaw);
    if (!match)
      return {
        ok: false,
        endpoint: "TuiAltScreen.currentLayout.primaryScrollView",
        detail: "no primary scroll box with scrollContentLines",
      };
    return {
      ok: true,
      box: match,
      scrollView: match.scrollView,
      lines: match.scrollContentLines,
    };
  }
  const first = candidates[0];
  if (!first)
    return {
      ok: false,
      endpoint: "TuiAltScreen.currentLayout.root.scrollContentLines",
      detail: "no scroll box with rendered transcript lines",
    };
  return {
    ok: true,
    box: first,
    scrollView: first.scrollView,
    lines: first.scrollContentLines,
  };
}

/** Locate the primary transcript scroll box, or undefined if the layout is unusable. */
export function findTranscriptBox(layout: unknown): TranscriptBox | undefined {
  const located = locateTranscriptBox(layout);
  if (!located.ok) return undefined;
  return {
    box: located.box,
    scrollView: located.scrollView,
    lines: located.lines,
  };
}

function viewportOf(box: LayoutBoxLike): Rect {
  const x = Math.max(box.rect.x, box.clip.x);
  const y = Math.max(box.rect.y, box.clip.y);
  return {
    x,
    y,
    width: Math.max(
      0,
      Math.min(box.rect.x + box.rect.width, box.clip.x + box.clip.width) - x,
    ),
    height: Math.max(
      0,
      Math.min(box.rect.y + box.rect.height, box.clip.y + box.clip.height) - y,
    ),
  };
}

type InspectedTranscript =
  | {
      ok: true;
      box: LayoutBoxLike;
      scrollView: ScrollViewLike;
      lines: readonly string[];
    }
  | {
      ok: false;
      error: TranscriptError;
      endpoint?: string;
      detail?: string;
    };

function inspectTranscript(tui: unknown): InspectedTranscript {
  if (!isRecord(tui))
    return {
      ok: false,
      error: "unsupported",
      endpoint: "TuiAltScreen",
      detail: "TUI reference is missing",
    };
  const mode = tui.mode;
  if (mode === "regular") return { ok: false, error: "regular" };
  if (mode !== "fullscreen")
    return {
      ok: false,
      error: "unsupported",
      endpoint: "TuiAltScreen.mode",
      detail: `expected "fullscreen", got ${JSON.stringify(mode)}`,
    };
  const located = locateTranscriptBox(tui.currentLayout);
  if (!located.ok)
    return {
      ok: false,
      error: "unsupported",
      endpoint: located.endpoint,
      detail: located.detail,
    };
  const viewport = viewportOf(located.box);
  if (viewport.width <= 0 || viewport.height <= 0)
    return {
      ok: false,
      error: "unsupported",
      endpoint: "TuiAltScreen.currentLayout.root.rect/clip",
      detail: "transcript viewport is empty",
    };
  if (located.lines.length === 0) return { ok: false, error: "empty" };
  return {
    ok: true,
    box: located.box,
    scrollView: located.scrollView,
    lines: located.lines,
  };
}

/** Explain the changed transcript API endpoint, if the surface is incompatible. */
export function transcriptCompatibilityIssue(
  tui: unknown,
): TranscriptCompatibilityIssue | undefined {
  const inspected = inspectTranscript(tui);
  if (inspected.ok || inspected.error !== "unsupported") return undefined;
  return {
    endpoint: inspected.endpoint ?? "TuiAltScreen.currentLayout",
    detail: inspected.detail ?? "transcript layout API changed",
  };
}

/** Read the current fullscreen transcript, or explain why it isn't available. */
export function readTranscript(tui: unknown): TranscriptRead {
  const inspected = inspectTranscript(tui);
  if (!inspected.ok) return { error: inspected.error };
  const styled = inspected.lines;
  const lines = plainLines(styled);
  const { scrollView } = inspected;
  const view: TranscriptView = {
    styled,
    lines,
    get scrollTop() {
      return scrollView.scrollTop;
    },
    get viewportHeight() {
      return scrollView.viewportHeight;
    },
    get isFollowing() {
      return typeof scrollView.isFollowingEnd === "boolean"
        ? scrollView.isFollowingEnd
        : undefined;
    },
    scrollTo(row) {
      const requested = Number.isFinite(row)
        ? Math.trunc(row)
        : scrollView.scrollTop;
      const height = Math.max(0, Math.floor(scrollView.viewportHeight));
      const maxTop = Math.max(0, styled.length - height);
      const target = Math.max(0, Math.min(maxTop, requested));
      if (target >= maxTop) scrollView.scrollTo(target);
      else scrollView.scrollTo(target, { disableFollow: true });
    },
  };
  return { view };
}
