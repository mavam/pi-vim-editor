/** `vimEditor.copyModeBind` settings parser. */

export const DEFAULT_COPY_MODE_BIND = "alt+v";

export type CopyModeBind = {
  keys: string[];
  /** True when the setting was present but invalid. */
  invalid: boolean;
};

/** Parse `vimEditor.copyModeBind`: a key string, an array of keys, or [] to disable. */
export function copyModeBind(value: unknown): CopyModeBind {
  if (value === undefined)
    return { keys: [DEFAULT_COPY_MODE_BIND], invalid: false };
  if (typeof value === "string") {
    const key = value.trim();
    return key
      ? { keys: [key], invalid: false }
      : { keys: [DEFAULT_COPY_MODE_BIND], invalid: true };
  }
  if (!Array.isArray(value))
    return { keys: [DEFAULT_COPY_MODE_BIND], invalid: true };
  if (value.length === 0) return { keys: [], invalid: false };
  const keys: string[] = [];
  for (const item of value) {
    if (typeof item !== "string" || item.trim() === "")
      return { keys: [DEFAULT_COPY_MODE_BIND], invalid: true };
    keys.push(item.trim());
  }
  return { keys, invalid: false };
}
