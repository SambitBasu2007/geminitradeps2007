import type { SupabaseClient } from "@supabase/supabase-js";
import { apiFetch, type CheckResponse, type PaperResponse, type StatusResponse } from "../api.js";
import { invalidateCache } from "../cache.js";
import { h, on, clear } from "../dom.js";
import { price, shortSymbol } from "../fmt.js";
import { marketPhase } from "../phase.js";
import { disclosure, errorBox, loading, pageHeading } from "../ui.js";
import {
  errorMessage,
  getRecentReports,
  getSettings,
  getWatchlist,
  LATEST_REPORTS,
  latestRanked,
} from "../data.js";
import { aiTextBox, checkResultSection } from "./checkResult.js";

const SYMBOL_RE = /^[A-Z0-9.^&-]{1,20}$/;

/** The form adds .NS itself; any other exchange suffix must stay. */
function typedSymbol(symbol: string): string {
  return symbol.replace(/\.NS$/i, "");
}

function checksLeft(count: number): string {
  return `${count} ${count === 1 ? "check" : "checks"} left today.`;
}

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
export function renderCheck(
  main: HTMLElement,
  client: SupabaseClient,
  userId: string,
  prefill = "",
): void {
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
      const [status, watchlist, settings, reports] = await Promise.all([
        apiFetch<StatusResponse>("/api/status"),
        getWatchlist(client),
        getSettings(client, userId),
        getRecentReports(client, LATEST_REPORTS).catch(() => []),
      ]);
      const top = latestRanked(reports)?.ranking?.all.slice(0, status.appSettings.topN) ?? [];
      const quick = [...new Set([...(settings?.pinned ?? []), ...top.map((row) => row.symbol)])];
      draw(status, watchlist.map((row) => row.symbol), settings, quick);
    } catch (error) {
      clear(body);
      body.append(errorBox(errorMessage(error), () => void load()));
    }
  };

  const draw = (
    status: StatusResponse,
    symbols: string[],
    settings: Awaited<ReturnType<typeof getSettings>>,
    quick: string[],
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
      value: typedSymbol(prefill),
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
    submit.disabled = status.remaining.check <= 0;
    let left = status.remaining.check;
    const formError = h("p", { class: "error", role: "alert" });
    const quota = h("p", { class: "small muted" }, checksLeft(status.remaining.check));
    const result = h("div");

    const form = h(
      "form",
      { novalidate: true },
      h(
        "div",
        { class: "form-row" },
        field("check-symbol", "Symbol", symbol),
        submit,
      ),
      disclosure(
        "Stop, target and replays",
        h(
          "div",
          { class: "form-row" },
          field("check-stop", "Stop", stop, true),
          field("check-target", "Target", target),
          field("check-replays", "Replays", replays),
        ),
      ),
      formError,
    );

    const setLeft = (count: number): void => {
      left = count;
      quota.textContent = checksLeft(count);
    };

    const setBusy = (busy: boolean): void => {
      submit.disabled = busy || left <= 0;
      submit.textContent = busy ? "Working…" : "Run check";
    };

    const paperBox = (checkId: string): HTMLElement => {
      const logMessage = h("p", { class: "small", role: "status" });
      const logButton = h("button", { class: "btn secondary", type: "button" }, "Log as paper trade");
      on(logButton, "click", () => {
        logButton.disabled = true;
        logButton.textContent = "Working…";
        logMessage.textContent = "";
        void apiFetch<PaperResponse>("/api/paper", {
          method: "POST",
          body: JSON.stringify({ checkId }),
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

      return h(
        "div",
        { class: "box" },
        h("h3", null, "Paper trade"),
        h(
          "p",
          { class: "small muted" },
          "Logs a practice buy at the price seen by this check. No order is placed. Up to 3 a day, one per stock, " +
            "within your daily loss limit.",
        ),
        h("div", { class: "actions" }, logButton, logMessage),
      );
    };

    /** Draw one response; an explained check replaces the figures it was run on. */
    const showResponse = (response: CheckResponse, request: Record<string, unknown>): void => {
      invalidateCache(`checks:${userId}:`);
      invalidateCache("api:status:");
      setLeft(response.quota.checkLeft);
      clear(result);
      const loggable = response.result.risk?.pass === true;
      result.append(
        checkResultSection(response.result, loggable ? paperBox(response.checkId) : undefined),
      );
      if (response.aiText) {
        result.append(aiTextBox(response.aiText));
        return;
      }

      const aiSlot = h("div", { class: "after" });
      if (response.aiError) aiSlot.append(h("p", { class: "error", role: "alert" }, response.aiError));
      if (!status.appSettings.aiEnabled) {
        aiSlot.append(h("p", { class: "small muted" }, "AI explanations are turned off."));
        result.append(aiSlot);
        return;
      }
      const explainButton = h(
        "button",
        { class: "btn secondary", type: "button" },
        `Explain with AI (${response.quota.explainLeft} left today)`,
      );
      explainButton.disabled = response.quota.explainLeft <= 0 || response.quota.checkLeft <= 0;

      const runExplain = async (): Promise<void> => {
        // The form stays locked so a second check cannot race this one.
        setBusy(true);
        clear(aiSlot);
        aiSlot.append(loading());
        try {
          const explained = await apiFetch<CheckResponse>("/api/check", {
            method: "POST",
            body: JSON.stringify({ ...request, explain: true }),
          });
          showResponse(explained, request);
        } catch (error) {
          clear(aiSlot);
          aiSlot.append(errorBox(errorMessage(error), () => void runExplain()));
        } finally {
          setBusy(false);
        }
      };

      on(explainButton, "click", () => void runExplain());
      aiSlot.append(
        explainButton,
        h(
          "p",
          { class: "small muted" },
          "This runs the check again on fresh prices, so it uses one check and the figures above may change.",
        ),
      );
      result.append(aiSlot);
    };

    const runCheck = async (): Promise<void> => {
      if (submit.disabled) return;
      const symbolValue = symbol.value.trim().toUpperCase();
      formError.textContent = "";
      if (!symbolValue) {
        formError.textContent = "Enter a symbol.";
        symbol.focus();
        return;
      }
      if (!SYMBOL_RE.test(symbolValue)) {
        formError.textContent = "Use up to 20 letters, digits, dots, ^, & or -.";
        symbol.focus();
        return;
      }

      setBusy(true);
      clear(result);
      result.append(loading());

      const request = {
        symbol: symbolValue,
        stop: stop.value,
        target: Number(target.value),
        replays: Number(replays.value),
      };
      try {
        const response = await apiFetch<CheckResponse>("/api/check", {
          method: "POST",
          body: JSON.stringify(request),
        });
        showResponse(response, request);
      } catch (error) {
        clear(result);
        result.append(errorBox(errorMessage(error), () => void runCheck()));
      } finally {
        setBusy(false);
      }
    };

    on(form, "submit", (event) => {
      event.preventDefault();
      void runCheck();
    });

    const quickRow = h("div", { class: "chips" });
    for (const item of quick) {
      const chip = h("button", { class: "btn secondary compact", type: "button" }, shortSymbol(item));
      on(chip, "click", () => {
        if (submit.disabled) return;
        symbol.value = typedSymbol(item);
        void runCheck();
      });
      quickRow.append(chip);
    }

    const phase = marketPhase(Date.now());
    body.append(
      h("p", { class: "phase" }, h("strong", null, phase.title), ` ${phase.text}`),
      form,
    );
    if (quick.length > 0) {
      body.append(
        h("p", { class: "small muted" }, "Your pins and the latest top picks. One tap runs a check."),
        quickRow,
      );
    }
    body.append(quota, datalist, result);
    if (prefill) submit.focus({ preventScroll: true });
  };

  void load();
}
