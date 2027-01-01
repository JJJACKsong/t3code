import type { ReactNode } from "react";

import { PhoneText } from "./PhoneText";
import { PressMorph } from "./PressMorph";
import { usePhoneColors } from "./phoneTheme";

/** What a pill's line has to leave free around it to answer to 48. */
export const pillTouchReach = (height: number) => (48 - height) / 2;

/** One line in the conversation that tells of something and opens it. */
export function PhonePill(props: {
  readonly height: number;
  /** For a pill that lies on a card. */
  readonly raised?: boolean;
  readonly accessibilityLabel?: string;
  readonly accessibilityHint?: string;
  readonly expanded?: boolean;
  readonly busy?: boolean;
  readonly wraps?: boolean;
  readonly paddingHorizontal?: number;
  readonly onPress: () => void;
  readonly children: ReactNode;
}) {
  const colors = usePhoneColors();
  const reach = pillTouchReach(props.height);
  return (
    <PressMorph
      {...(props.accessibilityLabel ? { accessibilityLabel: props.accessibilityLabel } : {})}
      {...(props.accessibilityHint ? { accessibilityHint: props.accessibilityHint } : {})}
      accessibilityState={{
        ...(props.expanded === undefined ? {} : { expanded: props.expanded }),
        busy: props.busy === true,
      }}
      backgroundColor={props.raised ? colors.raised : colors.card}
      radius={props.height / 2}
      pressedRadius={11}
      hitSlop={{ top: reach, bottom: reach }}
      onPress={props.onPress}
      style={{ maxWidth: "100%" }}
      contentStyle={{
        minHeight: props.height,
        minWidth: 48,
        flexDirection: "row",
        flexWrap: props.wraps ? "wrap" : "nowrap",
        columnGap: 6,
        paddingHorizontal: props.paddingHorizontal ?? 14,
        paddingVertical: 4,
      }}
    >
      {props.children}
    </PressMorph>
  );
}

export function PillWords(props: {
  readonly shrinks?: boolean;
  /** Where words too long for the line are cut; `none` lets them take another line. */
  readonly cut?: "tail" | "middle" | "none";
  readonly color?: string;
  readonly children: string;
}) {
  const colors = usePhoneColors();
  const cut = props.cut ?? "tail";
  return (
    <PhoneText
      size={13}
      weight="semibold"
      inControl
      {...(cut === "none" ? {} : { numberOfLines: 1, ellipsizeMode: cut })}
      color={props.color ?? colors.textMuted}
      style={{ flexShrink: props.shrinks ? 1 : 0, fontVariant: ["tabular-nums"] }}
    >
      {props.children}
    </PhoneText>
  );
}
