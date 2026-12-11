import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const SRC = join(ROOT, "src");

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : entry.isFile() ? [full] : [];
  });
}

const files = walk(SRC).map((file) => ({ path: file, text: readFileSync(file, "utf8") }));
const css = readFileSync(join(SRC, "style.css"), "utf8");
const indexHtml = readFileSync(join(ROOT, "index.html"), "utf8");

describe("stylesheet", () => {
  it("uses the Apple surface tokens and one action blue", () => {
    for (const token of [
      "--primary: #0066cc;",
      "--primary-focus: #0071e3;",
      "--primary-on-dark: #2997ff;",
      "--ink: #1d1d1f;",
      "--canvas: #ffffff;",
      "--canvas-parchment: #f5f5f7;",
      "--surface-pearl: #fafafc;",
      "--surface-tile-1: #272729;",
      "--hairline: #e0e0e0;",
    ]) {
      expect(css).toContain(token);
    }
    expect(css).not.toContain("#1a4db3");
    expect(css).not.toContain("#8fb0ff");
  });

  it("stacks SF Pro first and falls back to the system UI", () => {
    expect(css).toMatch(/--font-display:\s*-apple-system/);
    expect(css).toContain("SF Pro Display");
    expect(css).toMatch(/--font-text:\s*-apple-system/);
    expect(css).toContain("SF Pro Text");
  });

  it("keeps the Apple radius grammar", () => {
    for (const token of [
      "--r-xs: 5px;",
      "--r-sm: 8px;",
      "--r-md: 11px;",
      "--r-lg: 18px;",
      "--r-pill: 9999px;",
    ]) {
      expect(css).toContain(token);
    }

    const allowed = new Set([
      "0",
      "var(--r-xs)",
      "var(--r-sm)",
      "var(--r-md)",
      "var(--r-lg)",
      "var(--r-pill)",
    ]);
    for (const match of css.matchAll(/border-radius\s*:\s*([^;]+);/g)) {
      const value = (match[1] ?? "").trim();
      expect(allowed.has(value), `unexpected border-radius: ${value}`).toBe(true);
    }
  });

  it("bans decorative gradients, shadows, motion, glass and external assets", () => {
    for (const banned of [
      /gradient/i,
      /box-shadow/i,
      /text-shadow/i,
      /transition/i,
      /animation/i,
      /blur\(/i,
      /backdrop/i,
      /@import/i,
      /url\(/i,
    ]) {
      expect(css).not.toMatch(banned);
    }
  });

  it("runs 1rem body copy on an 8px rhythm with two dark-theme entry points", () => {
    expect(css).toMatch(/font:\s*1rem\/1\.55 var\(--font\);/);
    expect(css).toContain("--space-xs: 8px;");
    expect(css).toContain("html[data-size='large'] { font-size: 112.5%; }");
    expect(css).toContain("@media (prefers-color-scheme: dark)");
    expect(css).toContain(":root:not([data-theme='light'])");
    expect(css).toContain(":root[data-theme='dark']");

    for (const token of [
      "--primary: #2997ff;",
      "--primary-focus: #2997ff;",
      "--ink: #f5f5f7;",
      "--body: #f5f5f7;",
      "--body-muted: #a1a1a6;",
      "--ink-muted-80: #d2d2d7;",
      "--ink-muted-48: #a1a1a6;",
      "--divider-soft: #2a2a2c;",
      "--hairline: #3a3a3c;",
      "--canvas: #000000;",
      "--canvas-parchment: #1d1d1f;",
      "--surface-pearl: #1d1d1f;",
      "--chip: #3a3a3c;",
      "--on-primary: #000000;",
      "--up: #55c77f;",
      "--down: #ff8080;",
      "--warn: #e3b24f;",
    ]) {
      expect(css.split(token).length - 1, token).toBe(2);
    }

    expect(indexHtml).toContain('content="light dark"');
  });
});

describe("markup and assets", () => {
  it("never uses markup strings or images", () => {
    for (const file of files) {
      expect(file.text, relative(ROOT, file.path)).not.toContain("innerHTML");
      expect(file.text, relative(ROOT, file.path)).not.toContain("<img");
    }
    expect(indexHtml).not.toContain("innerHTML");
    expect(indexHtml).not.toContain("<img");
  });

  it("contains no emoji", () => {
    const emoji = /\p{Extended_Pictographic}/u;
    for (const file of files) {
      expect(emoji.test(file.text), relative(ROOT, file.path)).toBe(false);
    }
    expect(emoji.test(indexHtml)).toBe(false);
  });

  it("loads no external resource", () => {
    const external = /https?:\/\//i;
    for (const file of files) {
      expect(external.test(file.text), relative(ROOT, file.path)).toBe(false);
    }
    expect(external.test(indexHtml)).toBe(false);
  });
});
