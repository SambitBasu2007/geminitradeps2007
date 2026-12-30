import type { SupabaseClient } from "@supabase/supabase-js";
import type { Ranking, Universe } from "../../shared/types.js";
import { istDate } from "../../lib/time.js";
import { UNIVERSES } from "../../lib/config.js";
import { apiFetch, type RescanResponse, type StatusResponse } from "../api.js";
import { invalidateCache } from "../cache.js";
import { downloadCsv, rankingCsv } from "../csv.js";
import { clear, h, on } from "../dom.js";
import { shortDate, shortSymbol, timeIst } from "../fmt.js";
import { pinControl } from "../pinControl.js";
import { scopedHash } from "../router.js";
import { nextSort, sortStocks, stockTable, type SortState } from "../stockTable.js";
import {
  disclosure,
  errorBox,
  loading,
  notice,
  pageHeadingWithScope,
  scopeTabs,
} from "../ui.js";
import {
  errorMessage,
  getRecentReports,
  getSettings,
  getWatchlist,
  LATEST_REPORTS,
  latestRanked,
  type ReportRow,
  type WatchlistRow,
} from "../data.js";

const EMPTY_RANKING: Ranking = {
  all: [],
  unavailable: [],
  scanned: 0,
  weakDay: false,
  bestScore: null,
};

