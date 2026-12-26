import {
  alternateComposerDispatchAction,
  type ActiveTurnComposerAction,
} from "@t3tools/client-runtime/state/composer-dispatch";
import { mSource, msg, type Msg } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";

import type { FollowUpBehavior } from "../../lib/followUpBehavior";

export interface ComposerSendPresentation {
  readonly label: string;
  readonly icon:
    | "arrow.up"
    | "tray.and.arrow.up"
    | "checkmark"
    | "list.number"
    | "arrow.turn.left.up";
  readonly action: ActiveTurnComposerAction | null;
  readonly alternate: ActiveTurnComposerAction | null;
  /** The ways to send into the running turn, the one a plain send takes first. */
  readonly choices: ReadonlyArray<ActiveTurnComposerAction>;
}

const ACTION_LABEL: Record<ActiveTurnComposerAction, string | Msg> = {
  queue: msg({ context: "verb, sends the message after the current turn" })`Queue`,
  steer: msg({ context: "verb, sends the message into the running turn" })`Steer`,
  restart: msg({ context: "verb, restarts the turn with the message" })`Restart`,
};

export function resolveComposerSendPresentation(
  input: {
    readonly editingQueuedMessage: boolean;
    readonly running: boolean;
    readonly canSteer: boolean;
    readonly followUpBehavior: FollowUpBehavior;
    readonly deliveryDeferred: boolean;
    /** Offers restarting the turn with the message. */
    readonly canRestart?: boolean;
    /** What the user picked for this one message. */
    readonly chosen?: ActiveTurnComposerAction | null;
  },
  resolve: MessageResolver = mSource,
): ComposerSendPresentation {
  if (input.editingQueuedMessage) {
    return {
      label: resolve(msg("Update queued message")),
      icon: "checkmark",
      action: null,
      alternate: null,
      choices: [],
    };
  }
  if (!input.running) {
    return {
      label: input.deliveryDeferred
        ? resolve(ACTION_LABEL.queue)
        : resolve(msg({ context: "verb, sends the message" })`Send`),
      icon: input.deliveryDeferred ? "tray.and.arrow.up" : "arrow.up",
      action: null,
      alternate: null,
      choices: [],
    };
  }
  const usual: ActiveTurnComposerAction = input.canSteer ? input.followUpBehavior : "queue";
  const choices: ReadonlyArray<ActiveTurnComposerAction> = input.canSteer
    ? [
        usual,
        alternateComposerDispatchAction(usual),
        ...(input.canRestart === true ? (["restart"] as const) : []),
      ]
    : [usual];
  const action = choices.find((choice) => choice === input.chosen) ?? usual;
  return {
    label: resolve(ACTION_LABEL[action]),
    icon: action === "queue" ? "list.number" : "arrow.turn.left.up",
    action,
    alternate: input.canSteer ? alternateComposerDispatchAction(action) : null,
    choices,
  };
}
