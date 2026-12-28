import {
  alternateComposerDispatchAction,
  type ActiveTurnComposerAction,
} from "@t3tools/client-runtime/state/composer-dispatch";
import type { RunId } from "@t3tools/contracts/baseSchemas";
import { isSlashCommand } from "@t3tools/shared/composerTrigger";
import { mSource, msg, type Msg } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";

import type { FollowUpBehavior } from "../../lib/followUpBehavior";

/** What a running turn does with a new message, as the server decides it. */
export interface RunningTurnTakes {
  readonly runId: RunId;
  readonly live: "nothing" | "words" | "anything";
  readonly liveStopsTools: boolean;
  readonly restart: boolean;
}

type Message = Parameters<typeof isSlashCommand>[0];

/** The ways a message can go, the usual one first. A command always waits for its own turn. */
function waysInto(
  turn: RunningTurnTakes | null,
  message: Message,
  preferred: FollowUpBehavior,
): ReadonlyArray<ActiveTurnComposerAction> {
  const live =
    turn !== null &&
    (turn.live === "anything" || (turn.live === "words" && message.attachments.length === 0)) &&
    !isSlashCommand(message);
  const usual = live && !turn.liveStopsTools ? preferred : "queue";
  return [
    usual,
    ...(live ? [alternateComposerDispatchAction(usual)] : []),
    ...(turn?.restart === true ? (["restart"] as const) : []),
  ];
}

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
    /** On phones, which say how each message goes. The turn is null while it takes none. */
    readonly into?: { readonly turn: RunningTurnTakes | null; readonly message: Message };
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
  const choices: ReadonlyArray<ActiveTurnComposerAction> =
    input.into !== undefined
      ? waysInto(input.into.turn, input.into.message, input.followUpBehavior)
      : input.canSteer
        ? [usual, alternateComposerDispatchAction(usual)]
        : [usual];
  const action = choices.find((choice) => choice === input.chosen) ?? choices[0] ?? usual;
  const alternate = alternateComposerDispatchAction(action);
  return {
    label: resolve(ACTION_LABEL[action]),
    icon: action === "queue" ? "list.number" : "arrow.turn.left.up",
    action,
    alternate: choices.includes(alternate) ? alternate : null,
    choices,
  };
}

/** What speaking into a message box adds to it: a recording, its words, or nothing at all. */
type VoiceWay = "audio" | "words" | "none" | /** The user has not chosen yet. */ "ask";

export const DOUBLE_TAP_MS = 600;

export interface TapGuardState {
  readonly token: string | boolean;
  readonly armed: boolean;
  readonly expired: boolean;
}

/**
 * Transitions the double-tap guard state. Disables immediately when `enabled` turns false
 * (for example, unfolding a foldable) so returning to phone layout never re-arms a stale window.
 */
export function nextTapGuardState(
  current: TapGuardState,
  input: {
    readonly enabled: boolean;
    readonly token: string | boolean;
    readonly resetWhenFalse: boolean;
  },
): TapGuardState {
  if (!input.enabled) {
    return current.token !== input.token || current.armed || !current.expired
      ? { token: input.token, armed: false, expired: true }
      : current;
  }
  if (input.token !== current.token) {
    const armed = !input.resetWhenFalse || input.token === true;
    return { token: input.token, armed, expired: !armed };
  }
  return current;
}

export function remainingDoubleTapMs(
  shownAt: number,
  now: number,
  windowMs: number = DOUBLE_TAP_MS,
): number {
  if (shownAt <= 0) return 0;
  return Math.max(0, windowMs - (now - shownAt));
}

export function voiceWay(input: {
  readonly acceptsAudio: boolean;
  /** Undefined until the user chose. */
  readonly rawAudio: boolean | undefined;
  /** What the box answers refuses files. */
  readonly wordsOnly: boolean;
  readonly transcribes: boolean;
}): VoiceWay {
  if (!input.acceptsAudio || input.rawAudio === false) return "words";
  if (!input.wordsOnly) return input.rawAudio ? "audio" : "ask";
  return input.rawAudio && !input.transcribes ? "none" : "words";
}
