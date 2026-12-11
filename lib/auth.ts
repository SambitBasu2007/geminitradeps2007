import { serviceClient } from "./db.js";

interface AuthedUser {
  id: string;
  email: string | null;
}

/** Minimal request shape, so handlers and tests agree without importing Vercel types. */
interface RequestLike {
  headers: Record<string, string | string[] | undefined>;
}

/**
 * Validates `Authorization: Bearer <access token>` against Supabase Auth.
 * Any missing, malformed or invalid token yields null; the caller answers 401.
 */
export async function requireUser(req: RequestLike): Promise<AuthedUser | null> {
  const header = req.headers.authorization;
  const raw = Array.isArray(header) ? header[0] : header;
  if (!raw) return null;

  const match = /^Bearer\s+(.+)$/i.exec(raw.trim());
  const token = match?.[1]?.trim();
  if (!token) return null;

  const client = serviceClient();
  const { data, error } = await client.auth.getUser(token);
  if (error || !data.user) return null;

  return { id: data.user.id, email: data.user.email ?? null };
}
