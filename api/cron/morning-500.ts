import type { VercelRequest, VercelResponse } from "@vercel/node";
import { handleCron } from "../../lib/cron.js";

export default function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  return handleCron("morning", req, res, "nifty500");
}
