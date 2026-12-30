import type { RankedStock } from "../shared/types.js";
import { h, on } from "./dom.js";
import { pct, price, shortSymbol, signClass } from "./fmt.js";
import type { PinControl } from "./pinControl.js";
import { checkHash } from "./router.js";

export type SortKey = "rank" | "symbol" | "price" | "chg" | "chg5" | "rsi" | "vol" | "score";

export interface SortState {
  key: SortKey;
  descending: boolean;
}

interface Column {
  key: SortKey;
  label: string;
  /** Hidden on a phone, where a row shows only score, name, price and day. */
  wide?: boolean;
  text?: boolean;
}

const COLUMNS: readonly Column[] = [
  { key: "rank", label: "#" },
  { key: "symbol", label: "Stock", text: true },
  { key: "price", label: "Price" },
  { key: "chg", label: "Day" },
  { key: "chg5", label: "5-day", wide: true },
  { key: "rsi", label: "RSI", wide: true },
  { key: "vol", label: "Volume", wide: true },
  { key: "score", label: "Score" },
];

/** Colour band for a score; the number is always shown as well. */
export function scoreBand(score: number): "high" | "good" | "mid" | "low" {
  if (score >= 70) return "high";
  if (score >= 60) return "good";
  if (score >= 50) return "mid";
  return "low";
}

/** The key to the score colours, and on a phone how to open a stock. */
export function scoreKey(): HTMLElement {
  const key = h("p", { class: "small muted score-key" }, "Score:");
  for (const [score, text] of [
    [70, "70 and up"],
    [60, "60 to 69"],
    [50, "50 to 59"],
    [0, "under 50"],
  ] as const) {
    key.append(h("span", { class: `score ${scoreBand(score)}` }, text));
  }
  key.append(h("span", { class: "phone-only" }, "Tap a stock to check it."));
  return key;
}

function valueOf(row: RankedStock, key: SortKey): number | string | undefined {
  switch (key) {
    case "symbol":
      return row.symbol;
    case "price":
      return row.stats.close;
    case "chg":
      return row.stats.chgPct;
    case "chg5":
      return row.stats.chg5Pct;
    case "rsi":
      return row.stats.rsi;
    case "vol":
      return row.stats.volX;
    case "score":
      return row.score;
    default:
      return row.rank;
  }
}

/** A sorted copy. Missing figures always go last; ties keep rank order. */
export function sortStocks(rows: RankedStock[], sort: SortState): RankedStock[] {
  return rows.slice().sort((a, b) => {
    const x = valueOf(a, sort.key);
    const y = valueOf(b, sort.key);
    if (x === undefined || y === undefined) {
      if (x === y) return a.rank - b.rank;
      return x === undefined ? 1 : -1;
    }
    const order =
      typeof x === "string" || typeof y === "string"
        ? String(x).localeCompare(String(y))
        : x - y;
    return (sort.descending ? -order : order) || a.rank - b.rank;
  });
}

/** Clicking the active column flips it; figures start with the largest first. */
export function nextSort(current: SortState, key: SortKey): SortState {
  if (current.key === key) return { key, descending: !current.descending };
  return { key, descending: key !== "rank" && key !== "symbol" };
}

interface TableOptions {
  label: string;
  pins?: PinControl;
  sort?: SortState;
  onSort?: (key: SortKey) => void;
}

function optional(value: number | undefined, format: (n: number) => string): string {
  return value === undefined ? "–" : format(value);
}

/** Ranked stocks as aligned columns, each with a Check link and a Pin button. */
export function stockTable(rows: RankedStock[], options: TableOptions): HTMLElement {
  const { pins, sort, onSort } = options;
  const head = h("tr");
  for (const column of COLUMNS) {
    const cell = h("th", {
      scope: "col",
      class: [column.text ? "" : "num", column.wide ? "wide" : ""].join(" ").trim(),
    });
    if (onSort) {
      const active = sort?.key === column.key;
      const arrow = active ? (sort?.descending ? " ↓" : " ↑") : "";
      const button = h(
        "button",
        { type: "button", "data-sort": column.key, "aria-label": `Sort by ${column.label}` },
        `${column.label}${arrow}`,
      );
      on(button, "click", () => onSort(column.key));
      if (active) cell.setAttribute("aria-sort", sort?.descending ? "descending" : "ascending");
      cell.append(button);
    } else {
      cell.append(column.label);
    }
    head.append(cell);
  }
  head.append(h("th", { scope: "col", class: "table-actions" }, "Actions"));

  const body = h("tbody");
  for (const row of rows) {
    const { stats } = row;
    body.append(
      h(
        "tr",
        null,
        h("td", { class: "num muted" }, row.rank),
        h(
          "th",
          { scope: "row" },
          h("a", { class: "stock-link", href: checkHash(row.symbol) }, shortSymbol(row.symbol)),
        ),
        h("td", { class: "num cell-price" }, price(row.symbol, stats.close)),
        h("td", { class: `num cell-day ${signClass(stats.chgPct)}` }, pct(stats.chgPct)),
        h(
          "td",
          { class: `num wide ${signClass(stats.chg5Pct ?? 0)}` },
          optional(stats.chg5Pct, pct),
        ),
        h("td", { class: "num wide" }, optional(stats.rsi, (n) => n.toFixed(1))),
        h("td", { class: "num wide" }, optional(stats.volX, (n) => `${n.toFixed(1)}x`)),
        h(
          "td",
          { class: "num cell-score" },
          h("span", { class: `score ${scoreBand(row.score)}` }, row.score),
        ),
        h(
          "td",
          { class: "table-actions" },
          h(
            "span",
            { class: "table-buttons" },
            h(
              "a",
              {
                class: "btn compact check-button",
                href: checkHash(row.symbol),
                "aria-label": `Check ${shortSymbol(row.symbol)}`,
              },
              "Check",
            ),
            pins?.button(row.symbol),
          ),
        ),
      ),
    );
  }

  return h(
    "table",
    { class: `stocks ranked${onSort ? " sortable" : ""}`, "aria-label": options.label },
    h("thead", null, head),
    body,
  );
}
