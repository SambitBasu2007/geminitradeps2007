import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const schema = readFileSync(join(ROOT, "supabase", "schema.sql"), "utf8");
const verify = readFileSync(join(ROOT, "supabase", "verify.sql"), "utf8");

const TABLES = ["watchlist", "settings", "reports", "checks", "usage_log"] as const;

describe("Supabase schema", () => {
  it("creates the five tables the app uses", () => {
    for (const table of TABLES) {
      expect(schema, table).toMatch(new RegExp(`create table public\\.${table}\\b`));
    }
  });

  it("enables row level security on every table", () => {
    for (const table of TABLES) {
      expect(schema, table).toMatch(
        new RegExp(`alter table public\\.${table} enable row level security;`),
      );
    }
    expect(verify).toContain("rls_enabled");
  });

  it("has no policy on usage_log and no insert policy on reports or checks", () => {
    const policyTargets = [...schema.matchAll(/create policy\s+"[^"]+"\s+on\s+public\.(\w+)/g)].map(
      (match) => match[1],
    );

    expect(policyTargets).not.toContain("usage_log");
    expect(policyTargets.filter((name) => name === "reports")).toHaveLength(1);
    expect(policyTargets.filter((name) => name === "checks")).toHaveLength(1);
    expect(schema).toContain("for select to authenticated");
    expect(schema).toContain("-- usage_log has no policies on purpose");
  });

  it("ships the Nifty 50 seed, unique and complete", () => {
    const body = /unnest\(array\[([\s\S]*?)\]\)/.exec(schema)?.[1] ?? "";
    const symbols = [...body.matchAll(/'([^']+)'/g)].map((match) => match[1]);

    expect(symbols).toHaveLength(50);
    expect(new Set(symbols).size).toBe(50);
    expect(symbols).toContain("TCS.NS");
    expect(symbols).toContain("RELIANCE.NS");
  });

  it("keeps one report per day and kind, and a clamped cleanup function", () => {
    expect(schema).toContain("unique (run_date, kind)");
    expect(schema).toContain("create or replace function public.cleanup_old_data(keep_days int)");
    expect(schema).toContain("grant execute on function public.cleanup_old_data(int) to service_role");
  });
});
