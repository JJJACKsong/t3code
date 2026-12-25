import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ProjectRoomPendingRequestRef } from "@t3tools/contracts/room";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { useSideThreadTrigger } from "~/hooks/useSideThreadTrigger";
import { openSideThread } from "~/lib/sideChatPane";
import { cn } from "~/lib/utils";
import { buildThreadRouteParams } from "~/threadRoutes";
import { environmentThreadDetails, threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { ComposerPendingApprovalActions } from "../chat/ComposerPendingApprovalActions";
import { RoomLeadBadge } from "./RoomLeadBadge";

/** One seat's request for the owner: approvals are answered in place, questions open the seat. */
export function PendingRequestItem(props: {
  readonly requestRef: ProjectRoomPendingRequestRef;
  readonly panelRef: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId };
  readonly operateDenied: boolean;
  readonly isLead?: boolean | undefined;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const trigger = useSideThreadTrigger();
  const targetRef = scopeThreadRef(props.requestRef.environmentId, props.requestRef.threadId);
  const pending = useAtomValue(environmentThreadDetails.pendingRequestsAtom(targetRef));
  const respondApproval = useAtomCommand(threadEnvironment.respondToApproval, {
    reportFailure: false,
  });
  const [responding, setResponding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const liveApproval = pending?.approvals.find(
    (entry) => entry.requestId === props.requestRef.requestId,
  );
  const openSeat = trigger((intent) => {
    openSideThread({
      threadRef: targetRef,
      panelRef: props.panelRef,
      intent,
      navigate: (ref) =>
        void navigate({
          to: "/$environmentId/$threadId",
          params: buildThreadRouteParams(ref),
        }),
    });
  });

  if (liveApproval) {
    return (
      <div className="rounded-md border border-warning/35 bg-warning/5 p-2 text-xs">
        <div className="flex items-center justify-between gap-2">
          <span className="flex min-w-0 items-center gap-1.5">
            <span
              className={cn(
                "truncate font-medium",
                props.isLead ? "text-primary dark:text-info-foreground" : "text-foreground",
              )}
            >
              @{props.requestRef.name || props.requestRef.handle}
            </span>
            {props.isLead ? <RoomLeadBadge className="px-1 py-0" /> : null}
          </span>
          <button
            type="button"
            onClick={openSeat.onClick}
            className="shrink-0 cursor-pointer text-2xs text-muted-foreground hover:text-foreground"
          >
            <T>Open seat</T>
          </button>
        </div>
        <p className="mt-1 line-clamp-2 font-mono text-2xs text-muted-foreground">
          {liveApproval.detail || liveApproval.requestKind}
        </p>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          <ComposerPendingApprovalActions
            environmentId={props.requestRef.environmentId}
            requestId={liveApproval.requestId}
            isResponding={responding}
            canRespond={liveApproval.responseCapability === "live"}
            disabled={props.operateDenied}
            options={liveApproval.options}
            onRespondToApproval={async (requestId, decision) => {
              if (props.operateDenied || responding) return;
              setResponding(true);
              setError(null);
              const result = await respondApproval({
                environmentId: props.requestRef.environmentId,
                input: { threadId: props.requestRef.threadId, requestId, decision },
              });
              if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
                const failure = squashAtomCommandFailure(result);
                setError(
                  failure instanceof Error
                    ? failure.message
                    : gt`Failed to submit approval decision.`,
                );
              }
              setResponding(false);
              return result;
            }}
          />
        </div>
        {error ? (
          <p role="alert" className="mt-1 text-2xs text-destructive">
            {error}
          </p>
        ) : null}
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={openSeat.onClick}
      className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-md border border-warning/35 bg-warning/5 px-2 py-1.5 text-left text-xs hover:bg-warning/10"
    >
      <span className="flex min-w-0 flex-1 items-center gap-1.5">
        <span
          className={cn(
            "shrink-0 font-medium",
            props.isLead && "text-primary dark:text-info-foreground",
          )}
        >
          @{props.requestRef.name || props.requestRef.handle}
        </span>
        {props.isLead ? <RoomLeadBadge className="px-1 py-0" /> : null}
        <span className="min-w-0 truncate text-2xs text-muted-foreground">
          {props.requestRef.title}
        </span>
      </span>
      <span className="shrink-0 text-2xs font-medium text-warning-foreground">
        <T>Respond</T>
      </span>
    </button>
  );
}
