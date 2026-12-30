import type { SupabaseClient } from "@supabase/supabase-js";
import {
  changePassword,
  passwordProblem,
  PASSWORD_CHANGED,
  PASSWORD_MISMATCH,
  PASSWORD_TOO_SHORT,
  signOutEverywhere,
  SIGNED_OUT_EVERYWHERE,
} from "../account.js";
import {
  apiFetch,
  type AdminSettingsResponse,
  type AppSettings,
  type StatusResponse,
} from "../api.js";
import {
  applyDisplay,
  loadDisplay,
  saveDisplay,
  type TextSize,
  type Theme,
} from "../display.js";
import { invalidateCache } from "../cache.js";
import { clear, h, on } from "../dom.js";
import { dateLabel } from "../fmt.js";
import { errorBox, facts, loading, notice, pageHeading, statusText, tabs } from "../ui.js";
import {
  DEFAULT_SETTINGS,
  errorMessage,
  getSettings,
  type SettingsRow,
} from "../data.js";

interface AccountUser {
  id: string;
  email: string | null;
}

function numberField(
  id: string,
  labelText: string,
  explanation: string,
  value: number,
  minimum = 1,
): { field: HTMLElement; input: HTMLInputElement; error: HTMLElement } {
  const input = h("input", {
    id,
    name: id,
    type: "number",
    min: String(minimum),
    step: "any",
    inputmode: "decimal",
    value: String(value),
  });
  const error = h("p", { class: "error", role: "alert" });
  const field = h(
    "div",
    { class: "field" },
    h("label", { for: id }, labelText),
    input,
    h("p", { class: "small muted" }, explanation),
    error,
  );
  return { field, input, error };
}

type NumberField = ReturnType<typeof numberField>;

/** The typed number; an empty box is NaN, never zero. */
function numberValue(input: HTMLInputElement): number {
  return input.value.trim() === "" ? Number.NaN : Number(input.value);
}

/** Mark the fields that carry an error and move focus to the first one. */
function showInvalid(fields: NumberField[]): void {
  let first: HTMLInputElement | null = null;
  for (const { input, error } of fields) {
    if (error.textContent) {
      input.setAttribute("aria-invalid", "true");
      first ??= input;
    } else {
      input.removeAttribute("aria-invalid");
    }
  }
  first?.focus();
}

