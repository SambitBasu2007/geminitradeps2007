import type { SupabaseClient } from "@supabase/supabase-js";
import type { IndexQuote, Ranking, Review, Universe } from "../../shared/types.js";
import { reportToText } from "../../lib/reportText.js";
import { SCAN_TIMES, TOP_N, UNIVERSES } from "../../lib/config.js";
import { apiFetch, type AppSettings, type StatusResponse } from "../api.js";
import { h, on, clear } from "../dom.js";
import { dateLabel, level, pct, price, shortDate, shortSymbol, signClass, timeIst } from "../fmt.js";
import { marketPhase, reportOverdue } from "../phase.js";
import { pinControl, type PinControl } from "../pinControl.js";
import { scopedHash } from "../router.js";
import { illiquidLine, scanLine } from "../scanLine.js";
import { scoreKey, stockTable } from "../stockTable.js";
import { outlookSections } from "./outlook.js";
import {
  disclosure,
  errorBox,
  loading,
  notice,
  pageHeadingWithScope,
  scopeTabs,
  statusLabel,
  tabs,
} from "../ui.js";
import {
  errorMessage,
  getRecentReports,
  getReport,
  getSettings,
  getEveningRecords,
  LATEST_REPORTS,
  latestByKind,
  type EveningRecord,
  type ReportRow,
  type SettingsRow,
} from "../data.js";

interface TodayOptions {
  reportId?: string;
  backToHistory?: boolean;
  userId: string;
  universe?: Universe;
}

