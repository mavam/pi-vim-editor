/**
 * Pi fullscreen host for transcript copy mode: raw key entry/routing,
 * fullscreen surface capture, selection decoration, shared register/clipboard,
 * folds, and cleanup. Uses the Vim engine and never imports the prompt host.
 */

import type { ExtensionUIContext } from "@earendil-works/pi-coding-agent";
import {
  isKeyRelease,
  type KeyId,
  matchesKey,
  type TUI,
} from "@earendil-works/pi-tui";
import type { Register } from "../engine/engine.js";
import { CopyMode, type CopyModeHost } from "./copy-mode.js";
import { decorateScreen } from "./decorate.js";
import { readTranscript, transcriptCompatibilityIssue } from "./port.js";

export type TranscriptShared = {
  register: Register | undefined;
  notify(message: string, type?: "info" | "warning"): void;
  clipboard: { write(register: Register): void };
  unnamed?: boolean;
  fold?(action: "open" | "close" | "toggle", all: boolean): void;
};

export type TranscriptOptions = {
  ui: Pick<ExtensionUIContext, "onTerminalInput">;
  shared: TranscriptShared;
  /** Keys from `vimEditor.copyModeBind`; empty disables entry. */
  bindings: readonly string[];
  getTui(): TUI | undefined;
  getEditor(): object | undefined;
  /** Apply the copy-mode cursor shape (or reset it), supplied by index. */
  renderCursor?(visible: boolean): void;
};

export type TranscriptSession = {
  status(): ReturnType<CopyMode["status"]>;
  cleanup(): void;
};

type ComponentLike = object;

function focusedComponent(tui: TUI | undefined): ComponentLike | undefined {
  const candidate = tui as unknown as
    | { getFocusedComponent?: () => ComponentLike | null | undefined }
    | undefined;
  return candidate?.getFocusedComponent?.() ?? undefined;
}

function isEditor(
  component: ComponentLike | undefined,
): component is ComponentLike {
  if (!component) return false;
  const candidate = component as {
    getText?: unknown;
    setText?: unknown;
  };
  return (
    typeof candidate.getText === "function" &&
    typeof candidate.setText === "function"
  );
}

