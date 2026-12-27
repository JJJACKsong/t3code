import { useAtomValue } from "@effect/atom-react";
import {
  homeRequest,
  type HomeActiveRequest,
  type HomeWaitingEntry,
} from "@t3tools/client-runtime/home-overview";
import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { SubagentPillSegment } from "@t3tools/client-runtime/state/thread-subagents";
import {
  childThreadInputsTitle,
  codexFeedbackNotice,
  type CodexFeedbackSubmission,
} from "@t3tools/client-runtime/state/threads";
import type { ThreadStructureVisibleTurnItem } from "@t3tools/client-runtime/state/models";
import { runningStepLabel } from "@t3tools/client-runtime/work-log/thread-feed";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ProjectRoomSnapshot, ProjectRoomSummary } from "@t3tools/contracts/room";
import { part, plural, useGT, useMessages } from "gt-react-native";
import { useMemo, type ComponentProps } from "react";

import type { ButtonProps } from "../../../components/ui/Button.types";
import { copyTextWithHaptic } from "../../../lib/copyTextWithHaptic";
import {
  setFreshSessionPending,
  useComposerDraftSettings,
} from "../../../state/use-composer-drafts";
import { useQuietVisibleTurnItemsValue } from "../../../state/use-thread-detail";
import { readAloudController } from "../../read-aloud/playback";
import {
  ReadAloudBarControls,
  useReadAloudIn,
  useReadAloudWords,
} from "../../read-aloud/ReadAloudBar";
import { alertReadAloudError } from "../../read-aloud/ReadAloudButton";
import { buildMobileRoomPillModel } from "../../rooms/roomInboxModel";
import { buildContextWindowPillModel } from "../../usage/thread-token-analytics";
import type { FloatingStatusAction, FloatingWorkingStatus } from "../floating-working-status";
import { useManagedRuntimeModeNotice } from "../ManagedRuntimeModeNotice";
import type { ThreadStatusLineModel } from "../thread-context-divider";
import { useGuestShareNotice } from "../ThreadGuestShareBar";
import { useThreadHandoffNotice } from "../ThreadHandoffCard";
import { useUsageLimitNotice } from "../UsageLimitRecoveryCard";
import { homeSendStatesAtom } from "../../home/phone/homeRequests";
import { nextAsk, threadAsksAtom } from "./askEntry";
import { ThreadHints, type ThreadHint } from "./ThreadHints";

export interface ThreadHintFacts {
  readonly thread: EnvironmentThreadShell;
  readonly threadKey: string;
  readonly threadRef: ScopedThreadRef | null;
  readonly askEntry: HomeWaitingEntry | null;
  /** The end of the conversation, where it asks, is in view. */
  readonly atEnd: boolean;
  /** Asked while the card of another request is in view, and kept off the page for as long. */
  readonly heldAsk: HomeActiveRequest | null;
  /** Scrolls to the card of a request, or to the end where it has none. */
  readonly onGoToAsk: (requestKey: string | null) => void;
  readonly canOperate: boolean;
  readonly windowsHost: boolean;
  readonly busy: boolean;
  readonly statuses: ReadonlyArray<FloatingWorkingStatus | null>;
  readonly queuedEdit: { readonly saving: boolean; readonly onCancel: () => void } | null;
  readonly creationFailed: { readonly reason: string; readonly onEditTask: () => void } | null;
  readonly error: { readonly message: string; readonly onDismiss: () => void } | null;
  readonly freshSessionAvailable: boolean;
  readonly managedMode: Omit<
    Parameters<typeof useManagedRuntimeModeNotice>[0],
    "threadKey" | "threadRuntimeMode"
  >;
  readonly feedback: ReadonlyArray<CodexFeedbackSubmission>;
  readonly onDismissFeedback: (id: CodexFeedbackSubmission["id"]) => void;
  readonly askingChildren: ReadonlyArray<EnvironmentThreadShell>;
  readonly onOpenThread: (thread: EnvironmentThreadShell) => void;
  readonly queued: { readonly count: number; readonly onOpen: () => void };
  readonly agents: { readonly segment: SubagentPillSegment | null; readonly onOpen: () => void };
  readonly backgroundWork: ThreadStatusLineModel | null;
  readonly sideChats: { readonly count: number; readonly onOpen: () => void };
  readonly context: {
    readonly window: ContextWindowSnapshot | null | undefined;
    readonly onOpen: () => void;
  };
  readonly room: {
    readonly detail: ProjectRoomSnapshot | null;
    readonly archived: ProjectRoomSummary | null;
    readonly onOpen: () => void;
  };
  readonly devices: { readonly count: number; readonly onOpen: () => void };
  readonly browsers: { readonly count: number; readonly onOpen: () => void };
}

