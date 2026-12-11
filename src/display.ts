export type Theme = "auto" | "light" | "dark";
export type TextSize = "normal" | "large";

export interface DisplayChoice {
  theme: Theme;
  size: TextSize;
}

export interface DisplayTarget {
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const THEME_KEY = "ndd-theme";
export const SIZE_KEY = "ndd-size";
export const DEFAULT_DISPLAY: DisplayChoice = { theme: "auto", size: "normal" };

function browserStorage(): StorageLike | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function parseTheme(value: string | null): Theme {
  return value === "light" || value === "dark" ? value : "auto";
}

function parseSize(value: string | null): TextSize {
  return value === "large" ? "large" : "normal";
}

/** Read the stored choices, ignoring invalid values and storage failures. */
export function loadDisplay(storage: StorageLike | null = browserStorage()): DisplayChoice {
  if (!storage) return { ...DEFAULT_DISPLAY };
  try {
    return {
      theme: parseTheme(storage.getItem(THEME_KEY)),
      size: parseSize(storage.getItem(SIZE_KEY)),
    };
  } catch {
    return { ...DEFAULT_DISPLAY };
  }
}

/** Persist the choices. Returns false when storage is missing or throws. */
export function saveDisplay(
  choice: DisplayChoice,
  storage: StorageLike | null = browserStorage(),
): boolean {
  if (!storage) return false;
  try {
    storage.setItem(THEME_KEY, choice.theme);
    storage.setItem(SIZE_KEY, choice.size);
    return true;
  } catch {
    return false;
  }
}

/** Put the choices on <html>; auto and normal remove the attribute. */
export function applyDisplay(target: DisplayTarget, choice: DisplayChoice): void {
  if (choice.theme === "auto") target.removeAttribute("data-theme");
  else target.setAttribute("data-theme", choice.theme);

  if (choice.size === "normal") target.removeAttribute("data-size");
  else target.setAttribute("data-size", choice.size);
}
