import type { VercelRequest, VercelResponse } from "@vercel/node";
import { isAdmin } from "../lib/admin.js";
import {
  loadAppSettings,
  loadUniverseSettings,
  saveAppSettings,
  saveUniverseSettings,
  validateAppSettings,
  validateUniverseSettings,
} from "../lib/appSettings.js";
import { requireUser } from "../lib/auth.js";
import { serviceClient } from "../lib/db.js";
import { catchError, fail, noStore } from "../lib/http.js";

export const config = { maxDuration: 120 };

function bodyOf(req: VercelRequest): unknown {
  const raw = req.body as unknown;
  if (typeof raw === "string") {
    try {
      return JSON.parse(raw) as unknown;
    } catch {
      return null;
    }
  }
  return raw;
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  noStore(res);

  if (req.method !== "GET" && req.method !== "PUT") {
    fail(res, 405, "Method not allowed");
    return;
  }

  try {
    const user = await requireUser(req);
    if (!user) {
      fail(res, 401, "Not signed in");
      return;
    }
    if (!isAdmin(user.email)) {
      fail(res, 403, "Admin only");
      return;
    }

    const client = serviceClient();

    if (req.method === "GET") {
      const [settings, universe] = await Promise.all([
        loadAppSettings(client),
        loadUniverseSettings(client),
      ]);
      res.status(200).json({ settings, universe });
      return;
    }

    const body = bodyOf(req);
    const checked = validateAppSettings(body);
    if (!checked.ok) {
      fail(res, 400, checked.error);
      return;
    }

    const universe = validateUniverseSettings(body, await loadUniverseSettings(client));
    if (!universe.ok) {
      fail(res, 400, universe.error);
      return;
    }

    await saveAppSettings(client, checked.settings, user.id);
    await saveUniverseSettings(client, universe.settings, user.id);
    res.status(200).json({ settings: checked.settings, universe: universe.settings });
  } catch (error) {
    catchError(res, error);
  }
}
