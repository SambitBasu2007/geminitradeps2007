import { GoogleGenAI } from "@google/genai";
import type { Fetched } from "../shared/types.js";

const TIMEOUT_MS = 30_000;
const RETRIES = 1;
const BACKOFF_MS = 600;
const MAX_CHARS = 2_500;

function timeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

function statusOf(error: unknown): number | null {
  if (typeof error !== "object" || error === null) return null;
  const record = error as { status?: unknown; code?: unknown; response?: { status?: unknown } };
  for (const value of [record.status, record.response?.status, record.code]) {
    if (typeof value === "number") return value;
  }
  return null;
}

function retriable(error: unknown): boolean {
  if (error instanceof Error && error.message === "timeout") return true;
  const status = statusOf(error);
  if (status === 429 || (status !== null && status >= 500)) return true;
  const message = error instanceof Error ? error.message : "";
  return /network|fetch failed|timeout|ECONN|ENOTFOUND|EAI_AGAIN/i.test(message);
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * One Gemini call. Returns typed errors, never throws, and never logs the
 * prompt, the key or the error body.
 */
export async function generateText(prompt: string): Promise<Fetched<string>> {
  const apiKey = process.env.GEMINI_API_KEY;
  const model = process.env.GEMINI_MODEL;
  if (!apiKey || !model) return { ok: false, error: "Gemini not configured" };

  const ai = new GoogleGenAI({ apiKey });
  let lastError = "request failed";

  for (let attempt = 0; attempt <= RETRIES; attempt++) {
    if (attempt > 0) await wait(BACKOFF_MS);

    try {
      const response = await timeout(
        ai.models.generateContent({ model, contents: prompt }),
        TIMEOUT_MS,
      );
      const text = (response.text ?? "").trim();
      if (!text) return { ok: false, error: "empty answer" };
      return { ok: true, data: text.slice(0, MAX_CHARS) };
    } catch (error) {
      if (!retriable(error)) return { ok: false, error: "request failed" };
      lastError = error instanceof Error && error.message === "timeout" ? "timeout" : "network error";
    }
  }

  return { ok: false, error: lastError };
}
