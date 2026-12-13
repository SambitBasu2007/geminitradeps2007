import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();

function read(path: string): string {
  return readFileSync(join(ROOT, path), "utf8");
}

const ENV_NAMES = [
  "VITE_SUPABASE_URL",
  "VITE_SUPABASE_ANON_KEY",
  "SUPABASE_URL",
  "SUPABASE_SERVICE_ROLE_KEY",
  "GEMINI_API_KEY",
  "GEMINI_MODEL",
  "CRON_SECRET",
  "ADMIN_EMAILS",
  "RETENTION_DAYS",
  "EXPLAIN_LIMIT_PER_DAY",
  "RESCAN_LIMIT_PER_DAY",
  "CHECK_LIMIT_PER_DAY",
  "RUN_500_WITH_50",
];

describe("environment documentation", () => {
  it("lists every variable in .env.example with no values", () => {
    const lines = read(".env.example")
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line !== "" && !line.startsWith("#"));

    expect(lines).toEqual(ENV_NAMES.map((name) => `${name}=`));
  });

  it("documents every variable in the README and marks the public pair", () => {
    const readme = read("README.md");

    for (const name of ENV_NAMES) expect(readme).toContain(name);
    expect(readme).toContain("Only `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` are public");
  });
});

describe("route guards", () => {
  it("protects every signed-in route with requireUser", () => {
    for (const route of ["api/check.ts", "api/rescan.ts", "api/status.ts"]) {
      const text = read(route);
      expect(text, route).toContain("requireUser");
      expect(text.indexOf("await requireUser"), route).toBeGreaterThan(-1);
    }
  });

  it("sends both cron routes through the shared secret-checking handler", () => {
    for (const route of ["api/cron/morning.ts", "api/cron/evening.ts"]) {
      expect(read(route), route).toContain("handleCron");
    }
    const cron = read("lib/cron.ts");
    expect(cron.indexOf("cronAuthorized(req)")).toBeLessThan(cron.indexOf("runReport(kind"));
  });

  it("leaves health public and method-guarded", () => {
    const health = read("api/health.ts");

    expect(health).not.toContain("requireUser");
    expect(health).toContain('req.method !== "GET"');
  });
});

describe("built bundle", () => {
  const dist = join(ROOT, "dist");
  const hasDist = existsSync(dist);

  function walk(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const full = join(dir, entry.name);
      return entry.isDirectory() ? walk(full) : entry.isFile() ? [full] : [];
    });
  }

  it.skipIf(!hasDist)("contains no server key name or key-shaped secret", () => {
    const files = walk(dist);
    const text = files.map((file) => readFileSync(file, "utf8")).join("\n");

    expect(text).not.toContain("SUPABASE_SERVICE_ROLE_KEY");
    expect(text).not.toContain("GEMINI_API_KEY");
    expect(text).not.toContain("CRON_SECRET");
    expect(text).not.toMatch(/AIza[0-9A-Za-z_-]{20,}/);
    expect(text).not.toMatch(/eyJ[A-Za-z0-9_-]{20,}/);
  });

  it.skipIf(!hasDist)("does not reference the Python reference folder", () => {
    const files = walk(dist);

    for (const file of files) {
      expect(relative(ROOT, file)).not.toContain("reference");
    }
  });
});