export function attachTranscript(
  options: TranscriptOptions,
): TranscriptSession {
  const { shared, ui } = options;
  let activeEditor: ComponentLike | undefined;
  let capturePrevious: PropertyDescriptor | undefined;
  let decorationDispose: (() => void) | undefined;
  let decorationWarned = false;
  let foldWarned = false;
  let disposed = false;

  function requestRender(): void {
    const tui = options.getTui() as unknown as
      | { requestImmediateRender?: () => void; requestRender?: () => void }
      | undefined;
    if (typeof tui?.requestImmediateRender === "function")
      tui.requestImmediateRender();
    else tui?.requestRender?.();
  }

  function read() {
    const tui = options.getTui();
    if (!tui)
      return {
        error: "pi-vim-editor can't read the transcript in this Pi version.",
      };
    const reading = readTranscript(tui);
    if ("error" in reading) {
      switch (reading.error) {
        case "regular":
          return { error: "Copy mode requires Pi's fullscreen TUI." };
        case "empty":
          return { error: "The transcript is empty." };
        default: {
          const issue = transcriptCompatibilityIssue(tui);
          return {
            error: issue
              ? `pi-vim-editor can't read the transcript (${issue.endpoint}) in this Pi version.`
              : "pi-vim-editor can't read the transcript in this Pi version.",
          };
        }
      }
    }
    return { view: reading.view };
  }

  function captureViewport(editor: ComponentLike): void {
    releaseViewport();
    try {
      const previous = Object.getOwnPropertyDescriptor(
        editor,
        "capturesViewportInput",
      );
      Object.defineProperty(editor, "capturesViewportInput", {
        configurable: true,
        enumerable: previous?.enumerable ?? false,
        get: () => true,
      });
      activeEditor = editor;
      capturePrevious = previous;
    } catch {
      activeEditor = undefined;
      capturePrevious = undefined;
      shared.notify(
        "pi-vim-editor can't capture viewport keys in copy mode.",
        "warning",
      );
    }
  }

  function releaseViewport(): void {
    const editor = activeEditor;
    const previous = capturePrevious;
    activeEditor = undefined;
    capturePrevious = undefined;
    if (!editor) return;
    try {
      if (previous)
        Object.defineProperty(editor, "capturesViewportInput", previous);
      else Reflect.deleteProperty(editor, "capturesViewportInput");
    } catch {
      // The editor may already be disposed; nothing left to restore.
    }
  }

  function installDecoration(): void {
    if (decorationDispose) return;
    const tui = options.getTui();
    if (tui?.mode !== "fullscreen") return;
    const proto = Object.getPrototypeOf(tui) as object | null;
    if (!proto) return;
    const descriptor = Object.getOwnPropertyDescriptor(proto, "applySelection");
    const original = descriptor?.value ?? Reflect.get(proto, "applySelection");
    if (typeof original !== "function") {
      if (!decorationWarned) {
        decorationWarned = true;
        shared.notify(
          "pi-vim-editor can't decorate the transcript in this Pi version.",
          "warning",
        );
      }
      return;
    }
    const patched = function (
      this: object,
      screen: string[],
      layout?: unknown,
    ): string[] {
      const nextLayout = layout ?? Reflect.get(this, "currentLayout");
      const base = original.call(this, screen, nextLayout) as string[];
      const decoration = copyMode.decoration();
      if (!decoration) return base;
      const target = this as {
        getShowHardwareCursor?: () => boolean;
        extractCursorPosition?: unknown;
      };
      let hardwareCursor = false;
      try {
        hardwareCursor =
          typeof target.getShowHardwareCursor === "function" &&
          typeof target.extractCursorPosition === "function" &&
          target.getShowHardwareCursor() === true;
      } catch {
        hardwareCursor = false;
      }
      options.renderCursor?.(hardwareCursor);
      return decorateScreen(base, nextLayout, decoration, { hardwareCursor });
    };
    try {
      Object.defineProperty(proto, "applySelection", {
        ...(descriptor ?? { configurable: true, writable: true }),
        value: patched,
      });
    } catch {
      if (!decorationWarned) {
        decorationWarned = true;
        shared.notify(
          "pi-vim-editor can't decorate the transcript in this Pi version.",
          "warning",
        );
      }
      return;
    }
    decorationDispose = () => {
      const current = Object.getOwnPropertyDescriptor(proto, "applySelection");
      if (current?.value !== patched) return;
      if (descriptor)
        Object.defineProperty(proto, "applySelection", descriptor);
      else Reflect.deleteProperty(proto, "applySelection");
    };
  }

  const host: CopyModeHost = {
    read,
    notify: (message, type) => shared.notify(message, type),
    requestRender,
    getRegister: () => shared.register,
    yank(register, copy) {
      shared.register = register;
      if (copy || shared.unnamed) shared.clipboard.write(register);
    },
    fold(action, all) {
      if (shared.fold) {
        shared.fold(action, all);
      } else if (!foldWarned) {
        foldWarned = true;
        shared.notify(
          "pi-vim-editor can't fold the transcript in this Pi version.",
          "warning",
        );
      }
    },
    onActive(active) {
      if (!active) {
        releaseViewport();
        return;
      }
      installDecoration();
      const tui = options.getTui();
      const focused = focusedComponent(tui);
      const editor = isEditor(focused) ? focused : options.getEditor();
      if (editor && isEditor(editor)) captureViewport(editor);
    },
  };

  const copyMode = new CopyMode(host);

  const removeListener = ui.onTerminalInput((data) => {
    if (disposed) return undefined;
    const tui = options.getTui();
    if (!tui) return undefined;
    if (!copyMode.active) {
      if (isKeyRelease(data)) return undefined;
      if (!options.bindings.some((key) => matchesKey(data, key as KeyId)))
        return undefined;
      if (tui.mode !== "fullscreen") {
        copyMode.enter();
        return { consume: true };
      }
      const candidate = tui as unknown as {
        hasOverlay?: () => boolean;
      };
      if (candidate.hasOverlay?.() !== false) return undefined;
      const focused = focusedComponent(tui);
      if (!isEditor(focused)) return undefined;
      copyMode.enter();
      return { consume: true };
    }

    if (tui.mode !== "fullscreen") {
      copyMode.exit();
      return { consume: true };
    }
    if (focusedComponent(tui) !== activeEditor) return undefined;
    copyMode.handleInput(data);
    return { consume: true };
  });

  return {
    status: () => copyMode.status(),
    cleanup() {
      if (disposed) return;
      disposed = true;
      removeListener();
      if (copyMode.active) copyMode.exit();
      releaseViewport();
      decorationDispose?.();
      decorationDispose = undefined;
    },
  };
}
