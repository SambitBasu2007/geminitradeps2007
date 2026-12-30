import type { SupabaseClient } from "@supabase/supabase-js";
import { invalidateCache } from "./cache.js";
import { h, on } from "./dom.js";
import { shortSymbol } from "./fmt.js";
import { togglePin } from "./pins.js";

export interface PinControl {
  /** The current pins, in the order they were added. */
  list(): string[];
  /** A Pin button that stays in step with every other button for the symbol. */
  button(symbol: string): HTMLButtonElement;
  /** Where a failed save is reported. */
  message: HTMLElement;
}

/** Shared pin state for one page. */
export function pinControl(
  client: SupabaseClient,
  userId: string,
  initial: string[],
  onChange: () => void = () => undefined,
): PinControl {
  let pinned = initial.slice();
  let saving = false;
  const buttons = new Map<string, Set<HTMLButtonElement>>();
  const message = h("p", { class: "error", role: "alert" });

  const paint = (symbol: string): void => {
    const isPinned = pinned.includes(symbol);
    for (const button of buttons.get(symbol) ?? []) {
      button.textContent = isPinned ? "Pinned" : "Pin";
      button.setAttribute("aria-pressed", String(isPinned));
      button.setAttribute("aria-label", `Pin ${shortSymbol(symbol)}`);
    }
  };

  const change = async (symbol: string): Promise<void> => {
    // Pins are saved as one list, so overlapping saves would drop a change.
    if (saving) return;
    message.textContent = "";
    const next = togglePin(pinned, symbol);
    if (next.error) {
      message.textContent = next.error;
      return;
    }
    saving = true;
    for (const button of buttons.get(symbol) ?? []) button.textContent = "Saving…";
    try {
      const { error } = await client
        .from("settings")
        .upsert({ user_id: userId, pinned: next.pinned }, { onConflict: "user_id" });
      if (error) {
        message.textContent = error.message;
      } else {
        pinned = next.pinned;
        invalidateCache(`settings:${userId}`);
        onChange();
      }
    } catch {
      message.textContent = "Could not save the pins.";
    } finally {
      saving = false;
      paint(symbol);
    }
  };

  return {
    list: () => pinned.slice(),
    message,
    button: (symbol) => {
      const button = h("button", { class: "btn secondary compact", type: "button" });
      const group = buttons.get(symbol) ?? new Set<HTMLButtonElement>();
      group.add(button);
      buttons.set(symbol, group);
      on(button, "click", () => void change(symbol));
      paint(symbol);
      return button;
    },
  };
}
