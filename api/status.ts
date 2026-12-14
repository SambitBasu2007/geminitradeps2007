import type { VercelRequest, VercelResponse } from "@vercel/node";
import { isAdmin } from "../lib/admin.js";
import { loadAppSettings, loadUniverseSettings } from "../lib/appSettings.js";
import { requireUser } from "../lib/auth.js";
import { serviceClient } from "../lib/db.js";
import { geminiConfigured } from "../lib/env.js";
import { catchError, fail, noStore } from "../lib/http.js";
import { holidaysConfigured } from "../lib/holidays.js";
import { countsToday, limits } from "../lib/usage.js";
import type { Universe } from "../shared/types.js";

export const config = { maxDuration: 120 };

interface ReportHeader {
  run_date: string;
  kind: string;
  universe?: Universe;
  status: string;
  created_at: string;
}

const HEADER_LIMIT = 40;

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  noStore(res);

  if (req.method !== "GET") {
    fail(res, 405, "Method not allowed");
    return;
  }

  try {
    const user = await requireUser(req);
    if (!user) {
      fail(res, 401, "Not signed in");
      return;
    }

    const client = serviceClient();

    // One query for the recent report headers, one for today's usage, one for
    // the watchlist counts. The browser cache in src/cache.ts handles repeats.
    const [headersResult, usage, listSymbols, app, universeSettings] = await Promise.all([
      client
        .from("reports")
        .select("run_date,kind,universe,status,created_at")
        .order("run_date", { ascending: false })
        .limit(HEADER_LIMIT),
      countsToday(client, user.id),
      client.from("watchlist").select("universe").limit(1000),
      loadAppSettings(client),
      loadUniverseSettings(client),
    ]);

    if (headersResult.error) throw new Error(headersResult.error.message);

    const headers = (headersResult.data ?? []) as ReportHeader[];
    const latest = (kind: "morning" | "evening", universe: Universe): ReportHeader | null =>
      headers.find((row) => row.kind === kind && (row.universe ?? "nifty50") === universe) ??
      null;

    const listCounts = { nifty50: 0, nifty500: 0 };
    if (!listSymbols.error) {
      for (const row of (listSymbols.data ?? []) as Array<{ universe?: unknown }>) {
        if (row.universe === "nifty500") listCounts.nifty500++;
        else if (row.universe === "nifty50" || row.universe === undefined) listCounts.nifty50++;
      }
    }

    const daily = limits(app.explainLimitPerDay);

    res.status(200).json({
      morning: latest("morning", "nifty50"),
      evening: latest("evening", "nifty50"),
      morning500: latest("morning", "nifty500"),
      evening500: latest("evening", "nifty500"),
      listCounts,
      nifty500Enabled: universeSettings.nifty500Enabled,
      universeSettings,
      holidaysConfigured: holidaysConfigured(),
      geminiConfigured: geminiConfigured(),
      retentionDays: app.retentionDays,
      limits: daily,
      remaining: {
        check: Math.max(0, daily.check - usage.check),
        explain: Math.max(0, daily.explain - usage.explain),
        rescan: Math.max(0, daily.rescan - usage.rescan),
      },
      isAdmin: isAdmin(user.email),
      appSettings: app,
    });
  } catch (error) {
    catchError(res, error);
  }
}
