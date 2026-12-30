import type { TradeCheckResult } from "../../shared/types.js";
import { istDate } from "../../lib/time.js";
import { h } from "../dom.js";
import { dateLabel, price, prob, rupee, shortSymbol, timeIst } from "../fmt.js";
import { disclosure, facts, label, notice } from "../ui.js";

function entryLabel(status: TradeCheckResult["status"]): HTMLElement {
  switch (status) {
    case "triggered":
      return label("pass", "triggered");
    case "waiting":
      return label("wait", "waiting");
    case "expired":
    case "closed":
      return label("", status);
    default:
      return label("", "before open");
  }
}

/** The answer in one line, before any figures. */
function headline(result: TradeCheckResult): HTMLElement {
  if (result.risk) {
    return result.risk.pass ? label("pass", "PASS") : label("block", "BLOCK");
  }
  return entryLabel(result.status);
}

/**
 * One check, answer first: verdict, reasons and the figures needed to act.
 * `action` (the paper-trade box) follows, then the working in closed sections.
 * The Check page and saved-check history share this.
 */
export function checkResultSection(result: TradeCheckResult, action?: HTMLElement): HTMLElement {
  const { plan, sizing, risk, replay, last, entry } = result;
  const answer = h(
    "section",
    { class: "box answer" },
    h("div", { class: "answer-head" }, h("h2", null, shortSymbol(result.symbol)), headline(result)),
  );
  const wrap = h("div", null, answer);

  if (risk && risk.blocks.length > 0) {
    const reasons = h("ul", { class: "list" });
    for (const reason of risk.blocks) reasons.append(h("li", null, reason));
    answer.append(reasons);
  }
  answer.append(
    h("p", { class: "small muted" }, `${result.reason}${result.entryTime ? ` (entry ${result.entryTime} IST)` : ""}`),
  );

  if (result.status === "waiting") {
    answer.append(h("p", null, "Check again after the next 5-minute bar."));
  } else if (result.status === "before_open") {
    answer.append(h("p", null, "Check again from about 09:45 IST."));
  }
  if (entry === undefined || !plan || !replay || !sizing || !risk) return wrap;

  const figures: Array<[string, string]> = [
    ["Entry", price(result.symbol, entry)],
    ["Stop", price(result.symbol, plan.stop)],
    ["Target", price(result.symbol, plan.target)],
    ["Quantity", String(sizing.qty)],
    ["Max loss", rupee(sizing.maxLoss)],
    ["Flat by", `${plan.flatBy} IST`],
  ];
  if (last) figures.unshift(["Price at check", price(result.symbol, last.price)]);
  answer.append(facts(figures));
  if (sizing.refusal) answer.append(notice("bad", sizing.refusal));
  for (const warning of risk.warnings) answer.append(notice("warn", warning));

  if (action) wrap.append(action);

  const history = replay.history;
  const odds = replay.monteCarlo;
  wrap.append(
    disclosure(
      `Replay odds: ${replay.verdict.toLowerCase()}`,
      facts([
        ["Target first", prob(odds.pTarget)],
        ["Stop first", prob(odds.pStop)],
        ["Neither", prob(odds.pNeither)],
        ["Ends above entry", prob(odds.pGreen)],
        [
          "Typical close range",
          `${price(result.symbol, odds.p5Close)} to ${price(result.symbol, odds.p95Close)}`,
        ],
      ]),
      h(
        "p",
        { class: "small" },
        `History: ${history.triggered} of ${history.sessions} sessions triggered; ` +
          `${history.target} hit target, ${history.stop} hit stop, ${history.close} closed at the bell.`,
      ),
      h("p", { class: "small muted" }, replay.note),
    ),
    disclosure(
      "Size and risk details",
      facts([
        ["Cost", price(result.symbol, sizing.cost)],
        ["Limited by", sizing.boundBy],
        ["Risk per share", rupee(plan.riskPerShare)],
        ["Reward to risk", `${plan.targetR}R`],
      ]),
    ),
  );
  return wrap;
}

/** Gemini's written check, with the fixed disclaimer line. */
export function aiTextBox(text: string): HTMLElement {
  return h(
    "div",
    { class: "box" },
    h("div", { class: "prewrap" }, text),
    h("p", { class: "small muted" }, "Written by Gemini from the numbers above. Not advice."),
  );
}

/** A saved check's header line, e.g. 10 Dec 2026, 10:12 IST. */
export function savedCheckWhen(createdAt: string): string {
  const ms = Date.parse(createdAt);
  const date = Number.isFinite(ms) ? istDate(ms) : createdAt.slice(0, 10);
  return `${dateLabel(date)}, ${timeIst(createdAt)}`;
}
