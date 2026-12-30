import type { MarketInsights, Mover, Ranking, SectorMove } from "../../shared/types.js";
import { buildInsights } from "../../lib/insights.js";
import {
  marketMood,
  niftyRange,
  openingHint,
  pivotLevels,
  TESTED,
  trackRecord,
  type Levels,
} from "../../lib/outlook.js";
import type { EveningRecord, ReportRow } from "../data.js";
import { h, type Child } from "../dom.js";
import { level, pct, price, shortSymbol, signClass } from "../fmt.js";
import { checkHash } from "../router.js";

const LIST_SIZE = 5;
/** Under this many results, a track record says very little. */
const ENOUGH_RESULTS = 20;

function card(title: string, ...children: Child[]): HTMLElement {
  return h("div", { class: "card" }, h("h3", null, title), ...children);
}

function small(text: string): HTMLElement {
  return h("p", { class: "small muted" }, text);
}

/** Saved figures, or the Nifty 50's worked out from its own full ranking. */
function insightsOf(ranking: Ranking, isNifty500: boolean): MarketInsights | null {
  if (ranking.insights) return ranking.insights;
  if (isNifty500) return null;
  return buildInsights(Object.fromEntries(ranking.all.map((row) => [row.symbol, row.stats])));
}

function outlookCards(report: ReportRow, insights: MarketInsights | null): HTMLElement {
  const cards = h("div", { class: "cards" });
  const range = niftyRange(report.market);
  if (range) {
    cards.append(
      card(
        "Likely Nifty close",
        h("p", { class: "big num" }, `${level(range.low)} to ${level(range.high)}`),
        small(
          `About ${range.movePct}% either way, from India VIX. In a four-year test, ` +
            `${TESTED.rangeHeldPct}% of closes stayed inside a range like this.`,
        ),
      ),
    );
  }

  if (report.kind === "morning") {
    const hint = openingHint(report.market);
    const [hit, usual] =
      hint === "higher"
        ? [TESTED.openHigherPct, TESTED.openHigherAnyDayPct]
        : [TESTED.openLowerPct, TESTED.openLowerAnyDayPct];
    cards.append(
      card(
        "Opening hint",
        h(
          "p",
          { class: `big ${hint === "higher" ? "up" : hint === "lower" ? "down" : ""}` },
          hint ? `Likely to open ${hint}` : "No clear hint",
        ),
        small(
          hint
            ? `From the US close. Nifty opened ${hint} ${hit}% of the time after a move like this, ` +
                `against ${usual}% on any day. It says nothing about the rest of the day.`
            : "The US market barely moved.",
        ),
      ),
    );
  } else {
    cards.append(
      card(
        "Opening hint",
        h("p", { class: "big" }, "In the morning report"),
        small("The US market trades overnight. Its close is the best clue to how Nifty opens."),
      ),
    );
  }

  if (insights) {
    const mood = marketMood(insights);
    cards.append(
      card(
        "Market mood",
        h("p", { class: `big ${mood === "Strong" ? "up" : mood === "Weak" ? "down" : ""}` }, mood),
        h(
          "p",
          { class: "small" },
          `${insights.up} rose, ${insights.down} fell, average ${pct(insights.avgChgPct)}.`,
        ),
        insights.above20 === null
          ? null
          : h(
              "p",
              { class: "small" },
              `Stocks above their 20-day average: ${insights.above20}%` +
                (insights.above50 === null ? "" : `; 50-day: ${insights.above50}%`) +
                (insights.above200 === null ? "" : `; 200-day: ${insights.above200}%`) +
                ".",
            ),
        small("Describes the last session. In testing, mood alone did not predict the next day."),
      ),
    );
  }
  return cards;
}

function levelsTable(report: ReportRow, ranking: Ranking, topN: number): HTMLElement | null {
  interface Row {
    name: string;
    levels: Levels;
    show: (n: number) => string;
    move: string;
  }
  const rows: Row[] = [];
  for (const symbol of ["^NSEI", "^NSEBANK"]) {
    const quote = report.market?.find((item) => item.symbol === symbol);
    const levels = quote && pivotLevels(quote.high, quote.low, quote.close);
    if (quote && levels) rows.push({ name: quote.name, levels, show: level, move: "–" });
  }
  for (const { symbol, stats } of ranking.all.slice(0, topN)) {
    const levels = pivotLevels(stats.high, stats.low, stats.close);
    if (!levels) continue;
    rows.push({
      name: shortSymbol(symbol),
      levels,
      show: (n) => price(symbol, n),
      move:
        stats.atr14 === undefined
          ? "–"
          : `${price(symbol, stats.atr14)} (${((stats.atr14 / stats.close) * 100).toFixed(1)}%)`,
    });
  }
  if (rows.length === 0) return null;

  const body = h("tbody");
  for (const row of rows) {
    body.append(
      h(
        "tr",
        null,
        h("th", { scope: "row" }, row.name),
        h("td", { class: "num" }, row.show(row.levels.support)),
        h("td", { class: "num" }, row.show(row.levels.pivot)),
        h("td", { class: "num" }, row.show(row.levels.resistance)),
        h("td", { class: "num wide" }, row.move),
      ),
    );
  }
  const head = h("tr", null, h("th", { scope: "col" }, "Name"));
  for (const [text, wide] of [
    ["Support", false],
    ["Pivot", false],
    ["Resistance", false],
    ["Usual daily range", true],
  ] as const) {
    head.append(h("th", { scope: "col", class: wide ? "num wide" : "num" }, text));
  }
  return h(
    "section",
    null,
    h("h2", null, "Levels to watch"),
    h("table", { class: "stocks levels", "aria-label": "Levels to watch" }, h("thead", null, head), body),
    small(
      "Worked out from the last session's high, low and close. Many traders read a price above the pivot " +
        "as strength and below it as weakness. These levels were not tested here.",
    ),
  );
}