/** Account amounts, app status and sign out. */
export function renderSettings(main: HTMLElement, client: SupabaseClient, user: AccountUser): void {
  clear(main);
  main.append(pageHeading("Settings", "Your account amounts and the app's status."));

  const body = h("div");
  main.append(body);
  body.append(loading());

  const load = async (): Promise<void> => {
    clear(body);
    body.append(loading());
    try {
      const [settings, status] = await Promise.all([
        getSettings(client, user.id),
        apiFetch<StatusResponse>("/api/status"),
      ]);
      const admin = status.isAdmin
        ? await apiFetch<AdminSettingsResponse>("/api/admin-settings").catch(() => null)
        : null;
      draw(settings ?? DEFAULT_SETTINGS, status, admin?.settings ?? status.appSettings);
    } catch (error) {
      clear(body);
      body.append(errorBox(errorMessage(error), () => void load()));
    }
  };

  const draw = (
    settings: SettingsRow,
    status: StatusResponse,
    appSettings: AppSettings,
  ): void => {
    clear(body);

    const budget = numberField("budget", "Budget", "Total money set aside for trading.", settings.budget);
    const maxLoss = numberField(
      "max_loss_per_trade",
      "Max loss per trade",
      "Most you will risk on one trade.",
      settings.max_loss_per_trade,
    );
    const daily = numberField(
      "max_daily_loss",
      "Max loss per day",
      "Most you will risk in a day.",
      settings.max_daily_loss,
    );
    const maxOrder = numberField(
      "max_order",
      "Max order value",
      "Largest single order you will place.",
      settings.max_order,
    );

    const saveButton = h("button", { class: "btn", type: "submit" }, "Save");
    const saved = h("p", { class: "small", "aria-live": "polite" });
    const form = h(
      "form",
      { novalidate: true },
      budget.field,
      maxLoss.field,
      daily.field,
      maxOrder.field,
      h(
        "p",
        { class: "small muted" },
        "Max loss per day blocks new paper trades once stopped-out trades reach it. It does not affect checks.",
      ),
      h("div", { class: "actions" }, saveButton, saved),
    );

    on(form, "submit", (event) => {
      event.preventDefault();
      if (saveButton.disabled) return;

      for (const field of [budget, maxLoss, daily, maxOrder]) field.error.textContent = "";
      saved.textContent = "";

      type AmountKey =
        | "budget"
        | "max_loss_per_trade"
        | "max_daily_loss"
        | "max_order";
      const values: Record<AmountKey, number> = {
        budget: numberValue(budget.input),
        max_loss_per_trade: numberValue(maxLoss.input),
        max_daily_loss: numberValue(daily.input),
        max_order: numberValue(maxOrder.input),
      };

      const checks: Array<[AmountKey, string]> = [
        ["budget", "Enter a positive budget."],
        ["max_loss_per_trade", "Enter a positive amount."],
        ["max_daily_loss", "Enter a positive amount."],
        ["max_order", "Enter a positive amount."],
      ];

      let valid = true;
      for (const [key, message] of checks) {
        if (!Number.isFinite(values[key]) || values[key] <= 0) {
          const field =
            key === "budget"
              ? budget
              : key === "max_loss_per_trade"
                ? maxLoss
                : key === "max_daily_loss"
                  ? daily
                  : maxOrder;
          field.error.textContent = message;
          valid = false;
        }
      }

      if (Number.isFinite(values.max_loss_per_trade) && values.max_loss_per_trade > values.budget) {
        maxLoss.error.textContent = "Max loss per trade must not exceed the budget.";
        valid = false;
      }
      if (Number.isFinite(values.max_order) && values.max_order > values.budget) {
        maxOrder.error.textContent = "Max order value must not exceed the budget.";
        valid = false;
      }
      showInvalid([budget, maxLoss, daily, maxOrder]);
      if (!valid) return;

      saveButton.disabled = true;
      saveButton.textContent = "Working…";
      void Promise.resolve(
        client.from("settings").upsert({ user_id: user.id, ...values }, { onConflict: "user_id" }),
      )
        .then(({ error }) => {
          if (error) {
            saved.textContent = `Could not save: ${error.message}`;
            return;
          }
          invalidateCache(`settings:${user.id}`);
          saved.textContent = "Saved.";
        })
        .catch(() => {
          saved.textContent = "Could not save your settings.";
        })
        .finally(() => {
          saveButton.disabled = false;
          saveButton.textContent = "Save";
        });
    });

    const stopSelect = h("select", { id: "default_stop", name: "default_stop" });
    for (const [value, label] of [
      ["or-mid", "Opening-range midpoint"],
      ["or-low", "Opening-range low"],
    ] as const) {
      stopSelect.append(h("option", { value }, label));
    }
    stopSelect.value = settings.default_stop;

    const targetSelect = h("select", { id: "default_target", name: "default_target" });
    for (const value of [1, 1.5, 2]) {
      targetSelect.append(h("option", { value: String(value) }, `${value}R`));
    }
    targetSelect.value = String(settings.default_target);

    const replaySelect = h("select", { id: "default_replays", name: "default_replays" });
    for (const [value, label] of [
      ["1000", "1,000"],
      ["5000", "5,000"],
      ["10000", "10,000"],
    ] as const) {
      replaySelect.append(h("option", { value }, label));
    }
    replaySelect.value = String(settings.default_replays);

    const cashBuffer = numberField(
      "cash_buffer_pct",
      "Cash buffer %",
      "Share of the budget kept out of a trade. 0 to 50.",
      settings.cash_buffer_pct,
      0,
    );
    const positionCap = numberField(
      "max_position_pct",
      "Max position % of budget",
      "Largest share of the budget one position may use. 10 to 100.",
      settings.max_position_pct,
      10,
    );
    const minRewardRisk = numberField(
      "min_reward_risk",
      "Minimum reward to risk",
      "A plan below this is blocked. 0.5 to 5.",
      settings.min_reward_risk,
      0.5,
    );

    const tradeSave = h("button", { class: "btn", type: "submit" }, "Save trade rules");
    const tradeSaved = h("p", { class: "small", "aria-live": "polite" });
    const tradeForm = h(
      "form",
      { novalidate: true },
      h(
        "div",
        { class: "form-row" },
        h(
          "div",
          { class: "field" },
          h("label", { for: "default_stop" }, "Default stop"),
          stopSelect,
          h("p", { class: "small muted" }, "Used as the starting stop in the Check form."),
        ),
        h(
          "div",
          { class: "field" },
          h("label", { for: "default_target" }, "Default target"),
          targetSelect,
          h("p", { class: "small muted" }, "Used as the starting target in the Check form."),
        ),
        h(
          "div",
          { class: "field" },
          h("label", { for: "default_replays" }, "Default replays"),
          replaySelect,
          h("p", { class: "small muted" }, "Used as the starting replay count."),
        ),
      ),
      h("div", { class: "form-row" }, cashBuffer.field, positionCap.field, minRewardRisk.field),
      h(
        "p",
        { class: "small muted" },
        "The Check form starts with these. Existing checks are not changed.",
      ),
      h("div", { class: "actions" }, tradeSave, tradeSaved),
    );

    on(tradeForm, "submit", (event) => {
      event.preventDefault();
      if (tradeSave.disabled) return;

      for (const field of [cashBuffer, positionCap, minRewardRisk]) field.error.textContent = "";
      tradeSaved.textContent = "";

      const cash = numberValue(cashBuffer.input);
      const position = numberValue(positionCap.input);
      const reward = numberValue(minRewardRisk.input);
      let valid = true;

      if (!Number.isFinite(cash) || cash < 0 || cash > 50) {
        cashBuffer.error.textContent = "Enter a value from 0 to 50.";
        valid = false;
      }
      if (!Number.isFinite(position) || position < 10 || position > 100) {
        positionCap.error.textContent = "Enter a value from 10 to 100.";
        valid = false;
      }
      if (!Number.isFinite(reward) || reward < 0.5 || reward > 5) {
        minRewardRisk.error.textContent = "Enter a value from 0.5 to 5.";
        valid = false;
      }
      showInvalid([cashBuffer, positionCap, minRewardRisk]);
      if (!valid) return;

      tradeSave.disabled = true;
      tradeSave.textContent = "Working…";
      void Promise.resolve(
        client.from("settings").upsert(
          {
            user_id: user.id,
            default_stop: stopSelect.value,
            default_target: Number(targetSelect.value),
            default_replays: Number(replaySelect.value),
            cash_buffer_pct: cash,
            max_position_pct: position,
            min_reward_risk: reward,
          },
          { onConflict: "user_id" },
        ),
      )
        .then(({ error }) => {
          if (error) {
            tradeSaved.textContent = `Could not save: ${error.message}`;
            return;
          }
          invalidateCache(`settings:${user.id}`);
          tradeSaved.textContent = "Saved.";
        })
        .catch(() => {
          tradeSaved.textContent = "Could not save the trade rules.";
        })
        .finally(() => {
          tradeSave.disabled = false;
          tradeSave.textContent = "Save trade rules";
        });
    });

    const statusSection = h("section", { class: "tile light" }, h("h2", null, "App status"));
    const morning = status.morning;
    const evening = status.evening;
    statusSection.append(
      facts([
        [
          "Last morning run",
          morning ? `${dateLabel(morning.run_date)} · ${statusText(morning.status)}` : "Never",
        ],
        [
          "Last evening run",
          evening ? `${dateLabel(evening.run_date)} · ${statusText(evening.status)}` : "Never",
        ],
        [
          "Last Nifty 500 morning run",
          status.morning500
            ? `${dateLabel(status.morning500.run_date)} · ${statusText(status.morning500.status)}`
            : "Never",
        ],
        [
          "Last Nifty 500 evening run",
          status.evening500
            ? `${dateLabel(status.evening500.run_date)} · ${statusText(status.evening500.status)}`
            : "Never",
        ],
        ["Gemini", status.geminiConfigured ? "Configured" : "Not configured"],
        ["Retention", `${status.retentionDays} days`],
        ["Checks per day", String(status.limits.check)],
        ["Explains per day", String(status.limits.explain)],
        ["Rescans per day", String(status.limits.rescan)],
      ]),
    );
    if (!status.holidaysConfigured) {
      statusSection.append(
        notice("warn", "The holiday list is empty or out of date. Reports will run on market holidays."),
      );
    }

    const newPassword = h("input", {
      id: "new-password",
      name: "new-password",
      type: "password",
      autocomplete: "new-password",
      required: true,
      value: "",
    });
    const confirmPassword = h("input", {
      id: "confirm-password",
      name: "confirm-password",
      type: "password",
      autocomplete: "new-password",
      required: true,
      value: "",
    });
    const newError = h("p", { class: "error", role: "alert" });
    const confirmError = h("p", { class: "error", role: "alert" });
    const passwordSaved = h("p", { class: "small", "aria-live": "polite" });
    const passwordButton = h("button", { class: "btn", type: "submit" }, "Change password");

    const passwordForm = h(
      "form",
      { class: "plain", novalidate: true },
      h(
        "div",
        { class: "field" },
        h("label", { for: "new-password" }, "New password"),
        newPassword,
        h("p", { class: "small muted" }, "At least 12 characters."),
        newError,
      ),
      h(
        "div",
        { class: "field" },
        h("label", { for: "confirm-password" }, "Confirm new password"),
        confirmPassword,
        confirmError,
      ),
      h("div", { class: "actions" }, passwordButton, passwordSaved),
    );

    on(passwordForm, "submit", (event) => {
      event.preventDefault();
      if (passwordButton.disabled) return;

      newError.textContent = "";
      confirmError.textContent = "";
      passwordSaved.textContent = "";

      const problem = passwordProblem(newPassword.value, confirmPassword.value);
      if (problem === PASSWORD_TOO_SHORT) {
        newError.textContent = problem;
        return;
      }
      if (problem === PASSWORD_MISMATCH) {
        confirmError.textContent = problem;
        return;
      }

      passwordButton.disabled = true;
      passwordButton.textContent = "Working…";
      void changePassword(client, newPassword.value, confirmPassword.value)
        .then((message) => {
          if (message === PASSWORD_CHANGED) {
            passwordSaved.textContent = message;
            newPassword.value = "";
            confirmPassword.value = "";
          } else {
            confirmError.textContent = message;
          }
        })
        .catch(() => {
          confirmError.textContent = "Could not change the password.";
        })
        .finally(() => {
          passwordButton.disabled = false;
          passwordButton.textContent = "Change password";
        });
    });

    const currentDisplay = loadDisplay();
    const themeSelect = h("select", { id: "display-theme", name: "display-theme" });
    for (const [value, label] of [
      ["auto", "Auto"],
      ["light", "Light"],
      ["dark", "Dark"],
    ] as const) {
      themeSelect.append(h("option", { value }, label));
    }
    themeSelect.value = currentDisplay.theme;

    const sizeSelect = h("select", { id: "display-size", name: "display-size" });
    for (const [value, label] of [
      ["normal", "Normal"],
      ["large", "Large"],
    ] as const) {
      sizeSelect.append(h("option", { value }, label));
    }
    sizeSelect.value = currentDisplay.size;

    const displayMessage = h("p", { class: "small", "aria-live": "polite" });
    const saveDisplayChoice = (): void => {
      const choice = {
        theme: themeSelect.value as Theme,
        size: sizeSelect.value as TextSize,
      };
      applyDisplay(document.documentElement, choice);
      displayMessage.textContent = saveDisplay(choice)
        ? "Saved."
        : "Could not save the display settings.";
    };
    on(themeSelect, "change", saveDisplayChoice);
    on(sizeSelect, "change", saveDisplayChoice);

    const displaySection = h(
      "section",
      { class: "tile light" },
      h("h2", null, "Display"),
      h(
        "div",
        { class: "form-row" },
        h(
          "div",
          { class: "field" },
          h("label", { for: "display-theme" }, "Theme"),
          themeSelect,
        ),
        h(
          "div",
          { class: "field" },
          h("label", { for: "display-size" }, "Text size"),
          sizeSelect,
        ),
      ),
      h(
        "p",
        { class: "small muted" },
        "Auto follows your device. The choice is saved in this browser.",
      ),
      displayMessage,
    );

    let ownerSection: HTMLElement | null = null;
    if (status.isAdmin) {
      const aiSelect = h("select", { id: "owner-ai", name: "owner-ai" });
      aiSelect.append(
        h("option", { value: "true" }, "On"),
        h("option", { value: "false" }, "Off"),
      );
      aiSelect.value = String(appSettings.aiEnabled);

      const retention = numberField(
        "owner-retention",
        "Retention days",
        "Reports, checks and usage to keep. 3 to 60.",
        appSettings.retentionDays,
        3,
      );
      const topN = numberField(
        "owner-top",
        "Top N",
        "Top stocks shown and sent to Gemini. 3 to 10.",
        appSettings.topN,
        3,
      );
      const nextN = numberField(
        "owner-next",
        "Next N",
        "Contenders shown and sent to Gemini. 5 to 30.",
        appSettings.nextN,
        5,
      );
      const highlight = numberField(
        "owner-highlight",
        "Highlight score",
        "Cards below this are marked. 0 to 100.",
        appSettings.minScoreHighlight,
        0,
      );
      const explains = numberField(
        "owner-explains",
        "Explains per day",
        "Daily Gemini explanations per user. 0 to 30.",
        appSettings.explainLimitPerDay,
        0,
      );
      const run500 = h("select", { id: "owner-run-500", name: "owner-run-500" });
      run500.append(
        h("option", { value: "true" }, "Yes"),
        h("option", { value: "false" }, "No"),
      );
      run500.value = String(status.universeSettings.nifty500Enabled);
      const candidates500 = numberField(
        "owner-500-candidates",
        "Nifty 500 candidates to check in full (40 to 150)",
        "Higher is more thorough and slower.",
        status.universeSettings.nifty500Candidates,
        40,
      );
      const minTraded500 = numberField(
        "owner-500-min-traded",
        "Minimum last-session traded value for Nifty 500 candidates (rupees)",
        "Filters out thinly traded stocks.",
        status.universeSettings.nifty500MinTradedValue,
        0,
      );

      const ownerSave = h("button", { class: "btn", type: "submit" }, "Save owner controls");
      const ownerMessage = h("p", { class: "small", "aria-live": "polite" });
      const ownerForm = h(
        "form",
        { novalidate: true },
        h(
          "div",
          { class: "form-row" },
          h(
            "div",
            { class: "field" },
            h("label", { for: "owner-ai" }, "AI outlook"),
            aiSelect,
            h("p", { class: "small muted" }, "Off skips every Gemini call."),
          ),
          retention.field,
          topN.field,
          nextN.field,
        ),
        h("div", { class: "form-row" }, highlight.field, explains.field),
        h(
          "div",
          { class: "form-row" },
          h(
            "div",
            { class: "field" },
            h("label", { for: "owner-run-500" }, "Run Nifty 500 reports"),
            run500,
          ),
          candidates500.field,
          minTraded500.field,
        ),
        h("div", { class: "actions" }, ownerSave, ownerMessage),
      );

      on(ownerForm, "submit", (event) => {
        event.preventDefault();
        if (ownerSave.disabled) return;

        for (const field of [
          retention,
          topN,
          nextN,
          highlight,
          explains,
          candidates500,
          minTraded500,
        ]) {
          field.error.textContent = "";
        }
        ownerMessage.textContent = "";

        const values = {
          aiEnabled: aiSelect.value === "true",
          retentionDays: numberValue(retention.input),
          topN: numberValue(topN.input),
          nextN: numberValue(nextN.input),
          minScoreHighlight: numberValue(highlight.input),
          explainLimitPerDay: numberValue(explains.input),
          nifty500Enabled: run500.value === "true",
          nifty500Candidates: numberValue(candidates500.input),
          nifty500MinTradedValue: numberValue(minTraded500.input),
        };

        const limits: Array<[number, number, number, string, string]> = [
          [values.retentionDays, 3, 60, "3 to 60", "owner-retention"],
          [values.topN, 3, 10, "3 to 10", "owner-top"],
          [values.nextN, 5, 30, "5 to 30", "owner-next"],
          [values.minScoreHighlight, 0, 100, "0 to 100", "owner-highlight"],
          [values.explainLimitPerDay, 0, 30, "0 to 30", "owner-explains"],
          [values.nifty500Candidates, 40, 150, "40 to 150", "owner-500-candidates"],
          [
            values.nifty500MinTradedValue,
            0,
            Number.MAX_SAFE_INTEGER,
            "0 upwards",
            "owner-500-min-traded",
          ],
        ];
        const byId = new Map<string, ReturnType<typeof numberField>>([
          ["owner-retention", retention],
          ["owner-top", topN],
          ["owner-next", nextN],
          ["owner-highlight", highlight],
          ["owner-explains", explains],
          ["owner-500-candidates", candidates500],
          ["owner-500-min-traded", minTraded500],
        ]);

        let valid = true;
        for (const [value, minimum, maximum, message, id] of limits) {
          if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
            byId.get(id)!.error.textContent = `Enter a whole number from ${message}.`;
            valid = false;
          }
        }
        showInvalid([...byId.values()]);
        if (!valid) return;

        ownerSave.disabled = true;
        ownerSave.textContent = "Working…";
        void apiFetch<AdminSettingsResponse>("/api/admin-settings", {
          method: "PUT",
          body: JSON.stringify(values),
        })
          .then(() => {
            invalidateCache("api:status:");
            ownerMessage.textContent = "Saved. Changes apply from the next run.";
          })
          .catch((error: unknown) => {
            ownerMessage.textContent = errorMessage(error);
          })
          .finally(() => {
            ownerSave.disabled = false;
            ownerSave.textContent = "Save owner controls";
          });
      });

      ownerSection = h(
        "section",
        { class: "tile light" },
        h("h2", null, "Owner controls"),
        h(
          "p",
          { class: "small muted" },
          "App-wide settings. Only ADMIN_EMAILS accounts can change these.",
        ),
        ownerForm,
      );
    }

    const signOut = h("button", { class: "btn secondary", type: "button" }, "Sign out");
    on(signOut, "click", () => {
      signOut.disabled = true;
      signOut.textContent = "Working…";
      accountMessage.textContent = "";
      const failed = (): void => {
        accountMessage.textContent = "Could not sign out. Try again.";
        signOut.disabled = false;
        signOut.textContent = "Sign out";
      };
      void client.auth
        .signOut()
        .then(({ error }) => {
          if (error) failed();
        })
        .catch(failed);
    });

    const accountMessage = h("p", { class: "small", "aria-live": "polite" });
    const signOutAll = h(
      "button",
      { class: "btn secondary", type: "button" },
      "Sign out on all devices",
    );
    on(signOutAll, "click", () => {
      signOutAll.disabled = true;
      signOutAll.textContent = "Working…";
      accountMessage.textContent = "";
      void signOutEverywhere(client)
        .then((message) => {
          if (message === SIGNED_OUT_EVERYWHERE) return;
          accountMessage.textContent = message;
          signOutAll.disabled = false;
          signOutAll.textContent = "Sign out on all devices";
        })
        .catch(() => {
          accountMessage.textContent = "Could not sign out everywhere.";
          signOutAll.disabled = false;
          signOutAll.textContent = "Sign out on all devices";
        });
    });

    const accountSection = h(
      "section",
      { class: "tile light" },
      h("h2", null, "Account"),
      h("p", null, user.email ?? "No email on this account."),
      h("h3", null, "Change password"),
      passwordForm,
      h("div", { class: "actions" }, signOut, signOutAll, accountMessage),
    );

    const groups: Record<string, HTMLElement[]> = {
      trading: [
        h("section", { class: "tile light" }, h("h2", null, "Account amounts (rupees)"), form),
        h("section", { class: "tile light" }, h("h2", null, "Trade rules"), tradeForm),
      ],
      account: [displaySection, accountSection],
      app: ownerSection ? [statusSection, ownerSection] : [statusSection],
    };
    const show = (id: string): void => {
      for (const [key, sections] of Object.entries(groups)) {
        for (const section of sections) section.hidden = key !== id;
      }
    };
    body.append(
      tabs(
        [
          { id: "trading", label: "Trading" },
          { id: "account", label: "Display and account" },
          { id: "app", label: "App" },
        ],
        "trading",
        show,
      ),
      ...Object.values(groups).flat(),
    );
    show("trading");
  };

  void load();
}
