import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ generateContent: vi.fn() }));

vi.mock("@google/genai", () => ({
  GoogleGenAI: class {
    models = { generateContent: mocks.generateContent };
  },
}));

import { generateText } from "../lib/gemini.js";

beforeEach(() => {
  mocks.generateContent.mockReset();
  vi.stubEnv("GEMINI_API_KEY", "test-key");
  vi.stubEnv("GEMINI_MODEL", "test-model");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("generateText", () => {
  it("returns trimmed text", async () => {
    mocks.generateContent.mockResolvedValue({ text: "  market note  " });

    await expect(generateText("prompt")).resolves.toEqual({ ok: true, data: "market note" });
  });

  it("caps the answer at 2,500 characters", async () => {
    mocks.generateContent.mockResolvedValue({ text: "x".repeat(3_000) });

    const result = await generateText("prompt");

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data).toHaveLength(2_500);
  });

  it("reports a missing configuration", async () => {
    vi.stubEnv("GEMINI_API_KEY", "");

    await expect(generateText("prompt")).resolves.toEqual({
      ok: false,
      error: "Gemini not configured",
    });
    expect(mocks.generateContent).not.toHaveBeenCalled();
  });

  it("rejects an empty answer", async () => {
    mocks.generateContent.mockResolvedValue({ text: "   " });

    await expect(generateText("prompt")).resolves.toEqual({ ok: false, error: "empty answer" });
  });

  it("retries once on 429 and then succeeds", async () => {
    mocks.generateContent
      .mockRejectedValueOnce(Object.assign(new Error("rate limited"), { status: 429 }))
      .mockResolvedValueOnce({ text: "after retry" });

    const result = await generateText("prompt");

    expect(result).toEqual({ ok: true, data: "after retry" });
    expect(mocks.generateContent).toHaveBeenCalledTimes(2);
  });

  it("gives up after one retry and never throws", async () => {
    mocks.generateContent.mockRejectedValue(Object.assign(new Error("boom"), { status: 503 }));

    const result = await generateText("prompt");

    expect(result.ok).toBe(false);
    expect(mocks.generateContent).toHaveBeenCalledTimes(2);
  });

  it("does not retry a 400", async () => {
    mocks.generateContent.mockRejectedValue(Object.assign(new Error("bad request"), { status: 400 }));

    const result = await generateText("prompt");

    expect(result.ok).toBe(false);
    expect(mocks.generateContent).toHaveBeenCalledTimes(1);
  });
});
