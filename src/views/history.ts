import type { SupabaseClient } from "@supabase/supabase-js";
import type { Universe } from "../../shared/types.js";
import { istDate } from "../../lib/time.js";
import { apiFetch, type StatusResponse } from "../api.js";
import { checksCsv, downloadCsv } from "../csv.js";
import { clear, h, on } from "../dom.js";
import { dateLabel, shortSymbol } from "../fmt.js";
import { scopedHash } from "../router.js";
import {
  errorBox,
  label,
  loading,
  pageHeading,
  pageHeadingWithScope,
  scopeTabs,
  statusLabel,
  tabs,
} from "../ui.js";
import {
  errorMessage,
  getCheck,
  getChecks,
  getRecentReports,
  type CheckRow,
  type ReportRow,
} from "../data.js";
import { aiTextBox, checkResultSection, savedCheckWhen } from "./checkResult.js";

function reportRow(kind: "Morning" | "Evening", report: ReportRow | undefined): HTMLElement {
  if (!report) {
    return h(
      "div",
      { class: "row" },
      h("div", { class: "row-main" }, h("strong", null, kind), h("span", { class: "muted" }, "No report")),
    );
  }

  const top = report.ranking?.all.slice(0, 3).map((row) => shortSymbol(row.symbol)) ?? [];
  return h(
    "div",
    { class: "row" },
    h(
      "div",
      { class: "row-main" },
      h("strong", null, kind),
      statusLabel(report),
      h("span", { class: "small muted" }, top.length > 0 ? top.join(", ") : "No picks"),
      h(
        "a",
        {
          href: `#/history/${report.id}${report.universe === "nifty500" ? "?u=nifty500" : ""}`,
        },
        "Open",
      ),
    ),
    report.note ? h("p", { class: "small muted" }, report.note) : null,
  );
}

function reportsPanel(reports: ReportRow[]): HTMLElement {
  const panel = h("div", { class: "tile light" });
  if (reports.length === 0) {
    panel.append(h("p", { class: "muted" }, "No reports in this period."));
    return panel;
  }

  const groups = new Map<string, ReportRow[]>();
  for (const report of reports) {
    const list = groups.get(report.run_date);
    if (list) list.push(report);
    else groups.set(report.run_date, [report]);
  }

  for (const date of [...groups.keys()].sort((a, b) => (a < b ? 1 : a > b ? -1 : 0))) {
    const rows = groups.get(date) ?? [];
    panel.append(h("h2", null, dateLabel(date)));
    panel.append(reportRow("Morning", rows.find((row) => row.kind === "morning")));
    panel.append(reportRow("Evening", rows.find((row) => row.kind === "evening")));
  }
  return panel;
}

function checkRow(check: CheckRow, universe: Universe): HTMLElement {
  const risk = check.result.risk;
  return h(
    "div",
    { class: "row" },
    h(
      "div",
      { class: "row-main" },
      h("strong", null, shortSymbol(check.symbol)),
      h("span", { class: "small muted" }, savedCheckWhen(check.created_at)),
      risk ? (risk.pass ? label("pass", "PASS") : label("block", "BLOCK")) : h("span", { class: "muted" }, "No verdict"),
      h("span", { class: "small" }, check.result.replay?.verdict ?? "No replay"),
      h(
        "a",
        {
          href: `#/history/check/${check.id}${universe === "nifty500" ? "?u=nifty500" : ""}`,
        },
        "Open",
      ),
    ),
  );
}

function checksPanel(checks: CheckRow[], universe: Universe): HTMLElement {
  const panel = h("div", { class: "tile light" });
  if (checks.length === 0) {
    panel.append(
      h("p", { class: "muted" }, "No saved checks yet. ", h("a", { href: "#/check" }, "Run a check"), "."),
    );
    return panel;
  }

  const csvButton = h("button", { class: "btn secondary", type: "button" }, "Download CSV");
  const csvError = h("p", { class: "error", role: "alert" });
  on(csvButton, "click", () => {
    csvError.textContent = "";
    try {
      downloadCsv(`checks-${istDate(Date.now())}.csv`, checksCsv(checks));
    } catch {
      csvError.textContent = "Could not build the CSV file.";
    }
  });
  panel.append(h("div", { class: "actions" }, csvButton), csvError);

  for (const check of checks) panel.append(checkRow(check, universe));
  return panel;
}

/** History with Reports and My checks tabs. */
export function renderHistory(
  main: HTMLElement,
  client: SupabaseClient,
  userId: string,
  universe: Universe = "nifty50",
): void {
  clear(main);
  const heading = pageHeadingWithScope(
    "History",
    "Saved reports and checks. Older data is deleted automatically.",
    scopeTabs(universe, (next) => {
      window.location.hash = scopedHash("history", next);
    }),
  );
  main.append(heading);

  const body = h("div");
  main.append(body);
  body.append(loading());

  const load = async (): Promise<void> => {
    clear(body);
    body.append(loading());
    try {
      const [reports, checks, status] = await Promise.all([
        getRecentReports(client, 200, universe),
        getChecks(client, userId, 100),
        apiFetch<StatusResponse>("/api/status"),
      ]);
      draw(reports, checks, status.retentionDays);
    } catch (error) {
      clear(body);
      body.append(errorBox(errorMessage(error), () => void load()));
    }
  };

  const draw = (reports: ReportRow[], checks: CheckRow[], retentionDays: number): void => {
    const lede = heading.querySelector(".lede");
    if (lede) lede.textContent = `Reports and checks from the last ${retentionDays} days. Older data is deleted automatically.`;
    clear(body);

    let active: "reports" | "checks" = "reports";
    const panel = h("div");

    const paint = (): void => {
      clear(panel);
      panel.append(active === "reports" ? reportsPanel(reports) : checksPanel(checks, universe));
    };

    body.append(
      tabs(
        [
          { id: "reports", label: "Reports" },
          { id: "checks", label: "My checks" },
        ],
        active,
        (id) => {
          active = id === "checks" ? "checks" : "reports";
          paint();
        },
      ),
      panel,
    );
    paint();
  };

  void load();
}

/** One saved check, rendered with the Check page's own result blocks. */
export function renderCheckDetail(
  main: HTMLElement,
  client: SupabaseClient,
  checkId: string,
  universe: Universe = "nifty50",
): void {
  clear(main);
  const heading = pageHeading("Stock check", "A saved check from your history.");
  main.append(
    h(
      "p",
      { class: "small back" },
      h("a", { href: `#/history${universe === "nifty500" ? "?u=nifty500" : ""}` }, "Back to history"),
    ),
    heading,
  );

  const body = h("div");
  main.append(body);
  body.append(loading());

  const load = async (): Promise<void> => {
    clear(body);
    body.append(loading());
    try {
      const check = await getCheck(client, checkId);
      if (!check) throw new Error("That saved check was not found.");
      clear(body);
      const lede = heading.querySelector(".lede");
      if (lede) lede.textContent = `Saved ${savedCheckWhen(check.created_at)}.`;
      body.append(checkResultSection(check.result));
      if (check.ai_text) body.append(aiTextBox(check.ai_text));
    } catch (error) {
      clear(body);
      body.append(errorBox(errorMessage(error), () => void load()));
    }
  };

  void load();
}
