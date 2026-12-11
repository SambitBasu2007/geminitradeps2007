import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import {
  changePassword,
  passwordProblem,
  PASSWORD_CHANGED,
  PASSWORD_MISMATCH,
  PASSWORD_TOO_SHORT,
  signOutEverywhere,
  SIGNED_OUT_EVERYWHERE,
} from "../src/account.js";

function clientWith(auth: Record<string, unknown>): SupabaseClient {
  return { auth } as unknown as SupabaseClient;
}

describe("password change", () => {
  it("rejects a password shorter than 12 characters", async () => {
    const updateUser = vi.fn();
    const client = clientWith({ updateUser });

    expect(passwordProblem("short", "short")).toBe(PASSWORD_TOO_SHORT);
    expect(await changePassword(client, "short", "short")).toBe(PASSWORD_TOO_SHORT);
    expect(updateUser).not.toHaveBeenCalled();
  });

  it("rejects a mismatch", async () => {
    const updateUser = vi.fn();
    const client = clientWith({ updateUser });

    expect(passwordProblem("long-enough-pass", "different-pass")).toBe(PASSWORD_MISMATCH);
    expect(await changePassword(client, "long-enough-pass", "different-pass")).toBe(
      PASSWORD_MISMATCH,
    );
    expect(updateUser).not.toHaveBeenCalled();
  });

  it("sends the new password and reports success", async () => {
    const updateUser = vi.fn().mockResolvedValue({ data: { user: null }, error: null });
    const client = clientWith({ updateUser });

    expect(await changePassword(client, "long-enough-pass", "long-enough-pass")).toBe(
      PASSWORD_CHANGED,
    );
    expect(updateUser).toHaveBeenCalledWith({ password: "long-enough-pass" });
  });

  it("returns the server error message", async () => {
    const updateUser = vi.fn().mockResolvedValue({
      data: { user: null },
      error: { message: "Password is too weak." },
    });
    const client = clientWith({ updateUser });

    expect(await changePassword(client, "long-enough-pass", "long-enough-pass")).toBe(
      "Password is too weak.",
    );
  });
});

describe("global sign out", () => {
  it("asks Supabase to sign out every session", async () => {
    const signOut = vi.fn().mockResolvedValue({ error: null });
    const client = clientWith({ signOut });

    expect(await signOutEverywhere(client)).toBe(SIGNED_OUT_EVERYWHERE);
    expect(signOut).toHaveBeenCalledWith({ scope: "global" });
  });

  it("returns the server error message", async () => {
    const signOut = vi.fn().mockResolvedValue({ error: { message: "Network error." } });
    const client = clientWith({ signOut });

    expect(await signOutEverywhere(client)).toBe("Network error.");
  });
});
