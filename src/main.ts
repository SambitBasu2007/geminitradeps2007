import "./style.css";
import type { Session, SupabaseClient } from "@supabase/supabase-js";
import { applyDisplay, loadDisplay } from "./display.js";
import { invalidateCache } from "./cache.js";
import { h } from "./dom.js";
import { loading } from "./ui.js";
import { startRouter, routeTitle, type Route } from "./router.js";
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
  nav.hidden = true;
  const main = h("main", null, loading());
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
      if (signedIn && user && page === route.page) {
        link.setAttribute("aria-current", "page");
      } else link.removeAttribute("aria-current");
      if (SCOPED.has(page)) {
        link.setAttribute(
          "href",
          `#/${page}${route.universe === "nifty500" ? "?u=nifty500" : ""}`,
        );
      }
    }
    const scope = usesUniverse(route) && route.universe === "nifty500" ? " · Nifty 500" : "";
    document.title = `${routeTitle(route)}${scope} · NSE Day-Trader Desk`;

    nav.hidden = !signedIn || !user;
    if (!signedIn || !user) {
      document.title = "Sign in · NSE Day-Trader Desk";
      renderLogin(main, client);
    } else {
      renderRoute(main, client, route, user);
    }

    // Keep the current page's link in view when the nav scrolls on a phone.
    const current = links[route.page];
    if (current && nav.scrollWidth > nav.clientWidth) {
      nav.scrollLeft = current.offsetLeft - nav.offsetLeft - (nav.clientWidth - current.offsetWidth) / 2;
    }

    window.scrollTo(0, 0);
    const heading = main.querySelector("h1");
    if (heading instanceof HTMLElement) heading.focus({ preventScroll: true });
  };

  startRouter((next) => {
    if (usesUniverse(next) && !window.location.hash.includes("u=") && remembered === "nifty500") {
      // Replace the entry: pushing a new one would trap the Back button here.
      next = { ...next, universe: "nifty500" };
      const path = window.location.hash.replace(/^#/, "").split("?")[0] || "/today";
      window.history.replaceState(window.history.state, "", `#${path}?u=nifty500`);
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

  const applySession = (session: Session | null): void => {
    const nextId = session?.user.id ?? null;
    // Supabase repeats auth events on token refresh and tab focus. Redrawing
    // then would discard check results and half-filled forms.
    const changed = !ready || nextId !== (user?.id ?? null);
    if (user && nextId !== user.id) invalidateCache("");
    signedIn = Boolean(session);
    user = session ? { id: session.user.id, email: session.user.email ?? null } : null;
    ready = true;
    if (changed) draw();
  };

  client.auth.onAuthStateChange((_event, session) => applySession(session));

  void client.auth
    .getSession()
    .then(({ data }) => applySession(data.session))
    .catch(() => applySession(null));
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
      renderCheck(main, client, user.id, route.symbol);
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