interface ReportContext {
  /** Past evenings for the track record; empty when they could not be read. */
  evenings: EveningRecord[];
  view: AppSettings;
  /** Pin buttons for one drawing of the report. */
  pins: (onChange: () => void) => PinControl;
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

function noReport(universe: Universe): string {
  const [morning, evening, name] =
    universe === "nifty500"
      ? [SCAN_TIMES.morning500, SCAN_TIMES.evening500, "Nifty 500 "]
      : [SCAN_TIMES.morning, SCAN_TIMES.evening, ""];
  return (
    `No ${name}report yet. The first one appears after the next scheduled run ` +
    `(about ${morning} IST for morning, about ${evening} IST for evening).`
  );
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

/** All five indices in one compact strip. */
function marketStrip(market: IndexQuote[] | null): HTMLElement {
  const strip = h("dl", { class: "strip" });
  for (const { name, symbol } of MARKET_ROWS) {
    const quote = market?.find((row) => row.symbol === symbol);
    strip.append(
      h(
        "div",
        quote ? { title: `As of ${dateLabel(quote.asOf)}` } : null,
        h("dt", null, name),
        h("dd", { class: "num" }, quote ? level(quote.close) : "n/a"),
        quote ? h("dd", { class: `num small ${signClass(quote.chgPct)}` }, pct(quote.chgPct)) : null,
      ),
    );
  }
  return strip;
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

function paintPins(
  section: HTMLElement,
  ranking: Ranking,
  pins: PinControl,
): void {
  clear(section);
  section.append(h("h2", null, "My pins"));
  const pinned = pins.list();
  if (pinned.length === 0) {
    section.append(h("p", { class: "muted" }, "Nothing pinned. Use Pin on any stock to keep it here."));
    return;
  }
  const rows = pinned.flatMap((symbol) => ranking.all.find((item) => item.symbol === symbol) ?? []);
  if (rows.length > 0) {
    section.append(stockTable(rows, { label: "My pins", pins }));
  }
  const missing = pinned.filter((symbol) => !rows.some((row) => row.symbol === symbol));
  if (missing.length > 0) {
    section.append(
      h("p", { class: "small muted" }, `Not in this report: ${missing.map(shortSymbol).join(", ")}`),
    );
  }
}

/** How the morning's five picks closed. */
function reviewSection(review: Review): HTMLElement {
  const average = review.topAvgChangePct === null ? "n/a" : pct(review.topAvgChangePct);
  const nifty = review.niftyChangePct === null ? "n/a" : pct(review.niftyChangePct);
  const list = h("dl", { class: "strip" });
  for (const row of review.rows.filter((item) => item.morningRank <= TOP_N)) {
    list.append(
      h(
        "div",
        null,
        h("dt", null, shortSymbol(row.symbol)),
        h("dd", { class: `num ${signClass(row.changePct)}` }, pct(row.changePct)),
        h(
          "dd",
          { class: "num small muted" },
          `${price(row.symbol, row.closeThen)} to ${price(row.symbol, row.closeNow)}`,
        ),
      ),
    );
  }
  return h(
    "section",
    null,
    h("h2", null, "How this morning's top 5 did"),
    h(
      "p",
      null,
      `${review.topUp} of ${review.topCount} rose. Average ${average}, NIFTY ${nifty}.`,
    ),
    list,
    h("p", { class: "small muted" }, "One day of results proves nothing."),
  );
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

/** How the scan was made, and what it left out. */
function scanDetails(report: ReportRow, ranking: Ranking): HTMLElement | null {
  const lines: string[] = [];
  if (report.note) lines.push(report.note);
  const scan = scanLine(ranking, ranking.universe ?? "nifty50");
  if (scan) lines.push(scan.main, scan.note);
  const illiquid = illiquidLine(ranking);
  if (illiquid) lines.push(illiquid);
  const missing = ranking.unavailable;
  if (missing.length > 0) {
    const more = missing.length - 20;
    lines.push(
      `Not scanned (${missing.length}): ${missing.slice(0, 20).join(", ")}${more > 0 ? ` and ${more} more` : ""}`,
    );
  }
  if (lines.length === 0) return null;
  return disclosure("About this scan", ...lines.map((line) => h("p", { class: "small" }, line)));
}

/** One report, most useful first: market, top picks, pins, outlook, then detail. */
function drawReport(
  panel: HTMLElement,
  report: ReportRow,
  context: ReportContext,
  universe: Universe,
): void {
  const { view } = context;
  clear(panel);
  panel.append(
    h(
      "p",
      { class: "small run-line" },
      h("span", { class: "muted" }, `${dateLabel(report.run_date)}, ${timeIst(report.created_at)}`),
      statusLabel(report),
    ),
  );

  if (report.status === "skipped") {
    panel.append(h("p", null, `No scan on this day: ${report.note ?? "reason not recorded"}.`));
    return;
  }

  const ranking = report.ranking ?? EMPTY_RANKING;
  const pinsBox = h("section");
  const pins = context.pins(() => paintPins(pinsBox, ranking, pins));

  const top = h(
    "section",
    null,
    h("h2", null, report.kind === "evening" ? `Top ${view.topN} for the next session` : `Top ${view.topN}`),
  );
  if (ranking.weakDay) {
    top.append(
      notice(
        "warn",
        `Weak day: the best score is only ${ranking.bestScore ?? 0}/100. Treat the list with extra caution.`,
      ),
    );
  } else if (ranking.bestScore !== null && ranking.bestScore < view.minScoreHighlight) {
    top.append(
      notice("warn", `No stock reached the highlight score of ${view.minScoreHighlight}.`),
    );
  }
  const best = ranking.all.slice(0, view.topN);
  top.append(
    best.length === 0
      ? h("p", { class: "muted" }, "No stocks were ranked.")
      : stockTable(best, { label: `Top ${view.topN}`, pins }),
    scoreKey(),
    pins.message,
  );

  panel.append(marketStrip(report.market), top);
  if (report.kind === "evening" && report.review) panel.append(reviewSection(report.review));
  paintPins(pinsBox, ranking, pins);
  panel.append(pinsBox, aiSection(report));

  const next = ranking.all.slice(view.topN, view.topN + view.nextN);
  if (next.length > 0) {
    panel.append(
      h(
        "section",
        null,
        h("h2", null, `Next ${next.length} contenders`),
        stockTable(next, { label: "Next contenders", pins }),
      ),
    );
  }
  panel.append(...outlookSections(report, ranking, view.topN, context.evenings));
  const details = scanDetails(report, ranking);
  if (details) panel.append(details);
  panel.append(
    h(
      "p",
      { class: "small muted" },
      "US index figures are the previous US close.",
    ),
    copyAction(report, universe),
  );
}

function drawPair(
  body: HTMLElement,
  reports: ReportRow[],
  context: ReportContext,
  universe: Universe,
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
    if (report) drawReport(panel, report, context, universe);
    else panel.append(h("p", { class: "muted" }, noReport(universe)));
  };

  clear(body);
  const phase = marketPhase(Date.now());
  body.append(
    h(
      "p",
      { class: "phase" },
      h("strong", null, phase.title),
      ` ${phase.text} `,
      phase.canCheck ? h("a", { href: "#/check" }, "Check a stock") : null,
    ),
  );
  if (reportOverdue(newest.run_date, Date.now())) {
    body.append(
      notice("warn", `There is no usable report for today yet. The latest one is from ${dateLabel(newest.run_date)}.`),
    );
  }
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
export function renderToday(main: HTMLElement, client: SupabaseClient, options: TodayOptions): void {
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
  const heading = pageHeadingWithScope(
    options.reportId ? "Report" : "Today",
    options.reportId
      ? "A saved report from your history."
      : "The strongest daily charts in your list. Scores are not predictions.",
    scopeLabel,
  );
  main.append(heading);

  const body = h("div");
  main.append(body);
  body.append(loading());

  // Kept here so pins changed on one tab are still right on the other.
  let pinned: string[] = [];
  const contextFor = (
    saved: SettingsRow | null,
    view: AppSettings,
    evenings: EveningRecord[] = [],
  ): ReportContext => {
    pinned = saved?.pinned ?? [];
    return {
      view,
      evenings,
      pins: (onChange) => {
        const control = pinControl(client, options.userId, pinned, () => {
          pinned = control.list();
          onChange();
        });
        return control;
      },
    };
  };

  const load = (): void => {
    clear(body);
    body.append(loading());

    const settings = getSettings(client, options.userId);
    const statusView = apiFetch<StatusResponse>("/api/status")
      .then((status) => status.appSettings)
      .catch(() => FALLBACK_VIEW);

    const request = options.reportId
      ? Promise.all([getReport(client, options.reportId), settings, statusView]).then(
          ([report, saved, view]) => {
            if (!report) throw new Error("That report was not found.");
            const reportUniverse = report.universe ?? universe;
            const title = `${report.kind === "morning" ? "Morning" : "Evening"} report`;
            const title1 = heading.querySelector("h1");
            const lede = heading.querySelector(".lede");
            if (title1) title1.textContent = title;
            if (lede) lede.textContent = `Saved scan from ${dateLabel(report.run_date)}.`;
            scopeLabel.textContent = UNIVERSES[reportUniverse].label;
            if (backLink) {
              backLink.href = `#/history${reportUniverse === "nifty500" ? "?u=nifty500" : ""}`;
            }
            drawReport(body, report, contextFor(saved, view), reportUniverse);
          },
        )
      : Promise.all([
          getRecentReports(client, LATEST_REPORTS, universe),
          settings,
          statusView,
          getEveningRecords(client, universe).catch(() => []),
        ]).then(
          ([reports, saved, view, evenings]) =>
            drawPair(body, reports, contextFor(saved, view, evenings), universe),
        );

    request.catch((error: unknown) => {
      clear(body);
      body.append(errorBox(errorMessage(error), load));
    });
  };

  load();
}
