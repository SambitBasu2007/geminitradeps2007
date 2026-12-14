import "./style.css";
import type { SupabaseClient } from "@supabase/supabase-js";
import { applyDisplay, loadDisplay } from "./display.js";
import { h } from "./dom.js";
import { startRouter, routeTitle, type Route } from "./router.js";
import { UNIVERSES } from "../lib/config.js";
import type { Universe } from "../shared/types.js";
import { supabase } from "./supabase.js";
import { renderCheck } from "./views/check.js";
import { renderHistory, renderCheckDetail } from "./views/history.js";
import { renderJournal } from "./views/journal.js";
import { renderLogin } from "./views/login.js";
import { renderSettings } from "./views/settings.js";
import { renderToday } from "./views/today.js";
import { renderWatchlist } from "./views/watchlist.js";

const FOOTER_TEXT =
  "Educational use only, not financial advice. Scores rank daily-chart strength with a fixed rule " +
  "set and are not predictions. Market data comes from Yahoo Finance and may be delayed or wrong. " +
  "Check prices in your broker app before acting.";

applyDisplay(document.documentElement, loadDisplay());

const app = document.querySelector<HTMLDivElement>("#app");

if (!app) {
  throw new Error("Missing #app element");
}

if (!supabase) {
  app.append(
    h(
      "main",
      null,
      h(
        "header",
        null,
        h("h1", { tabindex: "-1" }, "Not configured"),
        h(
          "p",
          { class: "lede" },
          "This app needs VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY. Add them to .env and reload.",
        ),
      ),
    ),
  );
} else {
  mount(supabase);
}

function mount(client: SupabaseClient): void {
  if (!app) return;

  const nav = h("nav", { "aria-label": "Main" });
  const links: Record<string, HTMLAnchorElement> = {};
  for (const [page, text] of [
    ["today", "Today"],
    ["watchlist", "Watchlist"],
    ["check", "Check"],
    ["journal", "Journal"],
    ["history", "History"],
    ["settings", "Settings"],
  ] as const) {
    const link = h("a", { href: `#/${page}` }, text);
    links[page] = link;
    nav.append(link);
  }

  const bar = h(
    "div",
    { class: "bar" },
    h(
      "div",
      { class: "bar-inner" },
      h("span", { class: "brand" }, "NSE Day-Trader Desk"),
      nav,
    ),
  );
  const main = h("main", null);
  const footer = h("footer", null, h("p", null, FOOTER_TEXT));

  app.replaceChildren(bar, main, footer);

  let route: Route = { page: "today", universe: "nifty50" };
  const SCOPED = new Set(["today", "watchlist", "history"]);
  let remembered: Universe = "nifty50";
  const usesUniverse = (value: Route): boolean =>
    SCOPED.has(value.page) && !(value.page === "history" && value.checkId);
  try {
    const stored = window.sessionStorage.getItem("ndd-universe");
    if (stored === "nifty500") remembered = "nifty500";
  } catch {
    // Session storage is optional.
  }
  let user: { id: string; email: string | null } | null = null;
  let signedIn = false;
  let ready = false;

  const draw = (): void => {
    if (!ready) return;
    for (const [page, link] of Object.entries(links)) {
      if (signedIn && user && page === route.page) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
      if (SCOPED.has(page)) {
        link.setAttribute(
          "href",
          `#/${page}${route.universe === "nifty500" ? "?u=nifty500" : ""}`,
        );
      }
    }
    const scope = usesUniverse(route) && route.universe === "nifty500" ? " · Nifty 500" : "";
    document.title = `${routeTitle(route)}${scope} · NSE Day-Trader Desk`;

    if (!signedIn || !user) {
      renderLogin(main, client);
    } else {
      renderRoute(main, client, route, user);
    }

    const heading = main.querySelector("h1");
    if (heading instanceof HTMLElement) heading.focus();
  };

  startRouter((next) => {
    if (usesUniverse(next) && !window.location.hash.includes("u=") && remembered === "nifty500") {
      window.location.hash = `#/${next.page}?u=nifty500`;
      return;
    }
    route = next;
    if (usesUniverse(next)) {
      remembered = next.universe;
      try {
        window.sessionStorage.setItem("ndd-universe", next.universe);
      } catch {
        // Session storage is optional.
      }
    }
    draw();
  });

  client.auth.onAuthStateChange((event, session) => {
    // Token refresh and the first session must not re-render the page, and a
    // repeated sign-in event for the same user changes nothing.
    if (event === "TOKEN_REFRESHED" || event === "INITIAL_SESSION") return;

    const next = session ? { id: session.user.id, email: session.user.email ?? null } : null;
    if (next && user?.id === next.id) return;

    signedIn = Boolean(session);
    user = next;
    draw();
  });

  void client.auth.getSession().then(({ data }) => {
    signedIn = Boolean(data.session);
    user = data.session
      ? { id: data.session.user.id, email: data.session.user.email ?? null }
      : null;
    ready = true;
    draw();
  });
}

function renderRoute(
  main: HTMLElement,
  client: SupabaseClient,
  route: Route,
  user: { id: string; email: string | null },
): void {
  switch (route.page) {
    case "watchlist":
      renderWatchlist(main, client, user.id, route.universe);
      return;
    case "check":
      renderCheck(main, client, user.id);
      return;
    case "journal":
      renderJournal(main, client, user.id);
      return;
    case "settings":
      renderSettings(main, client, user);
      return;
    case "history":
      if (route.checkId) {
        renderCheckDetail(main, client, route.checkId, route.universe);
      } else if (route.reportId) {
        renderToday(main, client, {
          reportId: route.reportId,
          backToHistory: true,
          userId: user.id,
          universe: route.universe,
        });
      } else {
        renderHistory(main, client, user.id, route.universe);
      }
      return;
    default:
      renderToday(main, client, { userId: user.id, universe: route.universe });
  }
}