const SYMBOL_RE = /^[A-Z0-9.^&-]{1,20}$/;
const MAX_SYMBOLS = 60;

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
        getRecentReports(client, LATEST_REPORTS, universe),
        getWatchlist(client, universe),
        // The saved ranking is still useful when only the server is down.
        apiFetch<StatusResponse>("/api/status").catch(() => null),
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
    status: StatusResponse | null,
    initialPins: string[],
  ): void => {
    clear(body);

    const sourceReport = latestRanked(reports);
    let ranking: Ranking = sourceReport?.ranking ?? EMPTY_RANKING;
    let liveAt: string | null = null;
    let rescanLeft = status?.remaining.rescan ?? 0;
    let sort: SortState = { key: "rank", descending: false };
    let minShow = universe === "nifty500" ? 50 : 0;
    const rescanCost = universe === "nifty500" ? 3 : 1;
    let symbols = watchlist.slice();
    const pins = pinControl(client, userId, initialPins);

    const rankingSection = h("section");
    const sourceLine = h("p", { class: "small muted" });
    const rowsBox = h("div");
    const actionError = h("div");

    const rescanButton = h("button", { class: "btn secondary", type: "button" });
    const csvButton = h("button", { class: "btn secondary", type: "button" }, "Download CSV");
    const search = h("input", {
      id: "stock-search",
      name: "stock-search",
      type: "search",
      placeholder: "Find a stock",
      "aria-label": "Find a stock",
      autocomplete: "off",
      value: "",
    });

    const paintSource = (): void => {
      if (liveAt) {
        sourceLine.textContent =
          `Live rescan at ${timeIst(liveAt)}. During market hours, volume is from the last full session.`;
      } else if (sourceReport) {
        sourceLine.textContent = `From the ${sourceReport.kind} report, ${shortDate(sourceReport.run_date)}`;
      } else {
        sourceLine.textContent = "No ranking yet. The first scheduled run will fill this list.";
      }
    };

    const paintRescanButton = (busy: boolean): void => {
      const left = universe === "nifty500" ? Math.floor(rescanLeft / rescanCost) : rescanLeft;
      const label = universe === "nifty500" ? "Rescan Nifty 500" : "Rescan now";
      rescanButton.textContent = busy
        ? "Working…"
        : status
          ? `${label} (${left} left today)`
          : "Rescan unavailable";
      rescanButton.disabled = busy || rescanLeft < rescanCost;
    };

    const paintRows = (): void => {
      clear(rowsBox);
      csvButton.disabled = ranking.all.length === 0;
      const query = search.value.trim().toUpperCase();
      const rows = sortStocks(ranking.all, sort).filter((row) =>
        shortSymbol(row.symbol).toUpperCase().includes(query),
      );
      if (rows.length === 0) {
        rowsBox.append(
          h("p", { class: "muted" }, query ? `No ranked stock matches ${query}.` : "No ranked stocks yet."),
        );
        return;
      }
      const visible = minShow > 0 ? rows.slice(0, minShow) : rows;
      rowsBox.append(
        stockTable(visible, {
          label: "Ranked stocks",
          pins,
          minScore: status?.appSettings.minScoreHighlight,
          sort,
          onSort: (key) => {
            sort = nextSort(sort, key);
            paintRows();
            rowsBox.querySelector<HTMLElement>(`[data-sort="${key}"]`)?.focus();
          },
        }),
      );
      if (minShow > 0 && rows.length > minShow) {
        const more = h("button", { class: "btn secondary", type: "button" }, "Show 50 more");
        on(more, "click", () => {
          minShow += 50;
          paintRows();
        });
        rowsBox.append(h("div", { class: "actions" }, more));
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
    on(search, "input", paintRows);
    on(csvButton, "click", () => {
      clear(actionError);
      try {
        const rows = sortStocks(ranking.all, sort);
        const kind = liveAt ? "live" : sourceReport?.kind ?? "ranking";
        const date = liveAt
          ? istDate(Date.parse(liveAt))
          : sourceReport?.run_date ?? istDate(Date.now());
        downloadCsv(`ranking-${date}-${kind}.csv`, rankingCsv(rows));
      } catch {
        actionError.append(h("p", { class: "error" }, "Could not build the CSV file."));
      }
    });
    paintSource();
    paintRescanButton(false);
    paintRows();

    rankingSection.append(
      sourceLine,
      h(
        "div",
        { class: "actions" },
        search,
        rescanButton,
        csvButton,
      ),
      actionError,
      pins.message,
      rowsBox,
    );

    if (universe === "nifty500") {
      body.append(
        rankingSection,
        h(
          "section",
          null,
          h("h2", null, "List"),
          notice(
            "",
            "The Nifty 500 list comes from NSE's official file and is changed by the owner. It cannot be edited here.",
          ),
          h("p", { class: "small muted" }, `${symbols.length} symbols in the Nifty 500 list.`),
        ),
      );
      return;
    }

    const manageSection = disclosure("Manage list");
    const addInput = h("input", {
      id: "add-symbol",
      name: "symbol",
      type: "text",
      autocomplete: "off",
      value: "",
    });
    const addButton = h("button", { class: "btn", type: "submit" }, "Add");
    const addError = h("p", { class: "error", role: "alert" });
    const addStatus = h("p", { class: "small", role: "status" });
    const addForm = h(
      "form",
      { novalidate: true },
      h(
        "div",
        { class: "field" },
        h("label", { for: "add-symbol" }, "Add a symbol"),
        addInput,
        h("p", { class: "small muted" }, "For example TCS. The NSE ending .NS is added for you."),
      ),
      h("div", { class: "actions" }, addButton, addStatus),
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
        const remove = h("button", { class: "btn secondary", type: "button", "aria-label": `Remove ${row.symbol}` }, "Remove");
        let confirming = false;
        const rowError = h("p", { class: "error", role: "alert" });

        on(remove, "click", () => {
          if (!confirming) {
            confirming = true;
            remove.textContent = "Confirm remove";
            remove.setAttribute("aria-label", `Confirm remove ${row.symbol}`);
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
              addStatus.textContent = `${row.symbol} removed.`;
              invalidateCache("watchlist:nifty50");
              paintManage();
            })
            .catch(() => {
              rowError.textContent = "Could not remove that symbol.";
              remove.disabled = false;
              remove.textContent = "Confirm remove";
            });
        });

        // Moving away cancels, so a later stray click cannot delete the row.
        on(remove, "blur", () => {
          if (!confirming || remove.disabled) return;
          confirming = false;
          remove.textContent = "Remove";
          remove.setAttribute("aria-label", `Remove ${row.symbol}`);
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

    on(addForm, "submit", (event) => {
      event.preventDefault();
      addError.textContent = "";
      addStatus.textContent = "";
      const typed = addInput.value.trim().toUpperCase();
      if (!typed) {
        addError.textContent = "Enter a symbol.";
        addInput.focus();
        return;
      }
      // Same rule as the Check page: a plain ticker is an NSE stock.
      const value = /[.^]/.test(typed) ? typed : `${typed}.NS`;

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
          addStatus.textContent = `${value} added.`;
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
