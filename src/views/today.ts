import type { SupabaseClient } from "@supabase/supabase-js";
import type { IndexQuote, Ranking, Universe } from "../../shared/types.js";
import { reportToText } from "../../lib/reportText.js";
import { UNIVERSES } from "../../lib/config.js";
import { apiFetch, type AppSettings, type StatusResponse } from "../api.js";
import { h, on, clear } from "../dom.js";
import { dateLabel, level, pct, price, shortDate, shortSymbol, signClass, timeIst } from "../fmt.js";
import { scopedHash } from "../router.js";
import {
  errorBox,
  loading,
  notice,
  pageHeadingWithScope,
  scopeTabs,
  stockCard,
  stockRow,
  statusLabel,
  tabs,
} from "../ui.js";
import {
  errorMessage,
  getRecentReports,
  getReport,
  getSettings,
  latestByKind,
  type ReportRow,
} from "../data.js";

interface TodayOptions {
  reportId?: string;
  backToHistory?: boolean;
  userId?: string;
  universe?: Universe;
}

/** Used when /api/status cannot be read. */
const FALLBACK_VIEW: AppSettings = {
  aiEnabled: true,
  retentionDays: 14,
  topN: 5,
  nextN: 15,
  minScoreHighlight: 60,
  explainLimitPerDay: 5,
};

const NO_REPORT =
  "No report yet. The first one appears after the next scheduled run (about 08:00 IST for " +
  "morning, about 17:00 IST for evening).";

function noReport(universe: Universe): string {
  if (universe === "nifty500") {
    return (
      "No Nifty 500 report yet. The first one appears after the next scheduled run " +
      "(about 08:00 IST for morning, about 17:00 IST for evening)."
    );
  }
  return NO_REPORT;
}

const EMPTY_RANKING: Ranking = {
  all: [],
  unavailable: [],
  scanned: 0,
  weakDay: false,
  bestScore: null,
};

const MARKET_ROWS: ReadonlyArray<{ name: string; symbol: string }> = [
  { name: "NIFTY 50", symbol: "^NSEI" },
  { name: "BANK NIFTY", symbol: "^NSEBANK" },
  { name: "INDIA VIX", symbol: "^INDIAVIX" },
  { name: "S&P 500", symbol: "^GSPC" },
  { name: "NASDAQ", symbol: "^IXIC" },
];

function marketRow(name: string, symbol: string, market: IndexQuote[] | null): HTMLElement {
  const quote = market?.find((row) => row.symbol === symbol);
  if (!quote) {
    return h(
      "div",
      { class: "row" },
      h("div", { class: "row-main" }, h("strong", null, name), h("span", { class: "muted" }, "data unavailable")),
    );
  }

  return h(
    "div",
    { class: "row" },
    h(
      "div",
      { class: "row-main" },
      h("strong", null, name),
      h("span", { class: "num" }, level(quote.close)),
      h("span", { class: `num ${signClass(quote.chgPct)}`.trim() }, pct(quote.chgPct)),
      h("span", { class: "small muted" }, `as of ${dateLabel(quote.asOf)}`),
    ),
  );
}

function marketSection(market: IndexQuote[] | null): HTMLElement {
  const section = h("section", { class: "tile parchment" }, h("h2", null, "Market"));
  for (const row of MARKET_ROWS) section.append(marketRow(row.name, row.symbol, market));
  section.append(h("p", { class: "small muted" }, "US figures are the previous US close."));
  return section;
}

function aiSection(report: ReportRow): HTMLElement {
  const section = h("section", { class: "tile dark" }, h("h2", null, "AI outlook"));
  if (report.ai_text) {
    section.append(
      h("div", { class: "prewrap" }, report.ai_text),
      h("p", { class: "small muted" }, "Written by Gemini from the numbers on this page. Not advice."),
    );
  } else {
    section.append(
      h("p", null, "AI outlook unavailable"),
      h("p", { class: "small muted" }, report.ai_error ?? "No reason was stored."),
    );
  }
  return section;
}

function pinsSection(ranking: Ranking, pinned: string[], view: AppSettings): HTMLElement {
  const section = h("section", { class: "tile light" }, h("h2", null, "My pins"));
  const rows = pinned.flatMap((symbol) => {
    const row = ranking.all.find((item) => item.symbol === symbol);
    return row ? [row] : [];
  });

  if (pinned.length === 0) {
    section.append(h("p", { class: "muted" }, "No pinned stocks. Pin stocks on the Watchlist page."));
    return section;
  }

  for (const row of rows) {
    section.append(stockRow(row, row.rank, { minScore: view.minScoreHighlight }));
  }
  const missing = pinned.filter((symbol) => !rows.some((row) => row.symbol === symbol));
  if (missing.length > 0) {
    section.append(
      h("p", { class: "small muted" }, `Not in this report: ${missing.map(shortSymbol).join(", ")}`),
    );
  }
  return section;
}

