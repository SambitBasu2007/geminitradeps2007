import type { VercelRequest, VercelResponse } from "@vercel/node";
import { noStore } from "../lib/http.js";
import { nowIso } from "../lib/time.js";

export const config = { maxDuration: 120 };

export default function handler(req: VercelRequest, res: VercelResponse): void {
  noStore(res);

  if (req.method !== "GET") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }

  res.status(200).json({ ok: true, time: nowIso() });
}