const statusButton = (action: FloatingStatusAction): ButtonProps => action;

/** Gathers what a conversation reports from everywhere it is known. */
export function ThreadHintLine(
  props: Omit<ComponentProps<typeof ThreadHints>, "hints"> & {
    readonly facts: ThreadHintFacts;
    /** What the message box itself has to say. */
    readonly boxHints: ReadonlyArray<ThreadHint>;
  },
) {
  const { facts, boxHints, ...line } = props;
  const hints = [...useNoticeHints(facts), ...boxHints, ...useProgressHints(facts)];
  return <ThreadHints {...line} hints={[...hints, ...useSurroundingHints(facts)]} />;
}

function useStatusHint() {
  const gt = useGT();
  return (status: FloatingWorkingStatus): ThreadHint | null => {
    switch (status.kind) {
      case "connection":
        return {
          source: "connection",
          text: status.label,
          danger: true,
          actions: [{ label: gt`Reconnect`, onPress: status.onPress }],
        };
      case "stop":
        return {
          source: status.unresponsive ? "stop-ignored" : "stopping",
          text: status.label,
          danger: status.unresponsive,
          ...(status.action ? { actions: [{ ...status.action, tone: "danger" }] } : {}),
        };
      case "preparing":
        return { source: "starting", text: status.label, progressKey: status.label };
      case "goal":
        return {
          source: "goal",
          text: [status.label, status.usage].filter(Boolean).join(" · "),
          detail: status.objective,
          onOpen: status.onPress,
          actions: status.actions.map(statusButton),
        };
      case "extension":
        return { source: "extension", text: status.label, onOpen: status.onPress };
      case "child-input":
        return null;
    }
  };
}

/** What went wrong or stands in the way, and what only this one conversation was told. */
function useNoticeHints(facts: ThreadHintFacts): ReadonlyArray<ThreadHint> {
  const gt = useGT();
  const m = useMessages();
  const { creationFailed, error, queuedEdit, thread, threadKey } = facts;
  const statusHint = useStatusHint();
  const handoff = useThreadHandoffNotice(thread);
  const limit = useUsageLimitNotice(thread, thread.environmentId);
  const guest = useGuestShareNotice({
    threadRef: facts.threadRef,
    canOperateThread: facts.canOperate,
  });
  const mode = useManagedRuntimeModeNotice({
    ...facts.managedMode,
    threadKey,
    threadRuntimeMode: thread.runtimeMode,
  });
  const freshSession = useComposerDraftSettings(threadKey).freshContext === true;
  return [
    ...(queuedEdit
      ? [
          {
            source: "editing-queued" as const,
            text: gt`Editing queued message`,
            actions: [
              {
                label: gt`Cancel`,
                accessibilityLabel: gt`Cancel editing queued message`,
                disabled: queuedEdit.saving,
                onPress: queuedEdit.onCancel,
              },
            ],
          },
        ]
      : []),
    ...facts.statuses.flatMap((status) => (status && statusHint(status)) ?? []),
    ...(creationFailed
      ? [
          {
            source: "creation-failed" as const,
            text: gt`Could not start task`,
            detail: `${creationFailed.reason}\n${gt`Your prompt was kept in the project draft.`}`,
            danger: true,
            actions: [{ label: gt`Edit task`, onPress: creationFailed.onEditTask }],
          },
        ]
      : []),
    ...(error
      ? [
          {
            source: "send-failed" as const,
            text: error.message,
            danger: true,
            actions: [
              {
                label: gt`Dismiss`,
                accessibilityLabel: gt`Dismiss error`,
                onPress: error.onDismiss,
              },
            ],
          },
        ]
      : []),
    ...(handoff
      ? [
          {
            source:
              handoff.state === "failed"
                ? ("move-failed" as const)
                : handoff.state === "limited"
                  ? ("limited-move" as const)
                  : ("moving" as const),
            text: handoff.title,
            detail: handoff.detail,
            danger: handoff.state === "failed",
            actions: handoff.actions,
          },
        ]
      : []),
    ...(mode && facts.canOperate
      ? [
          {
            source: "mode-refused" as const,
            text: mode.text,
            danger: true,
            actions: mode.fix ? [mode.fix] : [],
          },
        ]
      : []),
    ...(limit
      ? [
          {
            source: limit.error ? ("usage-limit-failed" as const) : ("usage-limit" as const),
            text: limit.error ?? (limit.chatGpt ? gt`ChatGPT usage limit reached` : limit.text),
            detail: [limit.error || limit.chatGpt ? limit.text : null, limit.resumes]
              .filter(Boolean)
              .join("\n"),
            danger: true,
            actions: limit.actions.map(({ label, disabled, onPress }) => ({
              label,
              disabled,
              onPress,
            })),
          },
        ]
      : []),
    ...(freshSession && facts.freshSessionAvailable
      ? [
          {
            source: "fresh-session" as const,
            text: gt`Your next message starts a fresh session. The agent won't see earlier messages in this thread.`,
            actions: [
              {
                label: gt({ context: "keeps the running session, button" })`Keep this one`,
                accessibilityLabel: gt`Keep the current session`,
                onPress: () => setFreshSessionPending(threadKey, false),
              },
            ],
          },
        ]
      : []),
    ...facts.feedback.flatMap((submission) => {
      const notice = codexFeedbackNotice(submission, m);
      if (!notice) return [];
      const copy =
        submission.status === "sent"
          ? [
              {
                label: gt`Copy ID`,
                onPress: () =>
                  copyTextWithHaptic(submission.feedbackId, {
                    target: "Codex feedback thread ID",
                  }),
              },
            ]
          : [];
      return [
        {
          source:
            submission.status === "failed" ? ("feedback-failed" as const) : ("feedback" as const),
          key: submission.id,
          text: notice.title,
          detail: notice.description ?? null,
          danger: submission.status === "failed",
          actions:
            submission.status === "uploading"
              ? []
              : [
                  ...copy,
                  {
                    label: gt`Dismiss`,
                    accessibilityLabel: gt`Dismiss feedback notice`,
                    onPress: () => facts.onDismissFeedback(submission.id),
                  },
                ],
        },
      ];
    }),
    ...(guest ? [{ source: "guest" as const, text: guest.text, actions: [guest.stop] }] : []),
  ];
}

