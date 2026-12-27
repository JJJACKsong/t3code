import { useAtomValue } from "@effect/atom-react";
import { homeRequestKey, type HomeWaitingEntry } from "@t3tools/client-runtime/home-overview";
import { roomRequestSeat } from "@t3tools/client-runtime/room-inbox";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ProjectRoomPendingRequestRef, ProjectRoomSeatView } from "@t3tools/contracts/room";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import { CardButton, CardButtons, CardQuestion } from "../../../components/phone/CardParts";
import { PhoneText } from "../../../components/phone/PhoneText";
import { usePhoneColors } from "../../../components/phone/phoneTheme";
import { scopedThreadKey } from "../../../lib/scopedEntities";
import { useThreadShell } from "../../../state/entities";
import { ASK_CARD, type ReplyTarget } from "../../home/phone/AskCard";
import { homeSendingAtom } from "../../home/phone/homeRequests";
import { threadAskEntry, threadAsksAtom } from "../../threads/phone/askEntry";
import { ThreadAsk } from "../../threads/phone/ThreadAsks";
import { useMachine } from "../../threads/phone/useMachine";

interface RoomAskProps {
  readonly request: ProjectRoomPendingRequestRef;
  readonly seats: ReadonlyArray<ProjectRoomSeatView>;
  readonly disabled: boolean;
  /** The cards on the page, in order. */
  readonly arrangement: string;
  readonly onOpenThread: (thread: ScopedThreadRef) => void;
  readonly onReply: (target: ReplyTarget) => void;
}

/** What a member waits for, answered where it is asked in the member's own conversation. */
export function RoomAsk(props: RoomAskProps) {
  const { environmentId, threadId, requestId } = props.request;
  const shell = useThreadShell({ environmentId, threadId });
  const entry: HomeWaitingEntry = shell
    ? threadAskEntry(shell)
    : {
        key: scopedThreadKey(environmentId, threadId),
        environmentId,
        threadId,
        room: null,
        thread: null,
        request: null,
        sinceMs: null,
      };
  const loaded = useAtomValue(threadAsksAtom(entry)).get(entry.key);
  const sending = useAtomValue(homeSendingAtom).get(entry.key);
  const key = homeRequestKey({ environmentId, threadId }, requestId);
  const request =
    sending?.key === key ? sending : loaded?.requests.find((asked) => asked.key === key);
  const seat = roomRequestSeat(props.request, props.seats);
  return request ? (
    <ThreadAsk
      entry={entry}
      request={request}
      member={props.request.name || props.request.handle}
      arrangement={props.arrangement}
      disabled={props.disabled || seat === undefined}
      workspaceRoot={null}
      onReply={props.onReply}
      onOpenThread={props.onOpenThread}
    />
  ) : (
    <UnloadedAsk {...props} settled={loaded?.loaded === true} />
  );
}

/** The room knows of the request before the member's conversation has shown it here. */
function UnloadedAsk(props: RoomAskProps & { readonly settled: boolean }) {
  const gt = useGT();
  const colors = usePhoneColors();
  const { request } = props;
  const on = useMachine(request.environmentId);
  const name = request.name || request.handle;
  return (
    <View style={{ ...ASK_CARD, backgroundColor: colors.accent, marginTop: 12 }}>
      <PhoneText size={13} color={colors.onAccent} style={{ opacity: 0.85 }}>
        {request.kind === "approval"
          ? gt`${{ name }} needs your approval, on ${{ machine: on.machine }}`
          : gt`${{ name }} has a question, on ${{ machine: on.machine }}`}
      </PhoneText>
      <CardQuestion>{request.title}</CardQuestion>
      <PhoneText
        size={13}
        accessibilityLiveRegion="polite"
        color={colors.onAccent}
        style={{ marginBottom: 14 }}
      >
        {on.link === "offline"
          ? gt`Offline. Reconnect to respond.`
          : props.settled
            ? gt`This request is no longer pending.`
            : gt`Loading…`}
      </PhoneText>
      <CardButtons>
        <CardButton
          label={gt({ context: "button, opens the conversation that waits" })`Take a look`}
          onPress={() =>
            props.onOpenThread({
              environmentId: request.environmentId,
              threadId: request.threadId,
            })
          }
        />
      </CardButtons>
    </View>
  );
}
