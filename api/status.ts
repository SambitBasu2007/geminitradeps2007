import type { VercelRequest, VercelResponse } from "@vercel/node";
import { isAdmin } from "../lib/admin.js";
import { loadAppSettings, loadUniverseSettings } from "../lib/appSettings.js";
import { requireUser } from "../lib/auth.js";
import { serviceClient } from "../lib/db.js";
import { geminiConfigured } from "../lib/env.js";
import { catchError, fail, noStore } from "../lib/http.js";
import { holidaysConfigured } from "../lib/holidays.js";
import { countToday, limits } from "../lib/usage.js";
import type { Universe } from "../shared/types.js";

export const config = { maxDuration: 120 };

interface ReportHeader {
  run_date: string;
  status: string;
  created_at: string;
}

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
    const latestFor = async (kind: "morning" | "evening", universe: Universe) => {
      let query = client
        .from("reports")
        .select("run_date,status,created_at")
        .eq("kind", kind);
      const { data, error } = await query
        .eq("universe", universe)
        .order("run_date", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return (data as ReportHeader | null) ?? null;
    };

    const [morning, evening, morning500, evening500, universeSettings] = await Promise.all([
      latestFor("morning", "nifty50"),
      latestFor("evening", "nifty50"),
      latestFor("morning", "nifty500"),
      latestFor("evening", "nifty500"),
      loadUniverseSettings(client),
    ]);

    const app = await loadAppSettings(client);
    const daily = limits(app.explainLimitPerDay);
    const [checkUsed, explainUsed, rescanUsed] = await Promise.all([
      countToday(client, user.id, "check"),
      countToday(client, user.id, "explain"),
      countToday(client, user.id, "rescan"),
    ]);

    res.status(200).json({
      morning,
      evening,
      morning500,
      evening500,
      nifty500Enabled: universeSettings.nifty500Enabled,
      universeSettings,
      holidaysConfigured: holidaysConfigured(),
      geminiConfigured: geminiConfigured(),
      retentionDays: app.retentionDays,
      limits: daily,
      remaining: {
        check: Math.max(0, daily.check - checkUsed),
        explain: Math.max(0, daily.explain - explainUsed),
        rescan: Math.max(0, daily.rescan - rescanUsed),
      },
      isAdmin: isAdmin(user.email),
      appSettings: app,
    });
  } catch (error) {
    catchError(res, error);
  }
}
