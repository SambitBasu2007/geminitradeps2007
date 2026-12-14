import type { SupabaseClient } from "@supabase/supabase-js";
import type { RankedStock, Ranking, Universe } from "../../shared/types.js";
import { istDate } from "../../lib/time.js";
import { UNIVERSES } from "../../lib/config.js";
import { apiFetch, type RescanResponse, type StatusResponse } from "../api.js";
import { invalidateCache } from "../cache.js";
import { downloadCsv, rankingCsv } from "../csv.js";
import { clear, h, on } from "../dom.js";
import { shortDate, timeIst } from "../fmt.js";
import { togglePin } from "../pins.js";
import { scopedHash } from "../router.js";
import {
  errorBox,
  loading,
  notice,
  pageHeadingWithScope,
  scopeTabs,
  stockRow,
} from "../ui.js";
import {
  errorMessage,
  getRecentReports,
  getSettings,
  getWatchlist,
  latestRanked,
  type ReportRow,
  type WatchlistRow,
} from "../data.js";

type SortKey = "rank" | "symbol" | "score" | "chg" | "chg5" | "rsi" | "vol";

const EMPTY_RANKING: Ranking = {
  all: [],
  unavailable: [],
  scanned: 0,
  weakDay: false,
  bestScore: null,
};

const SYMBOL_RE = /^[A-Z0-9.^&-]{1,20}$/;
const MAX_SYMBOLS = 60;

function compareNumeric(a: number | undefined, b: number | undefined): number {
  return (a ?? Number.NEGATIVE_INFINITY) - (b ?? Number.NEGATIVE_INFINITY);
}

function sortRows(rows: RankedStock[], key: SortKey, reverse: boolean): RankedStock[] {
  const sorted = rows.slice();
  switch (key) {
    case "symbol":
      sorted.sort((a, b) => a.symbol.localeCompare(b.symbol));
      break;
    case "score":
      sorted.sort((a, b) => a.score - b.score);
      break;
    case "chg":
      sorted.sort((a, b) => a.stats.chgPct - b.stats.chgPct);
      break;
    case "chg5":
      sorted.sort((a, b) => compareNumeric(a.stats.chg5Pct, b.stats.chg5Pct));
      break;
    case "rsi":
      sorted.sort((a, b) => compareNumeric(a.stats.rsi, b.stats.rsi));
      break;
    case "vol":
      sorted.sort((a, b) => compareNumeric(a.stats.volX, b.stats.volX));
      break;
    default:
      sorted.sort((a, b) => a.rank - b.rank);
  }
  return reverse ? sorted.reverse() : sorted;
}

