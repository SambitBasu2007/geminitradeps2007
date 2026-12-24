import type { SupabaseClient } from "@supabase/supabase-js";
import { clear, h, on } from "../dom.js";
import { pageHeading } from "../ui.js";

function field(id: string, labelText: string, input: HTMLElement): HTMLElement {
  return h(
    "div",
    { class: "field" },
    h("label", { for: id }, labelText),
    input,
  );
}

/** Sign-in screen. There is deliberately no sign-up link. */
export function renderLogin(main: HTMLElement, client: SupabaseClient): void {
  const email = h("input", {
    id: "email",
    name: "email",
    type: "email",
    autocomplete: "email",
    required: true,
    value: "",
  });
  const password = h("input", {
    id: "password",
    name: "password",
    type: "password",
    autocomplete: "current-password",
    required: true,
    value: "",
  });
  const button = h("button", { class: "btn", type: "submit" }, "Sign in");
  const message = h("p", { class: "error", role: "alert" });

  const form = h(
    "form",
    { novalidate: true },
    field("email", "Email", email),
    field("password", "Password", password),
    h("div", { class: "actions" }, button),
    message,
  );

  on(form, "submit", (event) => {
    event.preventDefault();
    if (button.disabled) return;

    const emailValue = email.value.trim();
    const passwordValue = password.value;
    message.textContent = "";

    if (!emailValue || !passwordValue) {
      message.textContent = "Enter your email and password.";
      return;
    }

    button.disabled = true;
    button.textContent = "Working…";
    client.auth
      .signInWithPassword({ email: emailValue, password: passwordValue })
      .then(({ error }) => {
        if (error) message.textContent = error.message;
      })
      .catch(() => {
        message.textContent = "Could not sign in. Try again.";
      })
      .finally(() => {
        button.disabled = false;
        button.textContent = "Sign in";
      });
  });

  clear(main);
  main.append(pageHeading("Sign in", "Access is by invitation only."), form);
}
