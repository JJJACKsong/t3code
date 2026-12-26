import { useGT } from "gt-react-native";

import type { TypedReplyOutcome } from "./homeRequests";

/** Why a typed reply is still on the phone. Null where nothing went wrong. */
export function useReplyProblem() {
  const gt = useGT();
  return (outcome: TypedReplyOutcome): string | null => {
    switch (outcome) {
      case "offline":
        return gt`Not connected to that machine. Your text is kept.`;
      case "failed":
        return gt`It did not go through. Your text is kept, try again.`;
      case "changed":
        return gt`What it asks changed in the meantime, so nothing was sent. Your text is kept: see what it asks now, then send it from there.`;
      case "takes only words":
        return gt`Send your answer in words only, without files or added context.`;
      case "too many attachments":
        return gt`Too many attachments`;
      case "still uploading":
        return gt`Wait for uploads to finish, or retry failed uploads.`;
      case "resolved":
      case "busy":
      case "sent":
      case "next":
        return null;
    }
  };
}
