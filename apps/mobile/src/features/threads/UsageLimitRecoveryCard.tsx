import { useFormattingLocale } from "../../i18n/formattingLocale";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  limitRecoveryOwnsSnooze,
  threadLimitNoticeResetAt,
} from "@t3tools/client-runtime/state/thread-execution";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  CHATGPT_USAGE_LIMIT_CODE,
  CHATGPT_USAGE_URL,
  CHATGPT_WORKSPACE_ADMIN_REQUEST,
  CHATGPT_WORKSPACE_USAGE_LIMIT_CODE,
} from "@t3tools/shared/usageLimits";
import * as Clipboard from "expo-clipboard";
import { useMessages, T, useGT } from "gt-react-native";

import { useState } from "react";
import { Pressable, View } from "react-native";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { ProviderIcon } from "../../components/ProviderIcon";
import { AppText as Text } from "../../components/ui/AppText";
import { useDeadlinePassed, useNowAfter } from "../../lib/clock";
import { notifyClipboardWriteStart } from "../../lib/clipboardWriteObserver";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";

export interface UsageLimitAction {
  readonly label: string;
  readonly role?: "button" | "link";
  readonly disabled: boolean;
  readonly onPress: () => void;
}

/** What a turn that ran into its provider's limit says about it, and the ways to go on. */
export function useUsageLimitNotice(
  thread: EnvironmentThreadShell,
  environmentId: EnvironmentId,
): {
  readonly chatGpt: boolean;
  readonly text: string;
  /** When the thread goes on, where the text does not say. */
  readonly resumes: string | null;
  readonly actions: ReadonlyArray<UsageLimitAction>;
  readonly error: string | null;
} | null {
  const m = useMessages();
  const gt = useGT();
  const locale = useFormattingLocale();
  const updateMetadata = useAtomCommand(threadEnvironment.updateMetadata);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [actionPending, setActionPending] = useState(false);
  const runId = thread.latestRun?.runId;
  // What was tried belongs to the turn it was tried for.
  const [shownRunId, setShownRunId] = useState(runId);
  if (shownRunId !== runId) {
    setShownRunId(runId);
    setPending(false);
    setError(null);
    setCopied(false);
    setActionPending(false);
  }
  const recovery = thread.limitRecovery;
  const nowMs = useNowAfter(thread.snoozedUntil ? Date.parse(thread.snoozedUntil) : null);
  const resetAt = threadLimitNoticeResetAt(thread, nowMs);
  const canSchedule =
    thread.settledOverride !== "settled" &&
    resetAt !== null &&
    Date.parse(resetAt) >
      Date.parse(
        thread.latestRun?.completedAt ?? thread.latestRun?.requestedAt ?? thread.updatedAt,
      );
  const resetPassed = useDeadlinePassed(resetAt === null ? null : Date.parse(resetAt));
  const scheduled =
    recovery?.runId === runId && recovery?.resetAt === resetAt && recovery?.autoResume;
  const displayAt =
    canSchedule &&
    scheduled &&
    resetAt &&
    thread.snoozedUntil &&
    Date.parse(thread.snoozedUntil) > Date.parse(resetAt)
      ? thread.snoozedUntil
      : resetAt;
  const displayPassed = useDeadlinePassed(displayAt === null ? null : Date.parse(displayAt));
  const code = thread.runtime?.lastErrorCode;
  // OpenAI's partner guidelines specify the ChatGPT notice and its action.
  const workspaceLimit = code === CHATGPT_WORKSPACE_USAGE_LIMIT_CODE;
  const chatGptLimit = workspaceLimit || code === CHATGPT_USAGE_LIMIT_CODE;
  if (
    thread.runtime?.status !== "failed" ||
    // Older servers report ChatGPT sharing limits as provider errors.
    (thread.runtime.lastErrorClass !== "usage_limit" && !chatGptLimit) ||
    !runId
  )
    return null;
  const resumes = canSchedule && scheduled;
  const resumesUpcoming = resumes && !displayPassed;
  const isRetry = resetAt !== (thread.runtime.usageLimitResetAt ?? null);
  const retryPending = displayPassed && isRetry;
  const shownAt = resumesUpcoming ? displayAt : resetAt;
  const resetDate = shownAt
    ? new Date(shownAt).toLocaleString(locale, {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      })
    : null;
  const resetText = retryPending
    ? gt`Waiting to retry.`
    : resetDate === null
      ? null
      : resumesUpcoming
        ? gt`Resumes ${{ date: resetDate }}.`
        : resetPassed
          ? gt`Reset ${{ date: resetDate }}.`
          : gt`Resets ${{ date: resetDate }}.`;
  const snoozed =
    limitRecoveryOwnsSnooze({
      runId,
      resetAt,
      recovery,
      snoozedUntil: thread.snoozedUntil,
    }) && !resetPassed;
  async function toggle(action: "resume" | "snooze") {
    if (!resetAt || !runId || !canSchedule) return;
    if (action === "snooze" && !snoozed && Date.parse(resetAt) <= Date.now()) {
      setError(gt`The reset time has passed. Retry the thread manually.`);
      return;
    }
    setPending(true);
    setError(null);
    const result = await updateMetadata({
      environmentId,
      input: {
        threadId: thread.id,
        limitRecovery: {
          runId,
          resetAt,
          ...(action === "resume" ? { autoResume: !scheduled } : { snooze: !snoozed }),
        },
      },
    });
    setPending(false);
    if (AsyncResult.isFailure(result)) {
      const cause = squashAtomCommandFailure(result);
      setError(errorDisplayMessage(cause, m) ?? gt`Could not change limit recovery.`);
    }
  }
  const action: UsageLimitAction = workspaceLimit
    ? {
        label: gt`Copy request for admin`,
        role: "button",
        disabled: actionPending,
        onPress: () => {
          setError(null);
          setCopied(false);
          setActionPending(true);
          notifyClipboardWriteStart();
          void Clipboard.setStringAsync(CHATGPT_WORKSPACE_ADMIN_REQUEST)
            .then(
              () => setCopied(true),
              () => setError(gt`Could not copy the request. Try again.`),
            )
            .finally(() => setActionPending(false));
        },
      }
    : {
        label: gt`Manage usage`,
        role: "link",
        disabled: actionPending,
        onPress: () => {
          setError(null);
          setActionPending(true);
          void tryOpenExternalUrl(CHATGPT_USAGE_URL)
            .then((opened) => {
              if (!opened)
                setError(gt`Could not open ChatGPT. Go to chatgpt.com → Settings → Usage.`);
            })
            .finally(() => setActionPending(false));
        },
      };
  const text = workspaceLimit
    ? copied
      ? gt`Request copied. Send it to your workspace admin.`
      : gt`You've reached your workspace's limit for using your ChatGPT plan in other apps. Copy a request to ask your workspace admin for increased usage limits.`
    : chatGptLimit
      ? (resetText ?? gt`Review your usage settings in ChatGPT.`)
      : retryPending
        ? gt`Usage limit reached. Waiting to retry.`
        : resetDate !== null
          ? resumesUpcoming
            ? gt`Usage limit reached. Resumes ${{ date: resetDate }}.`
            : resetPassed
              ? gt`Usage limit reached. Reset ${{ date: resetDate }}.`
              : gt`Usage limit reached. Resets ${{ date: resetDate }}.`
          : gt`Usage limit reached. The provider did not report a reset time. Retry manually when your limit is available.`;
  return {
    chatGpt: chatGptLimit,
    text,
    resumes: workspaceLimit && isRetry && resumes ? resetText : null,
    actions: [
      ...(chatGptLimit ? [action] : []),
      ...(canSchedule
        ? [
            {
              label: scheduled
                ? gt`Cancel auto-resume`
                : resetPassed
                  ? gt`Resume now`
                  : gt`Resume at reset`,
              disabled: pending,
              onPress: () => void toggle("resume"),
            },
            {
              label: snoozed ? gt`Wake now` : gt`Snooze until reset`,
              disabled: pending || (!snoozed && resetPassed),
              onPress: () => void toggle("snooze"),
            },
          ]
        : []),
    ],
    error,
  };
}

