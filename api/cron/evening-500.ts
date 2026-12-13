import type { VercelRequest, VercelResponse } from "@vercel/node";
import { handleCron } from "../../lib/cron.js";

export const config = { maxDuration: 300 };

export default function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  return handleCron("evening", req, res, "nifty500");
}
