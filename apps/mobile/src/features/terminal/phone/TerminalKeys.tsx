import { useGT } from "gt-react-native";
import { ScrollView, View } from "react-native";

import { PhoneIconButton } from "../../../components/phone/PhoneIconButton";
import { PhoneText } from "../../../components/phone/PhoneText";
import { PressMorph } from "../../../components/phone/PressMorph";
import { usePhoneColors } from "../../../components/phone/phoneTheme";

export const TERMINAL_KEYS_HEIGHT = 60;

/** The most used first, since the row starts where it can be reached. */
const ORDER = ["esc", "tab", "ctrl", "alt", "cmd", "left", "right", "up", "down", "paste"];

interface Key {
  readonly key: string;
  readonly label: string;
}

/** What a phone's keyboard lacks, with or without the keyboard showing. */
export function TerminalKeys<T extends Key>(props: {
  readonly keys: ReadonlyArray<T>;
  readonly activeKey: string | null;
  readonly keyboardShown: boolean;
  readonly disabled: boolean;
  readonly onKey: (key: T) => void;
  readonly onPaste: () => void;
  /** Left out where the output on screen cannot be read. */
  readonly onAttach?: (() => void) | undefined;
  readonly onToggleKeyboard: () => void;
}) {
  const gt = useGT();
  const colors = usePhoneColors();
  const paste = { key: "paste", label: gt({ context: "verb" })`Paste` };
  const place = ({ key }: Key) => {
    const index = ORDER.indexOf(key);
    return index === -1 ? ORDER.length : index;
  };
  const keys = [
    ...props.keys.map((key) => ({ ...key, press: () => props.onKey(key) })),
    { ...paste, press: props.onPaste },
  ].sort((left, right) => place(left) - place(right));
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        height: TERMINAL_KEYS_HEIGHT,
        paddingRight: 12,
        backgroundColor: colors.surface,
      }}
    >
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="always"
        style={{ flex: 1 }}
        contentContainerStyle={{ gap: 6, paddingLeft: 12, alignItems: "center" }}
      >
        {keys.map(({ key, label, press }) => {
          const active = key === props.activeKey;
          return (
            <PressMorph
              key={key}
              accessibilityLabel={label}
              accessibilityState={{ selected: active }}
              backgroundColor={active ? colors.accent : colors.raised}
              radius={active ? 12 : 16}
              pressedRadius={active ? 16 : 10}
              disabled={props.disabled}
              hitSlop={{ top: 4, bottom: 4 }}
              onPress={press}
              contentStyle={{ minHeight: 42, minWidth: 48, paddingHorizontal: 12 }}
            >
              <PhoneText
                size={14.5}
                weight="semibold"
                inControl
                color={active ? colors.onAccent : colors.text}
              >
                {label}
              </PhoneText>
            </PressMorph>
          );
        })}
      </ScrollView>
      {props.onAttach ? (
        <PhoneIconButton
          icon="plus.bubble"
          accessibilityLabel={gt`Attach output`}
          onPress={props.onAttach}
        />
      ) : null}
      <PhoneIconButton
        icon={
          props.keyboardShown
            ? { ios: "keyboard.chevron.compact.down", android: "keyboard_hide" }
            : "keyboard"
        }
        variant="tonal"
        disabled={props.disabled}
        accessibilityLabel={props.keyboardShown ? gt`Dismiss keyboard` : gt`Show keyboard`}
        onPress={props.onToggleKeyboard}
      />
    </View>
  );
}
