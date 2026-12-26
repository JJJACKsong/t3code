import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  createRoomApprovalGate,
  roomRequestSeat,
  roomApprovalStatus,
  roomApprovalOptions,
} from "@t3tools/client-runtime/room-inbox";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ProjectRoomPendingRequestRef, ProjectRoomSeatView } from "@t3tools/contracts/room";
import * as Option from "effect/Option";
import type { EnvironmentThreadState } from "@t3tools/client-runtime/state/threads";
import { useGT } from "gt-react-native";
import { useState, useEffect, useSyncExternalStore } from "react";
import { View } from "react-native";
import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentPresentations } from "../../state/presentation";
import { useEnvironmentScope } from "../../state/session";
import {
  environmentThreadDetails,
  threadEnvironment,
  unconfirmedEnvironmentAtom,
} from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { PendingApprovalCard } from "../threads/PendingApprovalCard";

export function useRoomApprovals(requests: readonly ProjectRoomPendingRequestRef[]) {
  const [gate] = useState(createRoomApprovalGate);
  const states = useSyncExternalStore(gate.subscribe, gate.snapshot);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- retire completed and removed requests from the page's external decision store
  useEffect(() => gate.retain(requests), [gate, requests]);
  return { states, submit: gate.submit };
}

function runtimeRequests(thread: EnvironmentThreadState) {
  return thread.status === "live" ? Option.getOrUndefined(thread.data)?.runtimeRequests : undefined;
}

// Looking up an offscreen thread through registry.get would start a subscription.
export function mountedApprovalDetail(request: ProjectRoomPendingRequestRef) {
  const atom = environmentThreadDetails.stateAtom(
    scopeThreadRef(request.environmentId, request.threadId),
  );
  const node = appAtomRegistry.getNodes().get(atom);
  if (!node) return undefined;
  const loaded: Option.Option<EnvironmentThreadState> = node.valueOption();
  const requests = Option.isSome(loaded) ? runtimeRequests(loaded.value) : undefined;
  if (!requests) return undefined;
  const live =
    appAtomRegistry.get(environmentPresentations.connectionPhaseAtom(request.environmentId)) ===
      "connected" && !appAtomRegistry.get(unconfirmedEnvironmentAtom(request.environmentId));
  return { live, requests };
}

export function PendingRoomRequestItem(props: {
  readonly request: ProjectRoomPendingRequestRef;
  readonly approvals: ReturnType<typeof useRoomApprovals>;
  readonly chat?: boolean;
  readonly seats: readonly ProjectRoomSeatView[];
  readonly host: EnvironmentId;
  readonly blocked?: boolean;
  readonly onOpenThread: (target: { environmentId: EnvironmentId; threadId: ThreadId }) => void;
}) {
  const gt = useGT();
  const { request, host } = props;
  const { environmentId, threadId, requestId } = request;
  const seat = roomRequestSeat(request, props.seats);
  const ref = scopeThreadRef(environmentId, threadId);
  const requests = environmentThreadDetails.pendingRequestsAtom(ref);
  const status = environmentThreadDetails.statusAtom(ref);
  const connection = environmentPresentations.connectionPhaseAtom(environmentId);
  const hostConnection = environmentPresentations.connectionPhaseAtom(host);
  const phase = useAtomValue(connection);
  const hostPhase = useAtomValue(hostConnection);
  const records = useAtomValue(environmentThreadDetails.stateAtom(ref), runtimeRequests);
  const unconfirmed = unconfirmedEnvironmentAtom(environmentId);
  const stale = useAtomValue(unconfirmed);
  const pending = useAtomValue(requests);
  const approval =
    request.kind === "approval"
      ? pending?.approvals.find((a) => a.requestId === requestId)
      : undefined;
  const canRespond = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const respond = useAtomCommand(threadEnvironment.respondToApproval, { reportFailure: false });
  const { states, submit } = props.approvals;
  const online =
    !props.blocked &&
    !stale &&
    !!seat &&
    phase === "connected" &&
    hostPhase === "connected" &&
    (!seat?.environmentStatus || seat.environmentStatus === "online");
  const name = request.name || request.handle;
  const state = roomApprovalStatus(request, states, records && { live: online, requests: records });
  const feedback =
    request.kind !== "approval"
      ? null
      : state === "sent"
        ? gt`Decision sent.`
        : state === "sending"
          ? gt`Sending…`
          : state === "resolved"
            ? gt`This request is no longer pending.`
            : !online
              ? gt`Offline. Reconnect to respond.`
              : state === "loading" || !approval
                ? gt`Loading…`
                : state === "failed"
                  ? gt`Could not confirm the decision. Check the thread before retrying.`
                  : null;
  return (
    <View className="gap-2 rounded-2xl border border-warning-border bg-warning/60 p-3">
      <AppText className="text-base font-t3-semibold text-foreground">
        {request.kind === "approval"
          ? gt`${{ name }} needs your approval`
          : gt`${{ name }} has a question`}
      </AppText>
      {approval && online && (state === "pending" || state === "failed" || state === "sending") ? (
        <PendingApprovalCard
          environmentId={environmentId}
          canOperateThread={canRespond}
          approval={
            props.chat
              ? {
                  ...approval,
                  options: roomApprovalOptions(
                    approval.options,
                    gt`Deny`,
                    gt`Allow`,
                    gt`Allow session`,
                  ),
                }
              : approval
          }
          respondingApprovalId={state === "sending" ? approval.requestId : null}
          onRespond={async (id, decision) => {
            if (!canRespond || id !== requestId || state === "sending") return;
            await submit(
              request,
              id,
              decision,
              () => {
                if (
                  appAtomRegistry.get(connection) !== "connected" ||
                  appAtomRegistry.get(hostConnection) !== "connected" ||
                  appAtomRegistry.get(unconfirmed) ||
                  appAtomRegistry.get(status) !== "live"
                )
                  return "offline";
                const current = roomApprovalStatus(request, states, mountedApprovalDetail(request));
                if (current === "resolved") return "resolved";
                if (current === "loading") return "offline";
                return appAtomRegistry
                  .get(requests)
                  ?.approvals.some((a) => a.requestId === id && a.responseCapability === "live")
                  ? "live"
                  : "offline";
              },
              respond,
            );
          }}
        />
      ) : (
        <AppText className="text-sm text-foreground">{request.title}</AppText>
      )}
      {feedback ? (
        <AppText accessibilityLiveRegion="polite" className="text-sm text-foreground-secondary">
          {feedback}
        </AppText>
      ) : null}
      {seat ? (
        <Button
          label={gt`Open thread`}
          tone="secondary"
          onPress={() => props.onOpenThread({ environmentId, threadId })}
        />
      ) : null}
    </View>
  );
}
