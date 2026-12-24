import type { ReactNode } from "react";

import { toastManager } from "~/components/ui/toast";

/** Long enough to notice a mistaken click and reach the button. */
const UNDO_TOAST_MS = 10_000;

/** Reports a finished action and offers to take it back with one click. */
export function showUndoToast(options: {
  readonly title: ReactNode;
  readonly description?: ReactNode;
  readonly undoLabel: ReactNode;
  readonly onUndo: () => void;
}) {
  const id = toastManager.add({
    type: "success",
    title: options.title,
    ...(options.description === undefined ? {} : { description: options.description }),
    timeout: UNDO_TOAST_MS,
    actionProps: {
      children: options.undoLabel,
      onClick: () => {
        toastManager.close(id);
        options.onUndo();
      },
    },
  });
}
