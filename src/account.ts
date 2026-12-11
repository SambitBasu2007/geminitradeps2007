import type { SupabaseClient } from "@supabase/supabase-js";

export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_TOO_SHORT = "Use at least 12 characters.";
export const PASSWORD_MISMATCH = "The passwords do not match.";
export const PASSWORD_CHANGED = "Password changed.";
export const SIGNED_OUT_EVERYWHERE = "Signed out on all devices.";

/** The first password problem, or null when the pair is ready to submit. */
export function passwordProblem(newPassword: string, confirmPassword: string): string | null {
  if (newPassword.length < PASSWORD_MIN_LENGTH) return PASSWORD_TOO_SHORT;
  if (newPassword !== confirmPassword) return PASSWORD_MISMATCH;
  return null;
}

/** Change the signed-in user's password. Returns the message to show. */
export async function changePassword(
  client: SupabaseClient,
  newPassword: string,
  confirmPassword: string,
): Promise<string> {
  const problem = passwordProblem(newPassword, confirmPassword);
  if (problem) return problem;

  const { error } = await client.auth.updateUser({ password: newPassword });
  return error ? error.message : PASSWORD_CHANGED;
}

/** End the session on every device. Returns an error message, or the success text. */
export async function signOutEverywhere(client: SupabaseClient): Promise<string> {
  const { error } = await client.auth.signOut({ scope: "global" });
  return error ? error.message : SIGNED_OUT_EVERYWHERE;
}