export function UsageLimitRecoveryCard(props: {
  readonly thread: EnvironmentThreadShell;
  readonly environmentId: EnvironmentId;
}) {
  const notice = useUsageLimitNotice(props.thread, props.environmentId);
  if (notice === null) return null;
  return (
    <View
      accessibilityRole={notice.chatGpt ? "alert" : undefined}
      className="mx-3 mb-2 flex-row gap-2 rounded-xl border border-warning-foreground/25 bg-screen p-3"
    >
      {notice.chatGpt ? (
        <View className="pt-0.5">
          <ProviderIcon provider="codex" size={16} />
        </View>
      ) : null}
      <View className="min-w-0 flex-1 gap-1">
        {notice.chatGpt ? (
          <Text className="text-sm font-t3-medium text-foreground">
            <T>ChatGPT usage limit reached</T>
          </Text>
        ) : null}
        <Text
          className={
            notice.chatGpt ? "text-sm text-foreground-muted" : "text-sm text-warning-foreground"
          }
        >
          {notice.text}
        </Text>
        {notice.resumes === null ? null : (
          <Text className="text-sm text-foreground-muted">{notice.resumes}</Text>
        )}
        {notice.actions.length > 0 ? (
          // The margins cancel the 44pt touch height so the links sit 8pt under the text.
          <View className="-mb-3 -mt-2 flex-row flex-wrap gap-x-4">
            {notice.actions.map((action) => (
              <RecoveryAction key={action.label} {...action} />
            ))}
          </View>
        ) : null}
        {notice.error ? (
          <Text accessibilityRole="alert" className="text-sm text-danger-foreground">
            {notice.error}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

function RecoveryAction(props: UsageLimitAction) {
  return (
    <Pressable
      accessibilityRole={props.role ?? "button"}
      accessibilityState={{ disabled: props.disabled }}
      disabled={props.disabled}
      hitSlop={{ left: 8, right: 8 }}
      onPress={props.onPress}
      className="min-h-11 justify-center active:opacity-70"
    >
      <Text
        className={
          props.disabled
            ? "text-sm font-t3-medium text-foreground-muted"
            : "text-sm font-t3-medium text-link"
        }
      >
        {props.label}
      </Text>
    </Pressable>
  );
}
