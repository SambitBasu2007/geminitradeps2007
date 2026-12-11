export type Route =
  | { page: "today" }
  | { page: "watchlist" }
  | { page: "check" }
  | { page: "journal" }
  | { page: "history"; reportId?: string; checkId?: string }
  | { page: "settings" };

/** Turn a location hash into a route; unknown hashes fall back to Today. */
function parseRoute(hash: string): Route {
  const raw = hash.replace(/^#/, "");
  const path = raw.split("?")[0] ?? "";
  const parts = path.split("/").filter(Boolean);

  const page = parts[0];
  if (page === "watchlist") return { page: "watchlist" };
  if (page === "check") return { page: "check" };
  if (page === "journal") return { page: "journal" };
  if (page === "settings") return { page: "settings" };

  if (page === "history") {
    if (parts[1] === "check" && parts[2]) return { page: "history", checkId: parts[2] };
    if (parts[1]) return { page: "history", reportId: parts[1] };
    return { page: "history" };
  }

  return { page: "today" };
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
