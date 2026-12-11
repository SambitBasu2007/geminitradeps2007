import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  appSettingsFromRow,
  clearAppSettingsCache,
  fallbackAppSettings,
  loadAppSettings,
  validateAppSettings,
} from "../lib/appSettings.js";
import { adminEmails, isAdmin } from "../lib/admin.js";
import { makeClient, makeState, type FakeState } from "./helpers/fakeSupabase.js";

const FULL_ROW = {
  ai_enabled: false,
  retention_days: 30,
  top_n: 7,
  next_n: 20,
  min_score_highlight: 70,
  explain_limit_per_day: 3,
};

let state: FakeState;

beforeEach(() => {
  clearAppSettingsCache();
  state = makeState();
  vi.stubEnv("ADMIN_EMAILS", " Owner@Example.com , second@example.com ");
  vi.stubEnv("EXPLAIN_LIMIT_PER_DAY", "9");
  vi.stubEnv("RETENTION_DAYS", "21");
});

afterEach(() => {
  clearAppSettingsCache();
  vi.unstubAllEnvs();
});

describe("admin list", () => {
  it("reads comma-separated emails, ignoring case and blanks", () => {
    expect(adminEmails()).toEqual(["owner@example.com", "second@example.com"]);
    expect(isAdmin("OWNER@example.com")).toBe(true);
    expect(isAdmin(" owner@example.com ")).toBe(true);
    expect(isAdmin("nobody@example.com")).toBe(false);
    expect(isAdmin(null)).toBe(false);
  });

  it("treats a missing variable as an empty list", () => {
    vi.stubEnv("ADMIN_EMAILS", "");
    expect(adminEmails()).toEqual([]);
    expect(isAdmin("owner@example.com")).toBe(false);
  });
});

describe("app settings", () => {
  it("falls back to the environment and built-in counts", () => {
    expect(fallbackAppSettings()).toEqual({
      aiEnabled: true,
      retentionDays: 21,
      topN: 5,
      nextN: 15,
      minScoreHighlight: 60,
      explainLimitPerDay: 9,
    });
  });

  it("reads a valid row and rejects out-of-range fields one at a time", () => {
    expect(appSettingsFromRow(FULL_ROW)).toEqual({
      aiEnabled: false,
      retentionDays: 30,
      topN: 7,
      nextN: 20,
      minScoreHighlight: 70,
      explainLimitPerDay: 3,
    });

    const mixed = appSettingsFromRow({
      ...FULL_ROW,
      retention_days: 500,
      top_n: 2,
      next_n: 4,
      min_score_highlight: -1,
      explain_limit_per_day: 31,
    });
    expect(mixed.retentionDays).toBe(21);
    expect(mixed.topN).toBe(5);
    expect(mixed.nextN).toBe(15);
    expect(mixed.minScoreHighlight).toBe(60);
    expect(mixed.explainLimitPerDay).toBe(9);
  });

  it("uses the fallback when the table has no row", async () => {
    const settings = await loadAppSettings(makeClient(state));
    expect(settings).toEqual(fallbackAppSettings());
  });

  it("caches a read for sixty seconds", async () => {
    state.appSettings = { ...FULL_ROW };
    const client = makeClient(state);

    const first = await loadAppSettings(client, 1_000);
    state.appSettings = { ...FULL_ROW, top_n: 3 };
    const cached = await loadAppSettings(client, 59_000);
    const fresh = await loadAppSettings(client, 61_001);

    expect(first.topN).toBe(7);
    expect(cached.topN).toBe(7);
    expect(fresh.topN).toBe(3);
  });

  it("validates every field and the AI switch", () => {
    const good = validateAppSettings({
      aiEnabled: true,
      retentionDays: 14,
      topN: 5,
      nextN: 15,
      minScoreHighlight: 60,
      explainLimitPerDay: 5,
    });
    expect(good.ok).toBe(true);

    expect(validateAppSettings(null).ok).toBe(false);
    expect(validateAppSettings({ ...FULL_ROW, aiEnabled: "yes" }).ok).toBe(false);
    expect(
      validateAppSettings({
        aiEnabled: true,
        retentionDays: 2,
        topN: 5,
        nextN: 15,
        minScoreHighlight: 60,
        explainLimitPerDay: 5,
      }).ok,
    ).toBe(false);
    expect(
      validateAppSettings({
        aiEnabled: true,
        retentionDays: 14,
        topN: 11,
        nextN: 15,
        minScoreHighlight: 60,
        explainLimitPerDay: 5,
      }).ok,
    ).toBe(false);
  });
});