/** What it asks and does. */
function useProgressHints(facts: ThreadHintFacts): ReadonlyArray<ThreadHint> {
  const gt = useGT();
  const m = useMessages();
  const words = useReadAloudWords();
  const { askEntry, heldAsk, queued, thread, windowsHost } = facts;
  const open = useAtomValue(
    threadAsksAtom({ environmentId: thread.environmentId, threadId: thread.id }),
  );
  const asks = askEntry ? (open.get(askEntry.key)?.requests ?? []) : [];
  const first = nextAsk(asks, useAtomValue(homeSendStatesAtom)) ?? asks[0];
  const asking = first?.kind ?? (askEntry ? homeRequest(thread) : null);
  const asksInCards = new Set(
    asks.map((ask) => `${ask.thread.environmentId}:${ask.thread.threadId}`),
  );
  // One string, so the line is drawn again only when it has something else to say.
  const selectStep = useMemo(
    () => (rows: ReadonlyArray<ThreadStructureVisibleTurnItem>) =>
      `${rows.length}|${runningStepLabel(rows, windowsHost, m) ?? ""}`,
    [windowsHost, m],
  );
  const working = facts.busy && asking === null;
  const step = useQuietVisibleTurnItemsValue(working ? facts.threadRef : null, selectStep);
  const reading = useReadAloudIn(thread.environmentId, thread.id);
  const goThere = (requestKey: string | null) => [
    {
      label: gt({ context: "button, scrolls to what the agent asks" })`Go there`,
      onPress: () => facts.onGoToAsk(requestKey),
    },
  ];
  return [
    ...(heldAsk
      ? [
          {
            source: "asks" as const,
            text:
              heldAsk.kind === "approval"
                ? gt`Something new needs your approval`
                : gt`Something new needs your answer`,
            actions: goThere(heldAsk.key),
          },
        ]
      : asking !== null && !facts.atEnd
        ? [
            {
              source: "asks" as const,
              text:
                asking === "approval"
                  ? gt({ context: "the agent waits" })`Waiting for your approval`
                  : asking === "plan"
                    ? gt({ context: "the agent waits" })`Waiting for you to read its plan`
                    : gt({ context: "the agent waits" })`Waiting for your answer`,
              actions: goThere(first?.kind === "plan" ? null : (first?.key ?? null)),
            },
          ]
        : []),
    ...facts.askingChildren
      .filter((child) => !asksInCards.has(`${child.environmentId}:${child.id}`))
      .map((child) => ({
        source:
          child.lineage.sideChat === true ? ("side-chat-asks" as const) : ("child-asks" as const),
        key: `${child.environmentId}:${child.id}`,
        text: childThreadInputsTitle([child], m),
        detail: child.title,
        onOpen: () => facts.onOpenThread(child),
        actions: [
          {
            label: gt({ context: "verb, button" })`Open`,
            accessibilityLabel: child.hasPendingApprovals
              ? gt`Open approval from ${{ title: child.title }}`
              : gt`Open question from ${{ title: child.title }}`,
            onPress: () => facts.onOpenThread(child),
          },
        ],
      })),
    ...(working
      ? [
          {
            source: "working" as const,
            text: step.slice(step.indexOf("|") + 1) || gt({ context: "the agent works" })`At work`,
            progressKey: step,
          },
        ]
      : []),
    ...(queued.count > 0
      ? [
          {
            source: "queued" as const,
            text: gt`${plural({ count: queued.count }, { one: part`${{ count: queued.count }} message goes out once this is done`, other: part`${{ count: queued.count }} messages go out once this is done` })}`,
            onOpen: queued.onOpen,
          },
        ]
      : []),
    ...(reading
      ? [
          {
            source: "read-aloud" as const,
            text: words.status[reading.status],
            controls: <ReadAloudBarControls {...reading} />,
            actions: [
              reading.status === "paused"
                ? {
                    label: gt({ context: "resume reading aloud" })`Resume`,
                    accessibilityLabel: words.resume,
                    onPress: () =>
                      void readAloudController
                        .resume()
                        .then(() => alertReadAloudError(reading.id, words.failed)),
                  }
                : reading.status === "playing"
                  ? {
                      label: gt({ context: "pause reading aloud" })`Pause`,
                      accessibilityLabel: words.pause,
                      onPress: () => readAloudController.pause(),
                    }
                  : {
                      label: gt({ context: "verb, button" })`Stop`,
                      accessibilityLabel: words.stop,
                      onPress: () => readAloudController.stop(),
                    },
            ],
          },
        ]
      : []),
  ];
}

