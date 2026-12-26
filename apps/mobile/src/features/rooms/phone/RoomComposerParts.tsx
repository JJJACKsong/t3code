import type { ProjectRoomSeatView } from "@t3tools/contracts/room";
import { canReplyToRoomSeat } from "@t3tools/client-runtime/room-inbox";
import { useGT } from "gt-react-native";
import { useState, type ReactNode } from "react";
import { View } from "react-native";

import { PhoneIconButton } from "../../../components/phone/PhoneIconButton";
import { PhoneSheetWindow } from "../../../components/phone/PhoneSheetWindow";
import { PhoneSmallButton } from "../../../components/phone/PhoneSmallButton";
import { PhoneText } from "../../../components/phone/PhoneText";
import { usePhoneColors } from "../../../components/phone/phoneTheme";
import { SheetTitle } from "../../../components/phone/SheetAction";
import { SheetList, SheetScroll, type SheetListRow } from "../../../components/phone/SheetList";
import { useSeatWords } from "../RoomSeats";

/** The line over a group message: what needs knowing before it goes out, and who gets it. */
export function RoomComposerLine(props: {
  readonly problem: string | null;
  /** Said when nothing is wrong. */
  readonly children: ReactNode;
  readonly disabled: boolean;
  readonly onPickRecipient: () => void;
}) {
  const gt = useGT();
  const colors = usePhoneColors();
  return (
    <View
      style={{
        minHeight: 48,
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        paddingLeft: 12,
        paddingRight: 6,
      }}
    >
      <View style={{ flex: 1, minWidth: 0 }}>
        {props.problem !== null || typeof props.children === "string" ? (
          <PhoneText
            size={13}
            accessibilityLiveRegion="polite"
            color={props.problem === null ? colors.textMuted : colors.danger}
          >
            {props.problem ?? props.children}
          </PhoneText>
        ) : (
          props.children
        )}
      </View>
      <PhoneSmallButton
        label={gt({ context: "button, picks who a group message goes to" })`Someone else`}
        disabled={props.disabled}
        onPress={props.onPickRecipient}
      />
    </View>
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
  readonly open: boolean;
  readonly seats: ReadonlyArray<ProjectRoomSeatView>;
  readonly chosen: ProjectRoomSeatView | undefined;
  readonly hasAttachments: boolean;
  readonly onChoose: (seat: ProjectRoomSeatView) => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const words = useSeatWords();
  return (
    <PhoneSheetWindow open={props.open} label={gt`Send to`} onClose={props.onClose}>
      <SheetTitle>{gt`Send to`}</SheetTitle>
      <SheetScroll>
        <SheetList
          rows={props.seats.map((seat) => {
            const name = seat.name || seat.handle;
            return {
              key: seat.seatId,
              title: seat.role === "lead" ? `${name} · ${gt`Group lead`}` : name,
              detail: words.status(seat, props.hasAttachments),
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
        {props.text}
      </PhoneText>
      <SheetList rows={rows} />
    </PhoneSheetWindow>
  );
}
