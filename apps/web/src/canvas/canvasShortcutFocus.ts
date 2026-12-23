import { isEditableFocused } from "~/lib/editableFocus";
import { isElementOfAnyWindow } from "~/lib/ownerWindow";

const OVERLAY_SELECTOR = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]';
const INTERACTIVE_SELECTOR = `input, textarea, select, button, a, [contenteditable]:not([contenteditable="false"]), [role="button"], [role="textbox"], ${OVERLAY_SELECTOR}`;

/**
 * Whether a key press belongs to the canvas. `edit` keys (Enter, Tab, Delete…) yield to every
 * control that has its own use for them; `undo` only yields to text fields and overlays.
 * `fellBack` says that focus dropped to the document body from inside `container`.
 */
export function canvasOwnsShortcut(
  target: EventTarget | null,
  container: Element | null,
  fellBack: boolean,
  kind: "edit" | "undo",
): boolean {
  if (!container || !isElementOfAnyWindow(target)) return false;
  if (target === target.ownerDocument.body) return fellBack;
  if (!container.contains(target)) return false;
  return kind === "edit"
    ? target.closest(INTERACTIVE_SELECTOR) === null
    : !isEditableFocused(target) && target.closest(OVERLAY_SELECTOR) === null;
}
