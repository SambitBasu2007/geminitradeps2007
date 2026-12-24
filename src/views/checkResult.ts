import type { TradeCheckResult } from "../../shared/types.js";
import { istDate } from "../../lib/time.js";
import { h } from "../dom.js";
import { dateLabel, price, prob, rupee, shortSymbol, timeIst } from "../fmt.js";
import { facts, label, notice } from "../ui.js";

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

function subList(title: string, items: string[]): HTMLElement | null {
  if (items.length === 0) return null;
  const list = h("ul", { class: "list" });
  for (const item of items) list.append(h("li", null, item));
  return h("div", null, h("p", { class: "small muted" }, title), list);
}

function exitPlanBlock(result: TradeCheckResult & { plan: NonNullable<TradeCheckResult["plan"]>; entry: number }): HTMLElement {
  const plan = result.plan;
  return h(
    "div",
    { class: "box" },
    h("h3", null, "Exit plan"),
    facts([
      ["Entry", price(result.symbol, result.entry)],
      ["Stop", price(result.symbol, plan.stop)],
      ["Target", price(result.symbol, plan.target)],
      ["Risk per share", rupee(plan.riskPerShare)],
      ["Reward to risk", `${plan.targetR}R`],
      ["Flat by", `${plan.flatBy} IST`],
    ]),
  );
}

function replayBlock(result: TradeCheckResult & { replay: NonNullable<TradeCheckResult["replay"]> }): HTMLElement {
  const replay = result.replay;
  const history = replay.history;
  const monteCarlo = replay.monteCarlo;

  return h(
    "div",
    { class: "box" },
    h("h3", null, "Replay"),
    h("p", null, h("strong", null, `${replay.verdict}.`)),
    facts([
      ["Target first", prob(monteCarlo.pTarget)],
      ["Stop first", prob(monteCarlo.pStop)],
      ["Neither", prob(monteCarlo.pNeither)],
      ["Ends above entry", prob(monteCarlo.pGreen)],
      [
        "Typical close range",
        `${price(result.symbol, monteCarlo.p5Close)} to ${price(result.symbol, monteCarlo.p95Close)}`,
      ],
    ]),
    h(
      "p",
      { class: "small" },
      `History: ${history.triggered} of ${history.sessions} sessions triggered; ` +
        `${history.target} hit target, ${history.stop} hit stop, ${history.close} closed at the bell.`,
    ),
    h("p", { class: "small muted" }, replay.note),
  );
}

function sizingBlock(result: TradeCheckResult & { sizing: NonNullable<TradeCheckResult["sizing"]> }): HTMLElement {
  const sizing = result.sizing;
  const block = h(
    "div",
    { class: "box" },
    h("h3", null, "Position size"),
    facts([
      ["Quantity", String(sizing.qty)],
      ["Cost", price(result.symbol, sizing.cost)],
      ["Max loss", rupee(sizing.maxLoss)],
      ["Limited by", sizing.boundBy],
    ]),
  );
  if (sizing.refusal) block.append(notice("bad", sizing.refusal));
  return block;
}

function riskBlock(result: TradeCheckResult & { risk: NonNullable<TradeCheckResult["risk"]> }): HTMLElement {
  const risk = result.risk;
  const block = h(
    "div",
    { class: "box" },
    h("h3", null, "Risk check"),
    h("p", null, risk.pass ? label("pass", "PASS") : label("block", "BLOCK")),
  );

  const blocks = subList("Reasons", risk.blocks);
  const warnings = subList("Warnings", risk.warnings);
  if (blocks) block.append(blocks);
  if (warnings) block.append(warnings);
  if (!blocks && !warnings) block.append(h("p", { class: "small muted" }, "No reasons or warnings."));
  return block;
}

/**
 * The five result blocks used by the Check page and by saved-check history.
 * Text, labels and figures are identical in both places.
 */
export function checkResultSection(result: TradeCheckResult): HTMLElement {
  const wrap = h("div");
  wrap.append(h("h2", null, `Result: ${shortSymbol(result.symbol)}`));

  const entry = h(
    "div",
    { class: "box" },
    h("h3", null, "Entry"),
    h("p", null, entryLabel(result.status), " ", result.reason),
  );
  wrap.append(entry);

  if (
    result.status !== "triggered" ||
    result.entry === undefined ||
    !result.plan ||
    !result.replay ||
    !result.sizing ||
    !result.risk
  ) {
    if (result.status === "waiting") {
      wrap.append(h("p", { class: "muted" }, "Check again after the next 5-minute bar."));
    } else if (result.status === "before_open") {
      wrap.append(h("p", { class: "muted" }, "Check again from about 09:45 IST."));
    }
    return wrap;
  }

  const complete = result as TradeCheckResult & {
    entry: number;
    plan: NonNullable<TradeCheckResult["plan"]>;
    replay: NonNullable<TradeCheckResult["replay"]>;
    sizing: NonNullable<TradeCheckResult["sizing"]>;
    risk: NonNullable<TradeCheckResult["risk"]>;
  };

  wrap.append(
    exitPlanBlock(complete),
    replayBlock(complete),
    sizingBlock(complete),
    riskBlock(complete),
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
