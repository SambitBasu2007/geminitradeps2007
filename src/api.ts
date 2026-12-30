import { supabase } from "./supabase.js";
import { cached } from "./cache.js";

/** A failed API call, carrying the server's message and HTTP status. */
class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/**
 * Fetch a same-origin API route with the current access token. Parses JSON,
 * throws ApiError on failure, and signs the user out on a 401.
 */
export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const client = supabase;
  if (!client) throw new ApiError("The app is not configured.", 0);

  const { data } = await client.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new ApiError("Not signed in", 401);

  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${token}`);
  if (init.body !== undefined && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const request = async (): Promise<T> => {
    let response: Response;
    try {
      response = await fetch(path, { ...init, headers });
    } catch {
      throw new ApiError("Could not reach the server.", 0);
    }

    const text = await response.text();
    let body: unknown = null;
    if (text) {
      try {
        body = JSON.parse(text) as unknown;
      } catch {
        body = null;
      }
    }

    if (!response.ok) {
      if (response.status === 401) await client.auth.signOut();
      const serverMessage =
        typeof body === "object" && body !== null && "error" in body
          ? String((body as { error: unknown }).error)
          : "";
      throw new ApiError(serverMessage || `Request failed (${response.status}).`, response.status);
    }

    // A page instead of JSON means the API functions are not being served.
    if (body === null) {
      throw new ApiError(
        "The app's server is not responding. If you are running it locally, use npm run dev:full.",
        response.status,
      );
    }

    return body as T;
  };

  const method = (init.method ?? "GET").toUpperCase();
  if (path === "/api/status" && method === "GET") {
    return cached(`api:status:${data.session?.user.id ?? "anonymous"}`, 30_000, request);
  }
  return request();
}

interface Quota {
  checkLeft: number;
  explainLeft: number;
}

export interface AppSettings {
  aiEnabled: boolean;
  retentionDays: number;
  topN: number;
  nextN: number;
  minScoreHighlight: number;
  explainLimitPerDay: number;
}

export interface UniverseSettings {
  nifty500Enabled: boolean;
  nifty500Candidates: number;
  nifty500MinTradedValue: number;
}

export interface StatusResponse {
  morning: { run_date: string; status: string; created_at: string } | null;
  evening: { run_date: string; status: string; created_at: string } | null;
  morning500: { run_date: string; status: string; created_at: string } | null;
  evening500: { run_date: string; status: string; created_at: string } | null;
  nifty500Enabled: boolean;
  universeSettings: UniverseSettings;
  holidaysConfigured: boolean;
  geminiConfigured: boolean;
  retentionDays: number;
  limits: { check: number; explain: number; rescan: number };
  remaining: { check: number; explain: number; rescan: number };
  isAdmin: boolean;
  appSettings: AppSettings;
}

export interface AdminSettingsResponse {
  settings: AppSettings;
  universe?: UniverseSettings;
}

export interface CheckResponse {
  checkId: string;
  result: import("../shared/types.js").TradeCheckResult;
  aiText: string | null;
  aiError: string | null;
  quota: Quota;
}

export interface PaperResponse {
  trade: import("../shared/types.js").PaperTrade;
}

export interface RescanResponse {
  universe?: import("../shared/types.js").Universe;
  ranking: import("../shared/types.js").Ranking;
  scannedAt: string;
  quota: { rescanLeft: number };
  cached: boolean;
}
