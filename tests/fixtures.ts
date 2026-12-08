import { KeybindingsManager, TUI_KEYBINDINGS } from "@earendil-works/pi-tui";

/** Minimal stand-ins for what an editor factory receives from Pi. */
export const tui = {
  mode: "regular",
  terminal: { rows: 24, columns: 80 },
  requestRender() {},
};
export const theme = { borderColor: (s: string) => s, selectList: {} };
export const keybindings = () =>
  new KeybindingsManager({
    ...TUI_KEYBINDINGS,
    "app.interrupt": { defaultKeys: "escape", description: "Interrupt" },
    "app.exit": { defaultKeys: "ctrl+d", description: "Exit" },
    "app.tools.expand": { defaultKeys: "ctrl+o", description: "Tool output" },
    "app.thinking.toggle": { defaultKeys: "ctrl+t", description: "Thinking" },
    "app.message.followUp": {
      defaultKeys: "alt+enter",
      description: "Queue follow-up message",
    },
  });
