export type Child = Node | string | number | null | undefined | false;

/**
 * Create an element. String children become text nodes, never markup. Attribute
 * values are set with setAttribute, so nothing is parsed as HTML.
 */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs?: Record<string, unknown> | null,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);

  if (attrs) {
    for (const [name, value] of Object.entries(attrs)) {
      if (value === undefined || value === null || value === false) continue;

      if (name === "class" || name === "className") {
        el.className = String(value);
      } else if (name === "value" && "value" in el) {
        (el as unknown as { value: string }).value = String(value);
      } else if (name === "checked" || name === "selected" || name === "disabled") {
        (el as unknown as Record<string, unknown>)[name] = Boolean(value);
      } else if (value === true) {
        el.setAttribute(name, "");
      } else {
        el.setAttribute(name, String(value));
      }
    }
  }

  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }

  return el;
}

/** Remove every child of an element. */
export function clear(el: Element): void {
  while (el.firstChild) el.removeChild(el.firstChild);
}

/** Add an event listener; returns a function that removes it. */
export function on(el: EventTarget, event: string, handler: EventListener): () => void {
  el.addEventListener(event, handler);
  return () => el.removeEventListener(event, handler);
}
