import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const SCANNED = ["lib", "api", "src"];

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return entry.isFile() && entry.name.endsWith(".ts") ? [full] : [];
  });
}

describe("wording", () => {
  it("never uses the banned words outside the prompt rule that bans them", () => {
    const allowed = new Set([join("lib", "prompts.ts")]);
    const offenders: string[] = [];

    for (const folder of SCANNED) {
      const start = join(ROOT, folder);
      if (!statSync(start).isDirectory()) continue;

      for (const file of sourceFiles(start)) {
        const path = relative(ROOT, file);
        if (allowed.has(path)) continue;

        const text = readFileSync(file, "utf8").toLowerCase();
        if (text.includes("sure shot") || text.includes("guaranteed")) offenders.push(path);
      }
    }

    expect(offenders).toEqual([]);
  });

  it("keeps the ban itself in the shared rules", () => {
    const rules = readFileSync(join(ROOT, "lib", "prompts.ts"), "utf8");

    expect(rules).toContain("never use the words sure shot, guaranteed or will go up");
  });
});
