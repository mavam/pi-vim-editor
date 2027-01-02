// Vim keys in every composer, and the mode in the row below the field.
import { Composer, Text } from "@earendil-works/elanor-react";
import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import {
  type ComposerPart,
  ComposerParts,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { type Actions, Field, fieldAround } from "./field.ts";
import { vimPlugin } from "./plugin.ts";
import styles from "./vim.module.css";
import { Vim } from "./vim.ts";

/**
 * A phone or tablet, as Pi Roam's own composer tells: there's no Esc key, and
 * our part would take one of the two places for buttons below the field.
 */
const TOUCH = "(pointer: coarse)";

export default defineFacet((host) => {
  contribute(host, vimPlugin.id("composer"), (self) => {
    const touch = matchMedia(TOUCH);
    const parts = self.writable(partsFor(touch));
    self.contribute(ComposerParts, parts);
    self.open(
      async () => {
        // A tablet can get a trackpad or lose it.
        const changed = () => parts.set(partsFor(touch));
        touch.addEventListener("change", changed);
        changed();
        return changed;
      },
      (changed) => touch.removeEventListener("change", changed),
    );
  });
});

const MODE: readonly ComposerPart[] = [
  { slot: "footer", part: vimPlugin.id("mode"), component: VimMode },
];
const NONE: readonly ComposerPart[] = [];

const partsFor = (touch: MediaQueryList) => (touch.matches ? NONE : MODE);

/** Renders inside the composer, which is how it reaches the composer's actions. */
function VimMode() {
  const actions: Actions = Composer.useActions();
  const { empty } = Composer.useStatus();
  const place = useRef<HTMLSpanElement>(null);
  const vim = useRef<Vim>(undefined);
  const [mode, setMode] = useState<string>();
  useLayoutEffect(() => {
    const element = fieldAround(place.current);
    if (element === undefined) return;
    const here = new Vim(new Field(element, actions), setMode);
    vim.current = here;
    return () => {
      vim.current = undefined;
      here.dispose();
    };
  }, [actions]);
  useEffect(() => {
    if (empty) vim.current?.emptied();
  }, [empty]);
  return (
    <span data-vim-mode={mode ?? ""} ref={place}>
      {mode === undefined ? null : <Text className={styles.mode}>{mode}</Text>}
    </span>
  );
}
