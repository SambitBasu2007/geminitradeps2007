export const MAX_PINS = 10;

interface PinChange {
  pinned: string[];
  error: string | null;
}

/** Add or remove one symbol, enforcing the ten-pin limit. */
export function togglePin(pinned: string[], symbol: string): PinChange {
  if (pinned.includes(symbol)) {
    return { pinned: pinned.filter((item) => item !== symbol), error: null };
  }
  if (pinned.length >= MAX_PINS) {
    return { pinned, error: `You can pin at most ${MAX_PINS} stocks.` };
  }
  return { pinned: [...pinned, symbol], error: null };
}