/** The ranked watchlist plus the manage-list form. */
export function renderWatchlist(
  main: HTMLElement,
  client: SupabaseClient,
  userId: string,
  universe: Universe = "nifty50",
): void {
  clear(main);
  main.append(
    pageHeadingWithScope(
      "Watchlist",
      "Every stock in your list, ranked by score.",
      scopeTabs(universe, (next) => {
        window.location.hash = scopedHash("watchlist", next);
      }),
    ),
  );

  const body = h("div");
  main.append(body);
  body.append(loading());

  const load = async (): Promise<void> => {
    clear(body);
    body.append(loading());
    try {
      const [reports, watchlist, status, settings] = await Promise.all([
        getRecentReports(client, 40, universe),
        getWatchlist(client, universe),
        apiFetch<StatusResponse>("/api/status"),
        getSettings(client, userId),
      ]);
      draw(reports, watchlist, status, settings?.pinned ?? []);
    } catch (error) {
      clear(body);
      body.append(errorBox(errorMessage(error), () => void load()));
    }
  };

  const draw = (
    reports: ReportRow[],
    watchlist: WatchlistRow[],
    status: StatusResponse,
    initialPins: string[],
  ): void => {
    clear(body);

    const sourceReport = latestRanked(reports);
    let ranking: Ranking = sourceReport?.ranking ?? EMPTY_RANKING;
    let liveAt: string | null = null;
    let rescanLeft = status.remaining.rescan;
    let sortKey: SortKey = "rank";
    let reverse = false;
    let minShow = universe === "nifty500" ? 50 : 0;
    const rescanCost = universe === "nifty500" ? 3 : 1;
    let symbols = watchlist.slice();
    let pinned = initialPins.slice();

    const rankingSection = h("section", null, h("h2", null, "Ranking"));
    const sourceLine = h("p", { class: "small muted" });
    const rowsBox = h("div", { class: "tile light" });
    const actionError = h("div");
    const pinMessage = h("p", { class: "small", role: "status" });

    const rescanButton = h("button", { class: "btn secondary", type: "button" });
    const reverseButton = h("button", { class: "btn secondary", type: "button" }, "Reverse");
    const csvButton = h("button", { class: "btn secondary", type: "button" }, "Download CSV");
    const sort = h("select", { id: "sort", name: "sort", class: "sort" });
    for (const [value, label] of [
      ["rank", "Rank"],
      ["symbol", "Symbol"],
      ["score", "Score"],
      ["chg", "Day change"],
      ["chg5", "5-day change"],
      ["rsi", "RSI"],
      ["vol", "Volume"],
    ] as const) {
      sort.append(h("option", { value }, label));
    }

    const paintSource = (): void => {
      if (liveAt) {
        sourceLine.textContent = `Live rescan at ${timeIst(liveAt)}`;
      } else if (sourceReport) {
        sourceLine.textContent = `From the ${sourceReport.kind} report, ${shortDate(sourceReport.run_date)}`;
      } else {
        sourceLine.textContent = "No ranking yet. The first scheduled run will fill this list.";
      }
    };

    const paintRescanButton = (busy: boolean): void => {
      const left = universe === "nifty500" ? Math.floor(rescanLeft / rescanCost) : rescanLeft;
      const label = universe === "nifty500" ? "Rescan Nifty 500" : "Rescan now";
      rescanButton.textContent = busy ? "Working…" : `${label} (${left} left today)`;
      rescanButton.disabled = busy || rescanLeft < rescanCost;
    };

    const changePin = (symbol: string, button: HTMLButtonElement): void => {
      const change = togglePin(pinned, symbol);
      if (change.error) {
        pinMessage.textContent = change.error;
        return;
      }

      button.disabled = true;
      pinMessage.textContent = "";
      void Promise.resolve(
        client.from("settings").upsert(
          { user_id: userId, pinned: change.pinned },
          { onConflict: "user_id" },
        ),
      )
        .then(({ error }) => {
          if (error) {
            pinMessage.textContent = error.message;
            button.disabled = false;
            return;
          }
          pinned = change.pinned;
          invalidateCache(`settings:${userId}`);
          pinMessage.textContent = "Pins saved.";
          paintRows();
        })
        .catch(() => {
          pinMessage.textContent = "Could not save the pins.";
          button.disabled = false;
        });
    };

    const paintRows = (): void => {
      clear(rowsBox);
      const rows = sortRows(ranking.all, sortKey, reverse);
      if (rows.length === 0) {
        rowsBox.append(h("p", { class: "muted" }, "No ranked stocks yet."));
        return;
      }
      const visible = minShow > 0 ? rows.slice(0, minShow) : rows;
      rows.forEach((row, index) => {
        if (index >= visible.length) return;
        const pin = h(
          "button",
          { class: "btn secondary", type: "button" },
          pinned.includes(row.symbol) ? "Unpin" : "Pin",
        );
        on(pin, "click", () => changePin(row.symbol, pin));
        rowsBox.append(
          stockRow(row, index + 1, {
            action: pin,
            minScore: status.appSettings.minScoreHighlight,
          }),
        );
      });
      if (minShow > 0 && rows.length > minShow) {
        const more = h("button", { class: "btn secondary", type: "button" }, "Show 50 more");
        on(more, "click", () => {
          minShow += 50;
          paintRows();
        });
        rowsBox.append(more);
      }
    };

    const runRescan = async (): Promise<void> => {
      paintRescanButton(true);
      clear(actionError);
      clear(rowsBox);
      rowsBox.append(loading());

      try {
        const response = await apiFetch<RescanResponse>("/api/rescan", {
          method: "POST",
          body: JSON.stringify({ universe }),
        });
        ranking = response.ranking;
        rescanLeft = response.quota.rescanLeft;
        liveAt = response.scannedAt;
        invalidateCache("api:status:");
        paintSource();
        paintRows();
        paintRescanButton(false);
      } catch (error) {
        paintRows();
        paintRescanButton(false);
        actionError.append(errorBox(errorMessage(error), () => void runRescan()));
      }
    };

    on(rescanButton, "click", () => void runRescan());
    on(reverseButton, "click", () => {
      reverse = !reverse;
      paintRows();
    });
    on(csvButton, "click", () => {
      clear(actionError);
      try {
        const rows = sortRows(ranking.all, sortKey, reverse);
        const kind = liveAt ? "live" : sourceReport?.kind ?? "ranking";
        const date = sourceReport?.run_date ?? istDate(Date.now());
        downloadCsv(`ranking-${date}-${kind}.csv`, rankingCsv(rows));
      } catch {
        actionError.append(h("p", { class: "error" }, "Could not build the CSV file."));
      }
    });
    on(sort, "change", () => {
      const value = sort.value as SortKey;
      sortKey = value;
      paintRows();
    });

    paintSource();
    paintRescanButton(false);
    paintRows();

    rankingSection.append(
      sourceLine,
      h(
        "div",
        { class: "actions" },
        h("div", { class: "field" }, h("label", { for: "sort" }, "Sort by"), sort),
        reverseButton,
        csvButton,
        rescanButton,
      ),
      actionError,
      rowsBox,
      pinMessage,
    );

    if (universe === "nifty500") {
      const listSection = h(
        "section",
        null,
        h("h2", null, "List"),
        notice(
          "",
          "The Nifty 500 list comes from NSE's official file and is changed by the owner. It cannot be edited here.",
        ),
        h("p", { class: "small muted" }, `${symbols.length} symbols in the Nifty 500 list.`),
      );
      // A short list is the earlier Nifty 50 copy, not a Nifty 500 list.
      if (symbols.length < 400) {
        listSection.append(
          notice(
            "warn",
            `This list has only ${symbols.length} symbols, so it is not the Nifty 500 list. ` +
              "Load NSE's list with npm run list:500, then run supabase/nifty500_seed.sql.",
          ),
        );
      }
      body.append(rankingSection, listSection);
      return;
    }

    const manageSection = h("section", null, h("h2", null, "Manage list"));
    const addInput = h("input", {
      id: "add-symbol",
      name: "symbol",
      type: "text",
      autocomplete: "off",
      value: "",
    });
    const addButton = h("button", { class: "btn", type: "submit" }, "Add");
    const addError = h("p", { class: "error", role: "alert" });
    const addForm = h(
      "form",
      { novalidate: true },
      h(
        "div",
        { class: "field" },
        h("label", { for: "add-symbol" }, "Add a symbol"),
        addInput,
        h("p", { class: "small muted" }, "NSE stocks end in .NS, for example TCS.NS"),
      ),
      h("div", { class: "actions" }, addButton),
      addError,
    );
    const manageRows = h("div", { class: "tile light" });

    const paintManage = (): void => {
      clear(manageRows);
      if (symbols.length === 0) {
        manageRows.append(h("p", { class: "muted" }, "The list is empty."));
        return;
      }
      for (const row of symbols) {
        const remove = h("button", { class: "btn secondary", type: "button" }, "Remove");
        let confirming = false;
        const rowError = h("p", { class: "error", role: "alert" });

        on(remove, "click", () => {
          if (!confirming) {
            confirming = true;
            remove.textContent = "Confirm remove";
            return;
          }

          remove.disabled = true;
          remove.textContent = "Working…";
          void Promise.resolve(
            client
              .from("watchlist")
              .delete()
              .eq("universe", "nifty50")
              .eq("symbol", row.symbol),
          )
            .then(({ error }) => {
              if (error) {
                rowError.textContent = error.message;
                remove.disabled = false;
                remove.textContent = "Confirm remove";
                return;
              }
              symbols = symbols.filter((item) => item.symbol !== row.symbol);
              invalidateCache("watchlist:nifty50");
              paintManage();
            })
            .catch(() => {
              rowError.textContent = "Could not remove that symbol.";
              remove.disabled = false;
              remove.textContent = "Confirm remove";
            });
        });

        manageRows.append(
          h(
            "div",
            { class: "row" },
            h("div", { class: "row-main" }, h("strong", null, row.symbol), remove),
            rowError,
          ),
        );
      }
    };

    addInput.addEventListener("keydown", (event) => {
      if ((event as KeyboardEvent).key === "Enter") event.preventDefault();
    });

    on(addForm, "submit", (event) => {
      event.preventDefault();
      addError.textContent = "";
      const value = addInput.value.trim().toUpperCase();

      if (!SYMBOL_RE.test(value)) {
        addError.textContent = "Use up to 20 letters, digits, dots, ^, & or -.";
        return;
      }
      if (symbols.some((row) => row.symbol === value)) {
        addError.textContent = "That symbol is already in the list.";
        return;
      }
      if (symbols.length >= MAX_SYMBOLS) {
        addError.textContent = `The watchlist is capped at ${MAX_SYMBOLS} symbols.`;
        return;
      }

      addButton.disabled = true;
      addButton.textContent = "Working…";
      const position = symbols.reduce((max, row) => Math.max(max, row.position), 0) + 1;

      void Promise.resolve(
        client.from("watchlist").insert({ universe: "nifty50", symbol: value, position }),
      )
        .then(({ error }) => {
          if (error) {
            addError.textContent = error.message;
            return;
          }
          symbols = [...symbols, { symbol: value, position }].sort((a, b) => a.position - b.position);
          invalidateCache("watchlist:nifty50");
          addInput.value = "";
          paintManage();
        })
        .catch(() => {
          addError.textContent = "Could not add that symbol.";
        })
        .finally(() => {
          addButton.disabled = false;
          addButton.textContent = "Add";
        });
    });

    paintManage();

    manageSection.append(
      addForm,
      manageRows,
      h("p", { class: "small muted" }, "Changes apply from the next scheduled run or rescan."),
    );

    body.append(rankingSection, manageSection);
  };

  void load();
}
