import type { PeerCallFailure } from "../peer/PeerMcpClient.ts";
import { ProjectRoomError } from "@t3tools/contracts/room";
import type * as Effect from "effect/Effect";
import type { ThreadManagementService } from "../orchestration-v2/ThreadManagementService.ts";
import { dispatchWasNotAccepted } from "../orchestration-v2/ThreadMessageIntake.ts";

export const attachmentError = (
  attachmentFailure: NonNullable<ProjectRoomError["attachmentFailure"]>,
  message: string,
  code: ProjectRoomError["code"] = "invalid_input",
) => new ProjectRoomError({ code, message, attachmentFailure });

export function localAttachmentFailure(
  cause: Effect.Error<ReturnType<ThreadManagementService["Service"]["sendToThread"]>>,
  claim: { keep: boolean },
) {
  const tag = cause._tag;
  if (tag === "ThreadManagementDurableRunProjectionError")
    return attachmentError("accepted", cause.message, "orchestration_error");
  // A missing thread can also come from the post-commit projection read.
  if (tag === "ThreadManagementThreadNotFoundError")
    return attachmentError("thread_missing", cause.message, "not_found");
  if (tag === "ThreadManagementThreadArchivedError") {
    claim.keep = false;
    return attachmentError("thread_archived", cause.message);
  }
  if (!dispatchWasNotAccepted(cause))
    return attachmentError("unconfirmed", cause.message, "orchestration_error");
  claim.keep = false;
  return attachmentError(
    tag === "OrchestratorThreadAboveModeLimitError" ||
      tag === "OrchestratorRuntimeModeAboveCeilingError"
      ? "permission"
      : "rejected",
    cause.message,
  );
}

export function linkAttachmentFailure(reason: NonNullable<PeerCallFailure["linkReason"]>) {
  const failure = (
    {
      settings: "link_settings",
      unreachable: "offline",
      incompatible: "upgrade",
      disabled: "links_disabled",
      storage: "link_settings",
      pairing_rejected: "pair_again",
      expired: "pair_again",
      unknown_link: "pair_again",
      not_a_t3_environment: "pair_again",
      self: "pair_again",
      pairing_changed: "pairing_changed",
    } as const
  )[reason];
  return attachmentError(failure, failure, "orchestration_error");
}

export function peerAttachmentFailure(
  cause: PeerCallFailure | { readonly _tag: "TimeoutError" },
  claim?: { keep: boolean },
) {
  if (claim && "outcomeUnknown" in cause && cause.outcomeUnknown)
    return attachmentError("unconfirmed", cause.message, "orchestration_error");
  if ("linkReason" in cause && cause.linkReason) {
    if (claim) claim.keep = false;
    return linkAttachmentFailure(cause.linkReason);
  }
  const code = "code" in cause ? cause.code : undefined;
  const message = "message" in cause ? cause.message : "Attachment transfer timed out.";
  if (code === "thread_not_found") return attachmentError("thread_missing", message, "not_found");
  const denied =
    code === "capability_denied" ||
    code === "runtime_mode_escalation_denied" ||
    code === "interaction_mode_escalation_denied" ||
    code === "thread_credential_required";
  if (!claim && !denied) return attachmentError("upload", "Cannot prepare attachment upload");
  if (
    !denied &&
    code !== "thread_archived" &&
    code !== "invalid_request" &&
    code !== "thread_not_sendable"
  )
    return attachmentError("unconfirmed", message, "orchestration_error");
  if (claim) claim.keep = false;
  return attachmentError(
    denied ? "permission" : code === "thread_archived" ? "thread_archived" : "rejected",
    message,
  );
}
