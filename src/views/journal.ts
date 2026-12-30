import type { SupabaseClient } from "@supabase/supabase-js";
import type { PaperTrade } from "../../shared/types.js";
import { summarisePaper } from "../../lib/paper.js";
import { clear, h } from "../dom.js";
import { dateLabel, price, rupee, shortSymbol, signClass, timeIst } from "../fmt.js";
import { errorBox, facts, loading, pageHeading } from "../ui.js";
import { errorMessage, getPaperTrades } from "../data.js";

function statusLabel(status: PaperTrade["status"]): string {
  switch (status) {
    case "target":
      return "Target";
    case "stop":
      return "Stop";
    case "closed":
      return "Closed";
    case "void":
      return "Void";
    default:
      return "Open";
  }
}

function tradeRow(trade: PaperTrade): HTMLElement {
  const pnl = trade.pnl === null ? "—" : rupee(trade.pnl);
  return h(
    "div",
    { class: "row" },
    h(
      "div",
      { class: "row-main" },
      h("span", { class: "rank" }, statusLabel(trade.status)),
      h("strong", null, shortSymbol(trade.symbol)),
      h("span", { class: "num" }, price(trade.symbol, trade.entry)),
      h("span", { class: "small muted" }, `${trade.qty} shares`),
      h("span", { class: "small muted" }, timeIst(trade.entry_ts)),
      h("span", { class: signClass(trade.pnl ?? 0) }, pnl),
    ),
    h(
      "p",
      { class: "small muted" },
      `Stop ${price(trade.symbol, trade.stop)} · Target ${price(trade.symbol, trade.target)} · ` +
        `${dateLabel(trade.trade_date)}`,
    ),
  );
}

/** Paper trades logged from the Check page, with the running total. */
export function renderJournal(main: HTMLElement, client: SupabaseClient, userId: string): void {
  clear(main);
  main.append(
    pageHeading(
      "Journal",
      "Paper trades only: no order is placed anywhere. Entries are logged from a triggered Check and settled by the evening run.",
    ),
  );

  const body = h("div");
  main.append(body);
  body.append(loading());

  const draw = (trades: PaperTrade[]): void => {
    clear(body);

    if (trades.length === 0) {
      body.append(
        h(
          "p",
          { class: "muted" },
          "No paper trades yet. ",
          h("a", { href: "#/check" }, "Run a check"),
          ", then use “Log as paper trade”.",
        ),
      );
      return;
    }

    const summary = summarisePaper(trades);
    body.append(
      h(
        "section",
        { class: "tile light" },
        h("h2", null, "Summary"),
        facts([
          ["Realised", h("span", { class: signClass(summary.pnl) }, rupee(summary.pnl))],
          ["Wins / losses", `${summary.wins} / ${summary.losses}`],
          ["Open", String(summary.open)],
          ["Trades", String(summary.total)],
          ["Target", String(summary.targets)],
          ["Stop", String(summary.stops)],
          ["Closed", String(summary.closed)],
          ["Void", String(summary.voided)],
        ]),
      ),
    );

    const list = h("section", { class: "tile light" }, h("h2", null, "Trades"));
    for (const trade of trades) list.append(tradeRow(trade));
    body.append(list);

    body.append(
      h(
        "p",
        { class: "small muted" },
        "Settlement reads 5-minute bars after the entry, checks the stop first, and closes at 15:15 IST if neither level is touched. A trade left open after its own day is void.",
      ),
    );
  };

  void getPaperTrades(client, userId)
    .then(draw)
    .catch((error: unknown) => {
      clear(body);
      body.append(errorBox(errorMessage(error), () => renderJournal(main, client, userId)));
    });
}
