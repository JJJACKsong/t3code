import { useAtomValue } from "@effect/atom-react";
import { StackActions, useIsFocused, useNavigation } from "@react-navigation/native";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { environmentTurnedOff } from "@t3tools/client-runtime/state/connections";
import { threadAwaitsAdoption } from "@t3tools/client-runtime/state/peerLinks";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { useGT } from "gt-react-native";
import { useEffect, useEffectEvent, useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import type { ButtonProps } from "../../components/ui/Button.types";
import * as Dialog from "../../components/ui/Dialog";
import { environmentCatalog } from "../../connection/catalog";
import { cn } from "../../lib/cn";
import { useEnvironments } from "../../state/environments";
import { useConnectLinkedEnvironment } from "../../state/linkedThread";
import { threadHandoffEnvironment, useCanMoveThreads } from "../../state/threadHandoff";
import { useAtomCommand } from "../../state/use-atom-command";
import { useOpenLinkedThread, useOpenLinkedThreadRead } from "./useOpenLinkedThread";

/** Machines an unasked connect was tried for; a failed one leaves the card's button after that. */
const followTried = new Set<string>();

/**
 * A thread's move to a linked machine, or the limits left by one over a link below full access.
 * A moved thread is followed to where it continues, pairing with that machine first when needed;
 * the notice stays only when this device cannot reach the machine.
 */
export function useThreadHandoffNotice(thread: EnvironmentThreadShell): {
  readonly state: "limited" | NonNullable<EnvironmentThreadShell["handoff"]>["state"];
  readonly title: string;
  readonly detail: string | null;
  readonly actions: ReadonlyArray<ButtonProps>;
} | null {
  const gt = useGT();
  const navigation = useNavigation();
  const openThread = useOpenLinkedThread();
  const openLinkedRead = useOpenLinkedThreadRead();
  const cancel = useAtomCommand(threadHandoffEnvironment.cancel, { reportFailure: false });
  const canMove = useCanMoveThreads(thread.environmentId);
  // Adopting is local to this machine, so it does not need linked environments switched on.
  const canAdopt = useAtomValue(
    threadHandoffEnvironment.adopt.permissionAtom(thread.environmentId),
  );
  const adopt = useAtomCommand(threadHandoffEnvironment.adopt, { reportFailure: false });
  const [adopting, setAdopting] = useState(false);
  const { presentationById } = useEnvironments();
  const catalog = useAtomValue(environmentCatalog.catalogValueAtom);
  const [cancelling, setCancelling] = useState(false);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const handoff = thread.handoff;
  const moved = handoff?.state === "departed" ? handoff : null;
  const movedId = moved?.handoffId;
  const connectedThere =
    moved !== null && presentationById.get(moved.environmentId)?.connection.phase === "connected";
  const connection = useConnectLinkedEnvironment({
    viaEnvironmentId: thread.environmentId,
    environmentId: moved?.environmentId ?? thread.environmentId,
    threadId: moved?.threadId ?? thread.id,
    label: moved?.label ?? "",
    title: thread.title,
  });
  const screenFocused = useIsFocused();
  // A machine the user switched off is not followed; this copy stays.
  const turnedOff = moved !== null && environmentTurnedOff(catalog, moved.environmentId);
  const follow = useEffectEvent((reachable: boolean, focused: boolean, off: boolean) => {
    // Another screen the user opened on top is theirs to keep; coming back follows then.
    if (moved === null || !focused || off) return;
    if (reachable) {
      navigation.dispatch(
        StackActions.replace("Thread", {
          environmentId: moved.environmentId,
          threadId: moved.threadId,
        }),
      );
      return;
    }
    if (followTried.has(moved.environmentId)) return;
    followTried.add(moved.environmentId);
    void connection.connect();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a move the server reports takes the screen to the thread it continues as, pairing over the network first
  useEffect(() => {
    if (movedId !== undefined) follow(connectedThere, screenFocused, turnedOff);
  }, [movedId, connectedThere, screenFocused, turnedOff]);
  const alertFailure = (
    title: string,
    result: Awaited<ReturnType<typeof adopt>> | Awaited<ReturnType<typeof cancel>>,
  ) => {
    if (result._tag !== "Failure" || isAtomCommandInterrupted(result)) return;
    const failure = squashAtomCommandFailure(result);
    Dialog.alert(title, failure instanceof Error ? failure.message : gt`Try again.`);
  };
  if (handoff === null && threadAwaitsAdoption(thread)) {
    const makeNormal = async () => {
      setAdopting(true);
      const result = await adopt({
        environmentId: thread.environmentId,
        input: { threadId: thread.id },
      });
      setAdopting(false);
      alertFailure(gt`Could not make it a normal thread`, result);
    };
    return {
      state: "limited",
      title: gt`This thread was moved here over a limited link`,
      detail: gt`Its agent can change only what ${{ origin: thread.linkOrigin?.label ?? "" }} started here and cannot use this machine's links, until you make it a normal thread.`,
      actions: canAdopt
        ? [
            {
              label: gt`Make it a normal thread`,
              loading: adopting,
              onPress: () => void makeNormal(),
            },
          ]
        : [],
    };
  }
  if (handoff === null || (handoff.state === "failed" && dismissed === handoff.handoffId)) {
    return null;
  }
  const machine = handoff.label;

  const keepHere = async () => {
    setCancelling(true);
    const result = await cancel({
      environmentId: thread.environmentId,
      input: { threadId: thread.id },
    });
    setCancelling(false);
    alertFailure(gt`Could not cancel the move`, result);
  };

  const openThere = () => {
    if (handoff.state !== "departed") return;
    if (presentationById.get(handoff.environmentId)?.connection.phase === "connected") {
      openThread({ environmentId: handoff.environmentId, threadId: handoff.threadId });
      return;
    }
    // Without a connection to that machine, this one reads the thread over its link.
    openLinkedRead(
      { environmentId: handoff.environmentId, threadId: handoff.threadId },
      { viaEnvironmentId: thread.environmentId, label: machine },
      thread.title,
    );
  };

  const title =
    handoff.state === "pending"
      ? gt`Moving to ${{ machine }} when this turn ends`
      : handoff.state === "departing"
        ? gt`Moving to ${{ machine }}…`
        : handoff.state === "departed"
          ? connection.state.phase === "connecting"
            ? gt`Connecting to ${{ machine }}…`
            : gt`This thread continues on ${{ machine }}`
          : gt`Could not move to ${{ machine }}`;
  const detail =
    handoff.state === "pending"
      ? gt`Sending a message keeps it here instead.`
      : handoff.state === "departed"
        ? gt`This copy is read-only.`
        : handoff.state === "failed"
          ? handoff.lastError
          : null;

  const actions: ReadonlyArray<ButtonProps> =
    handoff.state === "pending"
      ? [
          {
            label: gt`Keep it here`,
            loading: cancelling,
            disabled: !canMove,
            onPress: () => void keepHere(),
          },
        ]
      : handoff.state === "departed"
        ? [
            {
              label: gt`Open on ${{ machine }}`,
              icon: "arrow.up.right",
              onPress: openThere,
            },
          ]
        : handoff.state === "failed"
          ? [
              ...(canMove
                ? [
                    {
                      label: gt`Try again`,
                      onPress: () =>
                        navigation.navigate("ThreadHandoff", {
                          environmentId: thread.environmentId,
                          threadId: thread.id,
                        }),
                    },
                  ]
                : []),
              {
                label: gt`Dismiss`,
                tone: "text",
                onPress: () => {
                  // Hidden here at once; clearing it on the environment closes it on every device.
                  setDismissed(handoff.handoffId);
                  void cancel({
                    environmentId: thread.environmentId,
                    input: { threadId: thread.id, handoffId: handoff.handoffId },
                  });
                },
              },
            ]
          : [];
  return { state: handoff.state, title, detail: detail ?? null, actions };
}

export function ThreadHandoffCard({ thread }: { readonly thread: EnvironmentThreadShell }) {
  const notice = useThreadHandoffNotice(thread);
  if (notice === null) return null;
  const buttons = notice.actions.map((action) => (
    <Button key={action.label} size="compact" {...action} />
  ));
  return (
    <View className="mx-3 mb-2 gap-2 rounded-xl border border-border-subtle bg-screen p-3">
      <Text
        className={cn(
          "text-sm font-t3-bold",
          notice.state === "failed" ? "text-danger-foreground" : "text-foreground",
        )}
      >
        {notice.title}
      </Text>
      {notice.detail === null ? null : (
        <Text className="text-sm text-foreground-secondary">{notice.detail}</Text>
      )}
      {notice.state === "failed" ? <View className="flex-row gap-2">{buttons}</View> : buttons}
    </View>
  );
}
