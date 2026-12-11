import type { VercelRequest, VercelResponse } from "@vercel/node";
import { isAdmin } from "../lib/admin.js";
import {
  loadAppSettings,
  saveAppSettings,
  validateAppSettings,
} from "../lib/appSettings.js";
import { requireUser } from "../lib/auth.js";
import { serviceClient } from "../lib/db.js";
import { catchError, fail, noStore } from "../lib/http.js";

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
      res.status(200).json({ settings: await loadAppSettings(client) });
      return;
    }

    const checked = validateAppSettings(bodyOf(req));
    if (!checked.ok) {
      fail(res, 400, checked.error);
      return;
    }

    await saveAppSettings(client, checked.settings, user.id);
    res.status(200).json({ settings: checked.settings });
  } catch (error) {
    catchError(res, error);
  }
}