function reviewSection(report: ReportRow): HTMLElement | null {
  if (report.kind !== "evening" || !report.review) return null;
  const review = report.review;
  const section = h("section", { class: "tile light" }, h("h2", null, "Review of this morning's top 5"));

  for (const row of review.rows) {
    section.append(
      h(
        "div",
        { class: "row" },
        h(
          "div",
          { class: "row-main" },
          h("strong", null, shortSymbol(row.symbol)),
          h("span", { class: "small muted" }, "morning close"),
          h("span", { class: "num" }, price(row.symbol, row.closeThen)),
          h("span", { class: "small muted" }, "close now"),
          h("span", { class: "num" }, price(row.symbol, row.closeNow)),
          h("span", { class: `num ${signClass(row.changePct)}`.trim() }, pct(row.changePct)),
        ),
      ),
    );
  }

  const average =
    review.topAvgChangePct === null ? "n/a" : pct(review.topAvgChangePct);
  const nifty = review.niftyChangePct === null ? "n/a" : pct(review.niftyChangePct);
  section.append(
    h(
      "p",
      null,
      `${review.topUp} of ${review.topCount} rose; average ${average} against NIFTY ${nifty}.`,
    ),
    h(
      "p",
      { class: "small muted" },
      review.note || "One day of results proves nothing; this only tracks what happened.",
    ),
  );
  return section;
}

function copyAction(report: ReportRow, universe: Universe): HTMLElement {
  const button = h("button", { class: "btn secondary", type: "button" }, "Copy as text");
  const live = h("p", { class: "small muted", "aria-live": "polite" });

  on(button, "click", () => {
    const text = reportToText(
      report.kind,
      report.run_date,
      {
        market: report.market,
        ranking: report.ranking ?? EMPTY_RANKING,
        review: report.review,
        aiText: report.ai_text,
      },
      report.universe ?? universe,
    );

    if (!navigator.clipboard) {
      live.textContent = "Copy failed.";
      return;
    }

    navigator.clipboard
      .writeText(text)
      .then(() => {
        live.textContent = "Copied";
        setTimeout(() => {
          live.textContent = "";
        }, 2000);
      })
      .catch(() => {
        live.textContent = "Copy failed.";
      });
  });

  return h("div", { class: "actions" }, button, live);
}

/** One report, with every section in the fixed order. */
function drawReport(
  panel: HTMLElement,
  report: ReportRow,
  pinned: string[] = [],
  view: AppSettings = FALLBACK_VIEW,
  universe: Universe = "nifty50",
): void {
  clear(panel);
  panel.append(
    h(
      "p",
      { class: "small" },
      h("span", { class: "muted" }, "Run at "),
      timeIst(report.created_at),
      " ",
      statusLabel(report),
    ),
  );

  if (report.status === "skipped") {
    panel.append(h("p", null, `Reason: ${report.note ?? "not recorded"}.`));
    return;
  }

  if (report.note) panel.append(h("p", { class: "small muted" }, report.note));

  const ranking = report.ranking ?? EMPTY_RANKING;

  if (ranking.universe === "nifty500") {
    const total = ranking.universeSize ?? ranking.scanned;
    const candidates = ranking.candidates ?? ranking.all.length;
    panel.append(
      h(
        "p",
        { class: "small" },
        ranking.fallbackUsed
          ? `Batch scan unavailable. Full daily charts were used for the available symbols (${ranking.scanned} of ${total}).`
          : `Scanned ${ranking.scanned} of ${total} stocks. The strongest ${candidates} were checked in full.`,
      ),
      h(
        "p",
        { class: "small muted" },
        ranking.fallbackUsed
          ? "This report used the full-chart fallback and is marked partial."
          : `The first pass uses closing prices only; volume is checked for the strongest ${candidates}.`,
      ),
    );
    if ((ranking.illiquid ?? 0) > 0) {
      panel.append(
        h(
          "p",
          { class: "small muted" },
          `${ranking.illiquid} stocks below the liquidity filter were not ranked.`,
        ),
      );
    }
  }

  panel.append(
    marketSection(report.market),
    pinsSection(ranking, pinned, view),
    aiSection(report),
  );

  const top = h("section", null, h("h2", null, `Top ${view.topN}`));
  if (ranking.weakDay) {
    top.append(
      notice(
        "warn",
        `Weak day: the best score is only ${ranking.bestScore ?? 0}/100. Treat the list with extra caution.`,
      ),
    );
  }
  const cards = ranking.all.slice(0, view.topN);
  if (cards.length === 0) top.append(h("p", { class: "muted" }, "No stocks were ranked."));
  if (
    ranking.bestScore !== null &&
    ranking.bestScore < view.minScoreHighlight
  ) {
    top.append(
      notice(
        "warn",
        `No setup reached the highlight score of ${view.minScoreHighlight} today.`,
      ),
    );
  }
  for (const row of cards) top.append(stockCard(row, { minScore: view.minScoreHighlight }));
  panel.append(top);

  const next = h(
    "section",
    { class: "tile light" },
    h("h2", null, `Next ${view.nextN} contenders`),
  );
  const rows = ranking.all.slice(view.topN, view.topN + view.nextN);
  if (rows.length === 0) next.append(h("p", { class: "muted" }, "No further contenders."));
  rows.forEach((row) =>
    next.append(stockRow(row, row.rank, { minScore: view.minScoreHighlight })),
  );
  panel.append(next);

  const review = reviewSection(report);
  if (review) panel.append(review);

  if (ranking.unavailable.length > 0) {
    const shown = ranking.unavailable.slice(0, 20);
    const more = ranking.unavailable.length - shown.length;
    panel.append(
      h(
        "section",
        null,
        h("h2", null, `Not scanned (${ranking.unavailable.length})`),
        h("p", null, shown.join(", ") + (more > 0 ? ` and ${more} more` : "")),
      ),
    );
  }

  panel.append(copyAction(report, universe));
}

