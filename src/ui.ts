import type { RankedStock, Universe } from "../shared/types.js";
import { UNIVERSES } from "../lib/config.js";
import { h, on, type Child } from "./dom.js";
import { pct, price, signClass, shortSymbol } from "./fmt.js";

type NoticeKind = "good" | "warn" | "bad" | "";
type LabelKind = "pass" | "block" | "wait" | "";

/** A thin bordered notice; the left rule carries the tone. */
export function notice(kind: NoticeKind, text: string): HTMLElement {
  return h("div", { class: `notice ${kind}`.trim() }, h("p", null, text));
}

/** A small text label: PASS, BLOCK, WAIT or a status word. */
export function label(kind: LabelKind, text: string): HTMLElement {
  return h("span", { class: `label ${kind}`.trim() }, text);
}

/** A definition list laid out as small labelled cells. */
export function facts(pairs: Array<[string, Child | Child[]]>): HTMLElement {
  const dl = h("dl", { class: "facts" });
  for (const [term, value] of pairs) {
    const children = Array.isArray(value) ? value : [value];
    dl.append(
      h(
        "div",
        null,
        h("dt", null, term),
        h("dd", null, ...children),
      ),
    );
  }
  return dl;
}

/** The page heading pair: one h1 (focusable) and one muted line. */
export function pageHeading(title: string, lede: string): HTMLElement {
  return h(
    "header",
    null,
    h("h1", { tabindex: "-1" }, title),
    h("p", { class: "lede" }, lede),
  );
}

/** The Nifty 50 / Nifty 500 scope switcher, reusing the segmented tabs. */
export function scopeTabs(active: Universe, onSelect: (universe: Universe) => void): HTMLElement {
  const list = tabs(
    (["nifty50", "nifty500"] as const).map((id) => ({ id, label: UNIVERSES[id].label })),
    active,
    (id) => onSelect(id === "nifty500" ? "nifty500" : "nifty50"),
  );
  list.classList.add("scope-tabs");
  list.setAttribute("aria-label", "Stock universe");
  return list;
}

/** The page heading with the scope tabs beside the h1. */
export function pageHeadingWithScope(
  title: string,
  lede: string,
  scope: HTMLElement,
): HTMLElement {
  return h(
    "header",
    { class: "page-head" },
    h("div", { class: "page-head-row" }, h("h1", { tabindex: "-1" }, title), scope),
    h("p", { class: "lede" }, lede),
  );
}

/** Complete / Partial / Skipped / Failed as plain text. */
export function statusText(status: string): string {
  switch (status) {
    case "ok":
      return "Complete";
    case "partial":
      return "Partial";
    case "skipped":
      return "Skipped";
    case "failed":
      return "Failed";
    default:
      return status;
  }
}

function signed(n: number): HTMLElement {
  return h("span", { class: `num ${signClass(n)}`.trim() }, pct(n));
}

interface StockView {
  /** Show the muted line when the score is under this value. */
  minScore?: number;
  /** Optional trailing action, such as a Pin button. */
  action?: HTMLElement;
}

/** Top-5 card: rank, symbol, score, reasons and the available facts. */
export function stockCard(row: RankedStock, view: StockView = {}): HTMLElement {
  const items: Array<[string, Child | Child[]]> = [["Price", price(row.symbol, row.stats.close)]];
  items.push(["Day", signed(row.stats.chgPct)]);
  if (row.stats.chg5Pct !== undefined) items.push(["5-day", signed(row.stats.chg5Pct)]);
  if (row.stats.rsi !== undefined) items.push(["RSI", row.stats.rsi.toFixed(1)]);
  if (row.stats.volX !== undefined) {
    items.push(["Volume vs average", `${row.stats.volX.toFixed(1)}x`]);
  }
  if (row.stats.fromHigh20 !== undefined) {
    items.push(["From 20-day high", `${row.stats.fromHigh20.toFixed(2)}%`]);
  }

  const card = h(
    "article",
    { class: "stock" },
    h(
      "header",
      null,
      h("span", { class: "rank" }, String(row.rank)),
      h("h3", null, shortSymbol(row.symbol)),
      h("span", { class: "score num" }, `Score ${row.score}/100`),
    ),
    h("p", { class: "why" }, row.why.join(" · ")),
    facts(items),
  );
  if (view.minScore !== undefined && row.score < view.minScore) {
    card.append(h("p", { class: "small muted" }, "Below the highlight score"));
  }
  return card;
}

/** One stock row for contenders and the watchlist. */
export function stockRow(
  row: RankedStock,
  rank: number = row.rank,
  view: StockView = {},
): HTMLElement {
  const main = h(
    "div",
    { class: "row-main" },
    h("span", { class: "rank" }, String(rank)),
    h("strong", null, shortSymbol(row.symbol)),
    h("span", { class: "num" }, price(row.symbol, row.stats.close)),
    signed(row.stats.chgPct),
    h(
      "span",
      { class: "row-end" },
      h("span", { class: "score num" }, `Score ${row.score}`),
      view.action,
    ),
  );

  const rowEl = h("div", { class: "row" }, main, h("p", { class: "why" }, row.why.join(" · ")));
  if (view.minScore !== undefined && row.score < view.minScore) {
    rowEl.append(h("p", { class: "small muted" }, "Below the highlight score"));
  }
  return rowEl;
}

interface TabItem {
  id: string;
  label: string;
}

/** In-page tabs with the same look as navigation. */
export function tabs(items: TabItem[], activeId: string, onSelect: (id: string) => void): HTMLElement {
  const list = h("div", { class: "tabs", role: "tablist" });
  const buttons: HTMLButtonElement[] = [];

  const mark = (id: string): void => {
    buttons.forEach((button, index) => {
      const selected = items[index]?.id === id;
      button.setAttribute("aria-selected", String(selected));
      button.tabIndex = selected ? 0 : -1;
    });
  };

  for (const item of items) {
    const button = h(
      "button",
      {
        type: "button",
        role: "tab",
      },
      item.label,
    );
    on(button, "click", () => {
      if (button.getAttribute("aria-selected") === "true") return;
      mark(item.id);
      onSelect(item.id);
    });
    buttons.push(button);
    list.append(button);
  }

  mark(activeId);

  buttons.forEach((button, index) => {
    on(button, "keydown", (event) => {
      const key = (event as KeyboardEvent).key;
      if (key !== "ArrowRight" && key !== "ArrowLeft") return;
      event.preventDefault();
      const step = key === "ArrowRight" ? 1 : -1;
      const target = buttons[(index + step + buttons.length) % buttons.length];
      if (!target) return;
      target.focus();
      target.click();
    });
  });

  return list;
}

/** Complete / Partial / Skipped / Failed, always as text plus tone. */
export function statusLabel(report: { status: string }): HTMLElement {
  switch (report.status) {
    case "ok":
      return label("pass", "Complete");
    case "partial":
      return label("wait", "Partial");
    case "skipped":
      return label("wait", "Skipped");
    case "failed":
      return label("block", "Failed");
    default:
      return label("", report.status);
  }
}

/** Plain loading text, never a spinner. */
export function loading(): HTMLElement {
  return h("p", { class: "muted", role: "status" }, "Loading…");
}

/** Inline failure with one retry action. */
export function errorBox(message: string, onRetry: () => void): HTMLElement {
  const box = h("div", { class: "notice bad", role: "alert" }, h("p", null, message));
  const retry = h("button", { class: "btn secondary", type: "button" }, "Try again");
  on(retry, "click", () => onRetry());
  box.append(retry);
  return box;
}

export { shortSymbol };
