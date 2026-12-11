import { describe, expect, it } from "vitest";
import {
  applyDisplay,
  DEFAULT_DISPLAY,
  loadDisplay,
  saveDisplay,
  SIZE_KEY,
  THEME_KEY,
  type DisplayTarget,
  type StorageLike,
} from "../src/display.js";

class MemoryStorage implements StorageLike {
  private readonly values = new Map<string, string>();

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }
}

class ThrowingStorage implements StorageLike {
  getItem(): string | null {
    throw new Error("storage unavailable");
  }

  setItem(): void {
    throw new Error("storage unavailable");
  }
}

function recordingTarget(): { target: DisplayTarget; calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    target: {
      setAttribute(name, value) {
        calls.push(`set:${name}=${value}`);
      },
      removeAttribute(name) {
        calls.push(`remove:${name}`);
      },
    },
  };
}

describe("display attributes", () => {
  it("sets dark and large, and removes the attributes for auto and normal", () => {
    const { target, calls } = recordingTarget();

    applyDisplay(target, { theme: "dark", size: "large" });
    expect(calls).toEqual(["set:data-theme=dark", "set:data-size=large"]);

    calls.length = 0;
    applyDisplay(target, { theme: "auto", size: "normal" });
    expect(calls).toEqual(["remove:data-theme", "remove:data-size"]);
  });
});

describe("stored display choices", () => {
  it("loads valid values", () => {
    const storage = new MemoryStorage();
    storage.setItem(THEME_KEY, "light");
    storage.setItem(SIZE_KEY, "large");

    expect(loadDisplay(storage)).toEqual({ theme: "light", size: "large" });
  });

  it("ignores invalid values", () => {
    const storage = new MemoryStorage();
    storage.setItem(THEME_KEY, "purple");
    storage.setItem(SIZE_KEY, "huge");

    expect(loadDisplay(storage)).toEqual(DEFAULT_DISPLAY);
  });

  it("does not crash when storage throws", () => {
    const storage = new ThrowingStorage();

    expect(loadDisplay(storage)).toEqual(DEFAULT_DISPLAY);
    expect(saveDisplay({ theme: "dark", size: "large" }, storage)).toBe(false);
  });

  it("saves both keys", () => {
    const storage = new MemoryStorage();

    expect(saveDisplay({ theme: "dark", size: "large" }, storage)).toBe(true);
    expect(storage.getItem(THEME_KEY)).toBe("dark");
    expect(storage.getItem(SIZE_KEY)).toBe("large");
  });
});
