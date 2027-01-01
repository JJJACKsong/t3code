import type { ProjectRoomSeatView, ProjectRoomSnapshot } from "@t3tools/contracts/room";
import { canReplyToRoomSeat } from "@t3tools/client-runtime/room-inbox";
import { markdownPreview } from "@t3tools/shared/messageSummary";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { ScrollView, View } from "react-native";

import { PhoneIconButton } from "../../../components/phone/PhoneIconButton";
import { PhoneSheetWindow } from "../../../components/phone/PhoneSheetWindow";
import { PhoneText } from "../../../components/phone/PhoneText";
import { usePhoneColors } from "../../../components/phone/phoneTheme";
import { SheetTitle } from "../../../components/phone/SheetAction";
import { SheetList, SheetScroll, type SheetListRow } from "../../../components/phone/SheetList";
import { ComposerChip } from "../../threads/phone/ComposerChips";
import { useSeatWords } from "../RoomSeats";

/** The line over a group message: who gets it, and what needs knowing before it goes out. */
export function RoomComposerLine(props: {
  /** Who gets the message, whatever else the line says. */
  readonly recipient: string;
  readonly problem: string | null;
  readonly notice: string | null;
  readonly disabled: boolean;
  readonly onPickRecipient: () => void;
}) {
  const gt = useGT();
  const colors = usePhoneColors();
  const message = props.problem ?? props.notice;
  return (
    <View
      style={{
        minHeight: 48,
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        paddingHorizontal: 6,
      }}
    >
      <View style={{ flexShrink: 0, maxWidth: message ? "55%" : "100%" }}>
        <ComposerChip
          label={gt`Goes to ${{ name: props.recipient }}`}
          accessibilityHint={gt({
            context: "button, picks who a group message goes to",
          })`Someone else`}
          disabled={props.disabled}
          opens
          onPress={props.onPickRecipient}
        />
      </View>
      {message ? (
        <View style={{ flex: 1, minWidth: 0, paddingRight: 6 }}>
          <PhoneText
            size={13}
            accessibilityLiveRegion="polite"
            color={props.problem === null ? colors.textMuted : colors.danger}
          >
            {message}
          </PhoneText>
        </View>
      ) : null}
    </View>
  );
}

/** The members a typed `@` may mean. Choosing one also sends the message to them. */
export function MentionChips(props: {
  readonly seats: ReadonlyArray<ProjectRoomSeatView>;
  readonly onChoose: (seat: ProjectRoomSeatView) => void;
}) {
  const gt = useGT();
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="always"
      accessibilityLabel={gt`Send to`}
      style={{ flexGrow: 0 }}
      contentContainerStyle={{ gap: 6, paddingHorizontal: 6, paddingVertical: 8 }}
    >
      {props.seats.map((seat) => (
        <ComposerChip
          key={seat.seatId}
          label={`@${seat.name || seat.handle}`}
          onPress={() => props.onChoose(seat)}
        />
      ))}
    </ScrollView>
  );
}

export function RoomReplyLine(props: {
  readonly text: string;
  readonly disabled: boolean;
  readonly onCancel: () => void;
}) {
  const gt = useGT();
  const colors = usePhoneColors();
  return (
    <View
      style={{
        minHeight: 48,
        flexDirection: "row",
        alignItems: "center",
        paddingLeft: 12,
        paddingRight: 6,
      }}
    >
      <PhoneText size={13} numberOfLines={1} color={colors.primaryText} style={{ flex: 1 }}>
        {props.text}
      </PhoneText>
      <PhoneIconButton
        accessibilityLabel={gt`Cancel reply`}
        icon="xmark"
        disabled={props.disabled}
        onPress={props.onCancel}
      />
    </View>
  );
}

export function RecipientSheet(props: {
  readonly requests: ProjectRoomSnapshot["pendingRequests"];
  readonly open: boolean;
  readonly seats: ReadonlyArray<ProjectRoomSeatView>;
  readonly chosen: ProjectRoomSeatView | undefined;
  readonly hasAttachments: boolean;
  readonly onChoose: (seat: ProjectRoomSeatView) => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const words = useSeatWords(props.requests);
  return (
    <PhoneSheetWindow
      open={props.open}
      label={gt`Send to`}
      onClose={props.onClose}
      header={<SheetTitle>{gt`Send to`}</SheetTitle>}
    >
      <SheetScroll>
        <SheetList
          rows={props.seats.map((seat) => {
            const name = seat.name || seat.handle;
            return {
              key: seat.seatId,
              title: seat.role === "lead" ? `${name} · ${gt`Group lead`}` : name,
              detail: `${words.status(seat, props.hasAttachments)} · ${words.place(seat)}`,
              selected: seat === props.chosen,
              disabled: !canReplyToRoomSeat(seat, props.hasAttachments),
              onPress: () => {
                props.onClose();
                props.onChoose(seat);
              },
            };
          })}
        />
      </SheetScroll>
    </PhoneSheetWindow>
  );
}

interface MessageAction {
  readonly detail: string;
  readonly run: () => void;
}

export function MessageSheet(props: {
  readonly open: boolean;
  readonly text: string;
  readonly reply: MessageAction | null;
  readonly process: MessageAction | null;
  readonly onCopy: () => void;
  readonly onClose: () => void;
  /** Puts the cursor in the message box, which takes it only once the sheet's window is gone. */
  readonly onWrite: () => void;
}) {
  const gt = useGT();
  const colors = usePhoneColors();
  const [writes, setWrites] = useState(false);
  const { reply, process } = props;
  const leaving = (act: () => void) => () => {
    props.onClose();
    act();
  };
  const rows: Array<SheetListRow> = [];
  if (reply) {
    rows.push({
      key: "reply",
      icon: "arrow.turn.left.up",
      title: gt`Reply`,
      detail: reply.detail,
      onPress: () => {
        setWrites(true);
        props.onClose();
        reply.run();
      },
    });
  }
  if (props.text) {
    rows.push({
      key: "copy",
      icon: "doc.on.doc",
      title: gt`Copy`,
      onPress: leaving(props.onCopy),
    });
  }
  if (process) {
    rows.push({
      key: "process",
      icon: "list.bullet.indent",
      title: gt`View process`,
      detail: process.detail,
      onPress: leaving(process.run),
    });
  }
  return (
    <PhoneSheetWindow
      open={props.open}
      label={gt`Message actions`}
      onClose={props.onClose}
      onClosed={() => {
        if (writes) props.onWrite();
        setWrites(false);
      }}
    >
      <PhoneText
        size={14}
        numberOfLines={5}
        color={colors.textMuted}
        style={{ marginHorizontal: 6, marginBottom: 12 }}
      >
        {markdownPreview(props.text) || props.text}
      </PhoneText>
      <SheetList rows={rows} />
    </PhoneSheetWindow>
  );
}