function drawPair(
  body: HTMLElement,
  reports: ReportRow[],
  pinned: string[] = [],
  view: AppSettings = FALLBACK_VIEW,
  universe: Universe = "nifty50",
): void {
  const { morning, evening } = latestByKind(reports);

  if (!morning && !evening) {
    clear(body);
    body.append(h("p", { class: "muted" }, noReport(universe)));
    return;
  }

  const byKind = { morning, evening };
  const available = [morning, evening].filter((row): row is ReportRow => row !== null);
  const newest = available.slice().sort((a, b) => {
    const aKey = String(a.created_at ?? a.run_date);
    const bKey = String(b.created_at ?? b.run_date);
    return aKey < bKey ? 1 : aKey > bKey ? -1 : 0;
  })[0]!;
  let active: "morning" | "evening" = newest.kind;

  const items = (["morning", "evening"] as const).map((kind) => {
    const report = byKind[kind];
    return {
      id: kind,
      label: report
        ? `${kind === "morning" ? "Morning" : "Evening"}, ${shortDate(report.run_date)}`
        : kind === "morning"
          ? "Morning"
          : "Evening",
    };
  });

  const panel = h("div");
  const paint = (): void => {
    clear(panel);
    const report = byKind[active];
    if (report) drawReport(panel, report, pinned, view, universe);
    else panel.append(h("p", { class: "muted" }, noReport(universe)));
  };

  clear(body);
  body.append(
    tabs(items, active, (id) => {
      active = id === "evening" ? "evening" : "morning";
      paint();
    }),
    panel,
  );
  paint();
}

/** Today screen, also used for the history report detail. */
export function renderToday(main: HTMLElement, client: SupabaseClient, options: TodayOptions = {}): void {
  const universe = options.universe ?? "nifty50";
  clear(main);
  const backLink = options.backToHistory
    ? h("a", { href: `#/history${universe === "nifty500" ? "?u=nifty500" : ""}` }, "Back to history")
    : null;
  if (options.backToHistory) {
    main.append(h("p", { class: "small back" }, backLink));
  }
  const scopeLabel = options.reportId
    ? h("span", { class: "small muted" }, UNIVERSES[universe].label)
    : scopeTabs(universe, (next) => {
        window.location.hash = scopedHash("today", next);
      });
  main.append(
    pageHeadingWithScope(
      options.reportId ? "Report" : "Today",
      options.reportId
        ? "A saved report from your history."
        : "Latest scan of your watchlist. Scores rank daily-chart strength; they are not predictions.",
      scopeLabel,
    ),
  );

  const body = h("div");
  main.append(body);
  body.append(loading());

  const load = (): void => {
    clear(body);
    body.append(loading());

    const settings = options.userId
      ? getSettings(client, options.userId)
      : Promise.resolve(null);
    const statusView = apiFetch<StatusResponse>("/api/status")
      .then((status) => status.appSettings)
      .catch(() => FALLBACK_VIEW);

    const request = options.reportId
      ? Promise.all([getReport(client, options.reportId), settings, statusView]).then(
          ([report, saved, view]) => {
            if (!report) throw new Error("That report was not found.");
            const reportUniverse = report.universe ?? universe;
            const title = `${report.kind === "morning" ? "Morning" : "Evening"} report`;
            const heading = main.querySelector("h1");
            const lede = main.querySelector(".lede");
            if (heading) heading.textContent = title;
            if (lede) lede.textContent = `Saved scan from ${dateLabel(report.run_date)}.`;
            scopeLabel.textContent = UNIVERSES[reportUniverse].label;
            if (backLink) {
              backLink.href = `#/history${reportUniverse === "nifty500" ? "?u=nifty500" : ""}`;
            }
            drawReport(body, report, saved?.pinned ?? [], view, reportUniverse);
          },
        )
      : Promise.all([getRecentReports(client, 40, universe), settings, statusView]).then(
          ([reports, saved, view]) => drawPair(body, reports, saved?.pinned ?? [], view, universe),
        );

    request.catch((error: unknown) => {
      clear(body);
      body.append(errorBox(errorMessage(error), load));
    });
  };

  load();
}