function sectorCard(title: string, sectors: SectorMove[]): HTMLElement {
  const list = h("ul", { class: "pairs small" });
  for (const sector of sectors) {
    list.append(
      h(
        "li",
        null,
        h("span", null, sector.name, h("span", { class: "muted" }, ` ${sector.up}/${sector.count} up`)),
        h("strong", { class: `num ${signClass(sector.avgChgPct)}` }, pct(sector.avgChgPct)),
      ),
    );
  }
  return card(title, list);
}

function sectorSection(insights: MarketInsights): HTMLElement | null {
  const { sectors } = insights;
  if (sectors.length < 2) return null;
  const half = Math.min(LIST_SIZE, Math.floor(sectors.length / 2));
  return h(
    "section",
    null,
    h("h2", null, "Sectors"),
    h(
      "div",
      { class: "cards" },
      sectorCard("Strongest", sectors.slice(0, half)),
      sectorCard("Weakest", sectors.slice(-half).reverse()),
    ),
  );
}

function moverCard(
  title: string,
  rows: Mover[],
  show: (n: number) => string,
  note: string,
  signed = false,
): HTMLElement {
  if (rows.length === 0) return card(title, small("None in this scan."));
  const list = h("ul", { class: "pairs small" });
  for (const row of rows) {
    list.append(
      h(
        "li",
        null,
        h("a", { href: checkHash(row.symbol) }, shortSymbol(row.symbol)),
        h("strong", { class: `num ${signed ? signClass(row.value) : ""}`.trim() }, show(row.value)),
      ),
    );
  }
  return card(title, list, small(note));
}

function moversSection(ranking: Ranking, insights: MarketInsights): HTMLElement {
  const volume = ranking.all
    .flatMap(({ symbol, stats }) =>
      stats.volX !== undefined && stats.volX >= 1.5 ? [{ symbol, value: stats.volX }] : [],
    )
    .sort((a, b) => b.value - a.value)
    .slice(0, LIST_SIZE);
  const breakouts = ranking.all
    .filter(({ stats }) => (stats.fromHigh20 ?? 100) <= 1 && (stats.volX ?? 0) >= 1.2)
    .slice(0, LIST_SIZE)
    .map(({ symbol, score }) => ({ symbol, value: score }));

  return h(
    "section",
    null,
    h("h2", null, "Stocks to look at"),
    h(
      "div",
      { class: "cards swipe" },
      moverCard("Near a breakout", breakouts, (n) => `score ${n}`, "Within 1% of the 20-day high, on above-average volume."),
      moverCard("Unusual volume", volume, (n) => `${n.toFixed(1)}x`, "Compared with the five sessions before."),
      moverCard("Biggest gainers", insights.gainers, pct, "Large jumps can cool off.", true),
      moverCard("Biggest losers", insights.losers, pct, "Check the news first. A split or bonus issue can also look like a big fall.", true),
      moverCard("Oversold", insights.oversoldList, (n) => `RSI ${n.toFixed(0)}`, "RSI under 30. May bounce, or keep falling."),
    ),
  );
}

function recordSection(evenings: EveningRecord[]): HTMLElement | null {
  const record = trackRecord(evenings);
  if (record.reviews === 0 && record.ranges === 0) return null;
  const cards = h("div", { class: "cards" });
  if (record.reviews > 0) {
    cards.append(
      card(
        "Top 5 against Nifty",
        h("p", { class: "big" }, `Beat it on ${record.beatNifty} of ${record.reviews} days`),
        record.avgEdgePct === null
          ? null
          : h("p", { class: "small" }, `Average difference ${pct(record.avgEdgePct)} a day, before costs.`),
      ),
    );
  }
  if (record.ranges > 0) {
    cards.append(
      card(
        "Likely Nifty close",
        h("p", { class: "big" }, `Held on ${record.insideRange} of ${record.ranges} days`),
      ),
    );
  }
  const few = Math.max(record.reviews, record.ranges) < ENOUGH_RESULTS;
  return h(
    "section",
    null,
    h("h2", null, "Has it worked lately?"),
    cards,
    small(
      `From this app's saved evening reports.${few ? " Too few days so far to trust either way." : ""}`,
    ),
  );
}

/** Everything under the contenders that helps plan the coming session. */
export function outlookSections(
  report: ReportRow,
  ranking: Ranking,
  topN: number,
  evenings: EveningRecord[],
): HTMLElement[] {
  if (ranking.all.length === 0) return [];
  const isNifty500 = (report.universe ?? ranking.universe) === "nifty500";
  const insights = insightsOf(ranking, isNifty500);
  const first = h(
    "section",
    null,
    h("h2", null, report.kind === "evening" ? "Planning the next session" : "Planning today's session"),
    outlookCards(report, insights),
  );
  if (!ranking.insights) {
    first.append(
      small("This report was saved before full-market analysis was added. New reports show all of it."),
    );
  }
  return [
    first,
    levelsTable(report, ranking, topN),
    insights ? sectorSection(insights) : null,
    insights ? moversSection(ranking, insights) : null,
    recordSection(evenings),
  ].filter((section): section is HTMLElement => section !== null);
}
