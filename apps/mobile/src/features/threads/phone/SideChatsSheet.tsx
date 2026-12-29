import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { resolveThreadRequest } from "@t3tools/client-runtime/state/thread-status";
import { useGT } from "gt-react-native";
import { Pressable, View } from "react-native";

import { PhoneIconButton } from "../../../components/phone/PhoneIconButton";
import { PhoneSheetWindow } from "../../../components/phone/PhoneSheetWindow";
import { PhoneText } from "../../../components/phone/PhoneText";
import { ROW_GAP, rowCorners, usePhoneColors } from "../../../components/phone/phoneTheme";
import { SheetTitle } from "../../../components/phone/SheetAction";
import { SheetScroll } from "../../../components/phone/SheetList";
import { useThreadListActions } from "../../home/useThreadListActions";

/** The side chats of a conversation, each of which opens as a conversation of its own. */
export function SideChatsSheet(props: {
  readonly open: boolean;
  readonly sideChats: ReadonlyArray<EnvironmentThreadShell>;
  readonly onOpenThread: (thread: EnvironmentThreadShell) => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const colors = usePhoneColors();
  const { confirmDeleteThread } = useThreadListActions();
  const { sideChats, onClose } = props;
  const title = gt`Side chats`;
  return (
    <PhoneSheetWindow
      open={props.open}
      label={title}
      onClose={onClose}
      header={<SheetTitle>{title}</SheetTitle>}
    >
      <SheetScroll>
        <View style={{ gap: ROW_GAP }}>
          {sideChats.map((sideChat, index) => {
            const needs = resolveThreadRequest(sideChat);
            return (
              <View
                key={sideChat.id}
                style={[
                  rowCorners(index === 0, index === sideChats.length - 1),
                  {
                    flexDirection: "row",
                    alignItems: "center",
                    paddingRight: 9,
                    overflow: "hidden",
                    backgroundColor: colors.card,
                  },
                ]}
              >
                <Pressable
                  accessibilityRole="button"
                  android_ripple={{ color: `${colors.text}22` }}
                  onPress={() => {
                    onClose();
                    props.onOpenThread(sideChat);
                  }}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    minHeight: 58,
                    justifyContent: "center",
                    paddingLeft: 16,
                    paddingRight: 8,
                    paddingVertical: 9,
                  }}
                >
                  <PhoneText size={15} weight="semibold" numberOfLines={2} color={colors.text}>
                    {sideChat.title}
                  </PhoneText>
                  {needs === null ? null : (
                    <PhoneText size={13} weight="semibold" color={colors.primaryText}>
                      {needs === "approval"
                        ? gt({ context: "a conversation" })`Waits for your approval`
                        : gt({ context: "a conversation" })`Waits for your answer`}
                    </PhoneText>
                  )}
                </Pressable>
                <PhoneIconButton
                  accessibilityLabel={gt`Delete side chat ${{ title: sideChat.title }}`}
                  icon="trash"
                  tintColorClassName="accent-foreground-muted"
                  onPress={() => {
                    onClose();
                    confirmDeleteThread(sideChat);
                  }}
                />
              </View>
            );
          })}
        </View>
      </SheetScroll>
    </PhoneSheetWindow>
  );
}
