import type { SupabaseClient } from "@supabase/supabase-js";
import { apiFetch, type CheckResponse, type PaperResponse, type StatusResponse } from "../api.js";
import { invalidateCache } from "../cache.js";
import { h, on, clear } from "../dom.js";
import { price } from "../fmt.js";
import { errorBox, loading, pageHeading } from "../ui.js";
import { errorMessage, getSettings, getWatchlist } from "../data.js";
import { aiTextBox, checkResultSection } from "./checkResult.js";

function field(id: string, labelText: string, input: HTMLElement, wide = false): HTMLElement {
  const wrap = h("div", { class: wide ? "field wide" : "field" }, h("label", { for: id }, labelText), input);
  return wrap;
}

function select(id: string, options: Array<{ value: string; label: string }>): HTMLSelectElement {
  const element = h("select", { id, name: id });
  for (const option of options) {
    element.append(h("option", { value: option.value }, option.label));
  }
  return element;
}

/** One opening-range check plus the optional Gemini explanation. */
export function renderCheck(main: HTMLElement, client: SupabaseClient, userId: string): void {
  clear(main);
  main.append(
    pageHeading(
      "Stock check",
      "Opening-range check for one stock. It works from about 09:45 to 15:00 IST on trading days.",
    ),
  );

  const body = h("div");
  main.append(body);
  body.append(loading());

  const load = async (): Promise<void> => {
    clear(body);
    body.append(loading());
    try {
      const [status, watchlist, settings] = await Promise.all([
        apiFetch<StatusResponse>("/api/status"),
        getWatchlist(client),
        getSettings(client, userId),
      ]);
      draw(status, watchlist.map((row) => row.symbol), settings);
    } catch (error) {
      clear(body);
      body.append(errorBox(errorMessage(error), () => void load()));
    }
  };

  const draw = (
    status: StatusResponse,
    symbols: string[],
    settings: Awaited<ReturnType<typeof getSettings>>,
  ): void => {
    clear(body);

    const datalist = h("datalist", { id: "watchlist-symbols" });
    for (const symbol of symbols) datalist.append(h("option", { value: symbol }));

    const symbol = h("input", {
      id: "check-symbol",
      name: "symbol",
      type: "text",
      list: "watchlist-symbols",
      autocomplete: "off",
      required: true,
      value: "",
    });
    const stop = select("check-stop", [
      { value: "or-mid", label: "Opening-range midpoint" },
      { value: "or-low", label: "Opening-range low" },
    ]);
    stop.value = settings?.default_stop ?? "or-mid";
    const target = select("check-target", [
      { value: "1", label: "1R" },
      { value: "1.5", label: "1.5R" },
      { value: "2", label: "2R" },
    ]);
    target.value = String(settings?.default_target ?? 2);
    const replays = select("check-replays", [
      { value: "1000", label: "1,000" },
      { value: "5000", label: "5,000" },
      { value: "10000", label: "10,000" },
    ]);
    replays.value = String(settings?.default_replays ?? 10_000);

    const submit = h("button", { class: "btn", type: "submit" }, "Run check");
    const formError = h("p", { class: "error", role: "alert" });
    const quota = h("p", { class: "small muted" }, `${status.remaining.check} checks left today.`);
    const result = h("div");

    const form = h(
      "form",
      { novalidate: true },
      h(
        "div",
        { class: "form-row" },
        field("check-symbol", "Symbol", symbol),
        field("check-stop", "Stop", stop, true),
        field("check-target", "Target", target),
        field("check-replays", "Replays", replays),
        submit,
      ),
      formError,
    );

    const numbers = (): { stopValue: string; targetValue: number; replayValue: number } => ({
      stopValue: stop.value,
      targetValue: Number(target.value),
      replayValue: Number(replays.value),
    });

    const runCheck = async (): Promise<void> => {
      const symbolValue = symbol.value.trim().toUpperCase();
      formError.textContent = "";
      if (!symbolValue) {
        formError.textContent = "Enter a symbol.";
        return;
      }

      submit.disabled = true;
      submit.textContent = "Working…";
      clear(result);
      result.append(loading());

      const { stopValue, targetValue, replayValue } = numbers();
      try {
        const response = await apiFetch<CheckResponse>("/api/check", {
          method: "POST",
          body: JSON.stringify({
            symbol: symbolValue,
            stop: stopValue,
            target: targetValue,
            replays: replayValue,
          }),
        });
        invalidateCache(`checks:${userId}:`);
        invalidateCache("api:status:");
        quota.textContent = `${response.quota.checkLeft} checks left today.`;
        clear(result);
        result.append(checkResultSection(response.result));

        if (response.result.status === "triggered") {
          const logMessage = h("p", { class: "small", role: "status" });
          const logButton = h(
            "button",
            { class: "btn secondary", type: "button" },
            "Log as paper trade",
          );
          on(logButton, "click", () => {
            logButton.disabled = true;
            logButton.textContent = "Working…";
            logMessage.textContent = "";
            void apiFetch<PaperResponse>("/api/paper", {
              method: "POST",
              body: JSON.stringify({ checkId: response.checkId }),
            })
              .then((paper) => {
                invalidateCache(`paper:${userId}:`);
                logMessage.textContent =
                  `Logged ${paper.trade.qty} shares at ${price(paper.trade.symbol, paper.trade.entry)}. ` +
                  "It settles on the evening run.";
                logButton.textContent = "Logged";
              })
              .catch((error: unknown) => {
                logMessage.textContent = errorMessage(error);
                logButton.disabled = false;
                logButton.textContent = "Log as paper trade";
              });
          });

          result.append(
            h(
              "div",
              { class: "box" },
              h("h3", null, "Paper trade"),
              h(
                "p",
                { class: "small muted" },
                "Save this entry to the journal. No order is placed. Up to 3 a day, and the daily loss limit applies.",
              ),
              h("div", { class: "actions" }, logButton, logMessage),
            ),
          );
        }

        if (response.aiText) {
          result.append(aiTextBox(response.aiText));
        } else {
          const aiSlot = h("div");
          const explainButton = h(
            "button",
            { class: "btn secondary", type: "button" },
            `Explain with AI (${response.quota.explainLeft} left today)`,
          );
          if (response.quota.explainLeft <= 0) explainButton.disabled = true;

          const runExplain = async (): Promise<void> => {
            explainButton.disabled = true;
            explainButton.textContent = "Working…";
            clear(aiSlot);
            aiSlot.append(loading());

            try {
              const explained = await apiFetch<CheckResponse>("/api/check", {
                method: "POST",
                body: JSON.stringify({
                  symbol: symbolValue,
                  stop: stopValue,
                  target: targetValue,
                  replays: replayValue,
                  explain: true,
                }),
              });
              quota.textContent = `${explained.quota.checkLeft} checks left today.`;
              invalidateCache(`checks:${userId}:`);
              invalidateCache("api:status:");
              clear(aiSlot);
              if (explained.aiText) {
                aiSlot.append(aiTextBox(explained.aiText));
              } else {
                overLimit(aiSlot, explained);
                explainButton.textContent = `Explain with AI (${explained.quota.explainLeft} left today)`;
                explainButton.disabled = explained.quota.explainLeft <= 0;
                aiSlot.append(explainButton);
              }
            } catch (error) {
              clear(aiSlot);
              aiSlot.append(errorBox(errorMessage(error), () => void runExplain()));
            }
          };

          on(explainButton, "click", () => void runExplain());
          aiSlot.append(explainButton);
          result.append(aiSlot);
        }
      } catch (error) {
        clear(result);
        result.append(errorBox(errorMessage(error), () => void runCheck()));
      } finally {
        submit.disabled = false;
        submit.textContent = "Run check";
      }
    };

    on(form, "submit", (event) => {
      event.preventDefault();
      void runCheck();
    });

    body.append(form, quota, datalist, result);
  };

  void load();
}

/** Explain failures that are not thrown (for example a reached daily limit). */
function overLimit(slot: HTMLElement, response: CheckResponse): void {
  slot.append(h("p", { class: "error" }, response.aiError ?? "AI explanation unavailable."));
}
