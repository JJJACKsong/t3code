import type { ActiveTurnComposerAction } from "@t3tools/client-runtime/state/composer-dispatch";
import { useGT } from "gt-react-native";
import type { ComponentProps, ReactNode } from "react";
import { View } from "react-native";

import { useModelControlText } from "../../../components/ComposerModelControl";
import { PhoneText } from "../../../components/phone/PhoneText";
import { usePhoneColors } from "../../../components/phone/phoneTheme";
import { PressMorph } from "../../../components/phone/PressMorph";
import { SymbolView } from "../../../components/ui/AppSymbol";

/** What the message goes out with, under the text it belongs to. */
export function ComposerChipRow(props: { readonly children: ReactNode }) {
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        paddingHorizontal: 6,
        paddingVertical: 8,
        // Reaches into the card's own edge, where the touch areas end.
        marginBottom: -6,
      }}
    >
      {props.children}
    </View>
  );
}

export function ComposerChip(props: {
  readonly label: string;
  readonly detail?: string;
  readonly accessibilityLabel?: string;
  readonly accessibilityHint?: string;
  readonly icon?: ReactNode;
  readonly selected?: boolean;
  readonly disabled?: boolean;
  /** Gives up its width before its neighbours do. */
  readonly shrinks?: boolean;
  /** Takes a second line before its label is cut. */
  readonly wraps?: boolean;
  readonly opens?: boolean;
  readonly onPress: () => void;
}) {
  const colors = usePhoneColors();
  const color = props.selected ? colors.onAccent : colors.text;
  return (
    <PressMorph
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      {...(props.accessibilityHint ? { accessibilityHint: props.accessibilityHint } : {})}
      {...(props.selected === undefined
        ? {}
        : { accessibilityState: { selected: props.selected } })}
      backgroundColor={props.selected ? colors.accent : colors.raised}
      radius={props.selected ? 11 : 16}
      pressedRadius={8}
      disabled={props.disabled === true}
      hitSlop={{ top: 8, bottom: 8 }}
      onPress={props.onPress}
      style={{ flexShrink: props.shrinks ? 100 : props.wraps ? 1 : 0, minWidth: 48 }}
      contentStyle={{ minHeight: 32, flexDirection: "row", gap: 6, paddingHorizontal: 12 }}
    >
      {props.icon}
      <PhoneText
        size={13}
        weight="semibold"
        inControl
        numberOfLines={props.wraps ? 2 : 1}
        color={color}
        style={{ flexShrink: 1 }}
      >
        {props.label}
        {props.detail ? (
          <PhoneText size={13} inControl color={props.selected ? color : colors.textMuted}>
            {`  ${props.detail}`}
          </PhoneText>
        ) : null}
      </PhoneText>
      {props.opens ? (
        <SymbolView name="chevron.down" size={11} type="monochrome" tintColor={colors.textMuted} />
      ) : null}
    </PressMorph>
  );
}

export function ModelChip(
  props: Parameters<typeof useModelControlText>[0] & {
    readonly disabled?: boolean;
    readonly onPress: () => void;
  },
) {
  const text = useModelControlText(props);
  return (
    <ComposerChip
      label={text.name ? `${text.name} · ${text.model}` : text.model}
      {...(text.traits ? { detail: text.traits } : {})}
      accessibilityLabel={text.accessibilityLabel}
      icon={text.renderIcon(16)}
      disabled={props.disabled === true}
      shrinks
      opens
      onPress={props.onPress}
    />
  );
}

export function CompactChip(
  props: Pick<
    ComponentProps<typeof ComposerChip>,
    "label" | "accessibilityLabel" | "accessibilityHint" | "selected" | "disabled" | "onPress"
  >,
) {
  const colors = usePhoneColors();
  return (
    <ComposerChip
      {...props}
      icon={
        <SymbolView
          name="arrow.down.right.and.arrow.up.left"
          size={14}
          type="monochrome"
          tintColor={props.selected ? colors.onAccent : colors.textMuted}
        />
      }
    />
  );
}

export function ComposerChipNote(props: { readonly children: string }) {
  const colors = usePhoneColors();
  return (
    <PhoneText size={13} numberOfLines={2} color={colors.textMuted} style={{ flex: 1 }}>
      {props.children}
    </PhoneText>
  );
}

const FOLLOW_UP_ORDER: ReadonlyArray<ActiveTurnComposerAction> = ["steer", "queue", "restart"];

/** How a message reaches an agent at work. Each press goes on to the next way it can. */
export function FollowUpChip(props: {
  readonly choices: ReadonlyArray<ActiveTurnComposerAction>;
  readonly chosen: ActiveTurnComposerAction;
  readonly onChoose: (choice: ActiveTurnComposerAction) => void;
}) {
  const gt = useGT();
  const label = {
    steer: gt({ context: "how a message reaches an agent at work" })`Tell it now`,
    queue: gt({ context: "how a message reaches an agent at work" })`Tell it when it's done`,
    restart: gt({ context: "how a message reaches an agent at work" })`Stop and start over`,
  } satisfies Record<ActiveTurnComposerAction, string>;
  const ways = FOLLOW_UP_ORDER.filter((choice) => props.choices.includes(choice));
  if (ways.length < 2) {
    return <ComposerChipNote>{gt`It can't be told now, only when it's done`}</ComposerChipNote>;
  }
  const next = ways[(ways.indexOf(props.chosen) + 1) % ways.length] ?? props.chosen;
  return (
    <ComposerChip
      label={label[props.chosen]}
      accessibilityHint={gt`Changes to: ${{ way: label[next] }}`}
      wraps
      opens
      onPress={() => props.onChoose(next)}
    />
  );
}
