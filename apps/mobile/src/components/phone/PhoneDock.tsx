import type { ReactNode } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { PhoneText } from "./PhoneText";
import { PressMorph } from "./PressMorph";
import { usePhoneColors } from "./phoneTheme";

export const DOCK_HEIGHT = 56;
export const DOCK_MARGIN = 16;
export const DOCK_LABEL_SIZE = 16;

/**
 * What a page asks for, floating over its end. The page leaves room for the height it reports. With
 * words over the buttons it stands on the page's own color, or the page would be read between them.
 */
export function PhoneDock(props: {
  /** Over the buttons. */
  readonly above?: ReactNode;
  readonly below?: ReactNode;
  readonly onHeightChange?: ((height: number) => void) | undefined;
  readonly children: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const colors = usePhoneColors();
  const solid = Boolean(props.above);
  return (
    <View
      pointerEvents={solid ? "auto" : "box-none"}
      onLayout={(event) => props.onHeightChange?.(event.nativeEvent.layout.height)}
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        bottom: 0,
        gap: 8,
        paddingHorizontal: DOCK_MARGIN,
        paddingBottom: insets.bottom + DOCK_MARGIN,
        ...(solid ? { paddingTop: 10, backgroundColor: colors.surface } : null),
      }}
    >
      {props.above}
      <View
        style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 8 }}
        pointerEvents="box-none"
      >
        {props.children}
      </View>
      {props.below}
    </View>
  );
}

/** One sentence over the buttons. */
export function DockNote(props: { readonly children: ReactNode }) {
  return (
    <View accessibilityLiveRegion="polite" style={{ paddingHorizontal: 12 }}>
      {props.children}
    </View>
  );
}

export interface DockChoice {
  readonly key: string;
  readonly label: string;
  readonly accessibilityLabel?: string;
  readonly disabled?: boolean;
  readonly onPress: () => void;
}

/** The lesser buttons, together in one pill. */
export function DockGroup(props: { readonly choices: ReadonlyArray<DockChoice> }) {
  const colors = usePhoneColors();
  return (
    <View
      style={{
        flexDirection: "row",
        flexShrink: 1,
        minHeight: DOCK_HEIGHT,
        borderRadius: DOCK_HEIGHT / 2,
        padding: 6,
        backgroundColor: colors.raised,
        boxShadow: colors.shadow,
      }}
    >
      {props.choices.map((choice) => (
        <PressMorph
          key={choice.key}
          accessibilityLabel={choice.accessibilityLabel ?? choice.label}
          disabled={choice.disabled === true}
          backgroundColor={colors.raised}
          radius={22}
          pressedRadius={12}
          hitSlop={{ top: 4, bottom: 4 }}
          onPress={choice.onPress}
          style={{ flexShrink: 1 }}
          contentStyle={{ minHeight: 44, minWidth: 48, paddingHorizontal: 14 }}
        >
          <PhoneText
            size={14.5}
            weight="semibold"
            inControl
            color={colors.text}
            style={{ textAlign: "center" }}
          >
            {choice.label}
          </PhoneText>
        </PressMorph>
      ))}
    </View>
  );
}

/** The one button the page is about. */
export function DockButton(props: {
  readonly accessibilityLabel: string;
  /** Another button sits right beside it. */
  readonly joined?: boolean;
  readonly onPress: () => void;
  readonly children: ReactNode;
}) {
  const colors = usePhoneColors();
  return (
    <PressMorph
      accessibilityLabel={props.accessibilityLabel}
      backgroundColor={colors.primary}
      radius={DOCK_HEIGHT / 2}
      pressedRadius={16}
      onPress={props.onPress}
      style={{ flexGrow: 1, flexShrink: 1, boxShadow: colors.shadow }}
      contentStyle={dockButtonBox(props.joined === true)}
    >
      {props.children}
    </PressMorph>
  );
}

export const dockButtonBox = (joined: boolean) =>
  ({
    flexDirection: "row",
    gap: 8,
    minHeight: DOCK_HEIGHT,
    paddingHorizontal: joined ? 16 : 24,
    paddingVertical: 6,
  }) as const;

export function DockLabel(props: { readonly color: string; readonly children: string }) {
  return (
    <PhoneText
      size={DOCK_LABEL_SIZE}
      weight="bold"
      color={props.color}
      style={{ flexShrink: 1, textAlign: "center" }}
    >
      {props.children}
    </PhoneText>
  );
}
