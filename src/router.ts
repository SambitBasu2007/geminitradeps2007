import { DEFAULT_UNIVERSE, isUniverse } from "../lib/config.js";
import type { Universe } from "../shared/types.js";

export type Route = {
  page: "today" | "watchlist" | "check" | "journal" | "history" | "settings";
  universe: Universe;
  reportId?: string;
  checkId?: string;
  /** Symbol to put in the Check form. */
  symbol?: string;
};

/** The Check page with a symbol already filled in. */
export function checkHash(symbol: string): string {
  return `#/check?s=${encodeURIComponent(symbol)}`;
}

export function scopedHash(page: "today" | "watchlist" | "history", universe: Universe): string {
  return `#/${page}?u=${universe}`;
}

/** Turn a location hash into a route; unknown hashes fall back to Today. */
export function parseRoute(hash: string): Route {
  const raw = hash.replace(/^#/, "");
  const [pathPart = "", queryPart = ""] = raw.split("?");
  const parts = pathPart.split("/").filter(Boolean);
  const params = new URLSearchParams(queryPart);
  const requested = params.get("u");
  const universe: Universe = isUniverse(requested) ? requested : DEFAULT_UNIVERSE;

  const page = parts[0];
  if (page === "watchlist") return { page: "watchlist", universe };
  if (page === "check") {
    const symbol = params.get("s");
    return { page: "check", universe: DEFAULT_UNIVERSE, ...(symbol ? { symbol } : {}) };
  }
  if (page === "journal") return { page: "journal", universe: DEFAULT_UNIVERSE };
  if (page === "settings") return { page: "settings", universe: DEFAULT_UNIVERSE };

  if (page === "history") {
    if (parts[1] === "check" && parts[2]) return { page: "history", universe, checkId: parts[2] };
    if (parts[1]) return { page: "history", universe, reportId: parts[1] };
    return { page: "history", universe };
  }

  return { page: "today", universe };
}

/** Short page name used for document.title and the navigation link. */
export function routeTitle(route: Route): string {
  switch (route.page) {
    case "watchlist":
      return "Watchlist";
    case "check":
      return "Check";
    case "journal":
      return "Journal";
    case "history":
      return "History";
    case "settings":
      return "Settings";
    default:
      return "Today";
  }
}

/** Listen for hash changes; calls the handler once straight away. */
export function startRouter(onRoute: (route: Route) => void): () => void {
  const handle = (): void => onRoute(parseRoute(window.location.hash));
  window.addEventListener("hashchange", handle);
  handle();
  return () => window.removeEventListener("hashchange", handle);
}
