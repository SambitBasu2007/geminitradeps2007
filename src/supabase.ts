import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

function makeClient(): SupabaseClient | null {
  if (!url || !anonKey) return null;
  try {
    return createClient(url, anonKey);
  } catch {
    return null;
  }
}

/**
 * The browser Supabase client, or null when the build has no usable
 * configuration. Only the anon key and project URL reach this bundle; every
 * write still goes through row level security or the server.
 */
export const supabase: SupabaseClient | null = makeClient();