/** What is there beside the conversation, worth a look but no word of its own. */
function useSurroundingHints(facts: ThreadHintFacts): ReadonlyArray<ThreadHint> {
  const gt = useGT();
  const { agents, backgroundWork, browsers, context, devices, room, sideChats } = facts;
  const usage = buildContextWindowPillModel(context.window);
  const roomModel = buildMobileRoomPillModel({ detail: room.detail, archivedRoom: room.archived });
  return [
    ...(agents.segment
      ? [
          {
            source: "agents" as const,
            text: agents.segment.accessibilityLabel,
            onOpen: agents.onOpen,
          },
        ]
      : []),
    ...(backgroundWork
      ? [
          {
            source: "background-work" as const,
            text: backgroundWork.label,
            ...(backgroundWork.onOpen ? { onOpen: backgroundWork.onOpen } : {}),
            actions: backgroundWork.action ? [backgroundWork.action] : [],
          },
        ]
      : []),
    ...(sideChats.count > 0
      ? [
          {
            source: "side-chats" as const,
            text: gt`${plural({ count: sideChats.count }, { one: part`${{ count: sideChats.count }} side chat`, other: part`${{ count: sideChats.count }} side chats` })}`,
            onOpen: sideChats.onOpen,
          },
        ]
      : []),
    {
      source: "context-window",
      text:
        usage.usedPercent === null
          ? gt`Token analytics`
          : gt`${{ percent: Math.round(usage.usedPercent) }}% of what it can remember is used`,
      detail: usage.compactLabel,
      onOpen: context.onOpen,
    },
    ...(roomModel.visible
      ? [
          {
            source: "room" as const,
            text: roomModel.isArchived ? gt`Archived project room` : gt`Group chat`,
            detail:
              roomModel.pendingCount > 0
                ? gt`${plural({ count: roomModel.pendingCount }, { one: part`${{ count: roomModel.pendingCount }} thing waits for you`, other: part`${{ count: roomModel.pendingCount }} things wait for you` })}`
                : roomModel.unreadCount > 0
                  ? gt`${plural({ count: roomModel.unreadCount }, { one: part`${{ count: roomModel.unreadCount }} new message`, other: part`${{ count: roomModel.unreadCount }} new messages` })}`
                  : gt`${plural({ count: roomModel.seatCount }, { one: part`${{ count: roomModel.seatCount }} member`, other: part`${{ count: roomModel.seatCount }} members` })}`,
            onOpen: room.onOpen,
          },
        ]
      : []),
    ...(devices.count > 0
      ? [
          {
            source: "device-preview" as const,
            text: gt`${plural({ count: devices.count }, { one: part`${{ count: devices.count }} device to look at`, other: part`${{ count: devices.count }} devices to look at` })}`,
            onOpen: devices.onOpen,
          },
        ]
      : []),
    ...(browsers.count > 0
      ? [
          {
            source: "browser-preview" as const,
            text: gt`${plural({ count: browsers.count }, { one: part`${{ count: browsers.count }} web page to look at`, other: part`${{ count: browsers.count }} web pages to look at` })}`,
            onOpen: browsers.onOpen,
          },
        ]
      : []),
  ];
}
