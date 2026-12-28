import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import type { ActiveTurnComposerAction } from "@t3tools/client-runtime/state/composer-dispatch";
import { useGT } from "gt-react-native";
import type { ComponentProps, ReactNode } from "react";
import { Pressable, View } from "react-native";

import { useModelControlText } from "../../../components/ComposerModelControl";
import { PhoneText } from "../../../components/phone/PhoneText";
import { tapHaptic, usePhoneColors } from "../../../components/phone/phoneTheme";
import { PressMorph } from "../../../components/phone/PressMorph";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { buildContextWindowPillModel, contextUsageLabel } from "../../usage/thread-token-analytics";

type ModelChipProps = Parameters<typeof useModelControlText>[0] & {
  readonly disabled?: boolean;
  readonly onPress: () => void;
};

const LABEL_SIZE = 13;
const CHIP_GAP = 6;
const CHIP_PADDING = 12;
const MODEL_ICON = 16;
const CHEVRON = 11;
/** The model's chip once its whole name is gone. */
const MODEL_EDGES = 2 * (CHIP_PADDING + CHIP_GAP) + MODEL_ICON + CHEVRON;

/**
 * What the message goes out with, under the text it belongs to, and how full the context is. Where
 * the row is short the model gives way, its settings first.
 */
export function ComposerChipRow(props: {
  readonly model: ModelChipProps;
  /** Null outside a conversation. */
  readonly context: ContextTagProps | null;
  /** The children take all the room there is. */
  readonly full: boolean;
  readonly children: ReactNode;
}) {
  const model = useModelControlText(props.model);
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: CHIP_GAP,
        paddingHorizontal: 6,
        paddingVertical: 8,
        // Reaches into the card's own edge, where the touch areas end.
        marginBottom: -6,
      }}
    >
      <View style={{ flexShrink: 100, minWidth: MODEL_EDGES }}>
        <ComposerChip
          label={model.name ? `${model.name} · ${model.model}` : model.model}
          {...(model.traits ? { detail: model.traits } : {})}
          accessibilityLabel={model.accessibilityLabel}
          icon={model.renderIcon(MODEL_ICON)}
          disabled={props.model.disabled === true}
          opens
          onPress={props.model.onPress}
        />
      </View>
      {props.children}
      {props.context ? <ContextTag {...props.context} grows={!props.full} /> : null}
    </View>
  );
}

interface ContextTagProps {
  readonly window: ContextWindowSnapshot | null;
  readonly tps?: number | null;
  readonly onOpen: () => void;
}

function ContextTag(props: ContextTagProps & { readonly grows: boolean }) {
  const gt = useGT();
  const colors = usePhoneColors();
  const usage = buildContextWindowPillModel(props.window);
  const label = contextUsageLabel(usage);
  const rate =
    props.tps != null && Number.isFinite(props.tps) && props.tps >= 0 ? props.tps.toFixed(1) : null;
  if (label === null && rate === null) return null;
  const contextA11y =
    label === null
      ? null
      : label.used === null
        ? gt`Context, ${{ size: label.size }} in total`
        : label.size === null
          ? gt`Context ${{ used: label.used }} used`
          : gt`Context ${{ used: label.used }} used, ${{ size: label.size }} in total`;
  const tpsText = rate === null ? null : `${rate} TPS`;
  const accessibilityLabel =
    contextA11y && tpsText ? `${contextA11y}, ${tpsText}` : (contextA11y ?? tpsText ?? undefined);
  return (
    <View
      style={{
        flexGrow: props.grows ? 1 : 0,
        flexShrink: 1,
        minWidth: 48,
        alignItems: "flex-end",
      }}
    >
      <Pressable
        testID="phone-context-tag"
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        accessibilityHint={gt`Open thread token analytics`}
        hitSlop={{ top: 8, bottom: 8 }}
        onPress={() => {
          tapHaptic();
          props.onOpen();
        }}
        style={({ pressed }) => ({
          minWidth: 48,
          minHeight: 32,
          alignItems: "flex-end",
          justifyContent: "center",
          paddingHorizontal: CHIP_GAP,
          opacity: pressed ? 0.6 : 1,
        })}
      >
        {/* Wrap right-aligned so narrow phones keep both context usage and TPS readable without truncation. */}
        <View
          style={{
            flexDirection: "row",
            flexWrap: "wrap",
            justifyContent: "flex-end",
            alignItems: "center",
            columnGap: CHIP_GAP,
          }}
        >
          {label ? (
            <PhoneText
              size={LABEL_SIZE}
              inControl
              numberOfLines={1}
              color={
                { normal: colors.textMuted, warning: colors.warning, error: colors.danger }[
                  usage.tone
                ]
              }
              style={{ fontVariant: ["tabular-nums"] }}
            >
              {label.text}
            </PhoneText>
          ) : null}
          {tpsText ? (
            <PhoneText
              size={LABEL_SIZE}
              inControl
              numberOfLines={1}
              color={colors.textMuted}
              style={{ fontVariant: ["tabular-nums"] }}
            >
              {tpsText}
            </PhoneText>
          ) : null}
        </View>
      </Pressable>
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
      style={{ flexShrink: props.wraps ? 1 : 0, minWidth: 48 }}
      contentStyle={{
        minHeight: 32,
        flexDirection: "row",
        gap: CHIP_GAP,
        paddingHorizontal: CHIP_PADDING,
      }}
    >
      {props.icon}
      <PhoneText
        size={LABEL_SIZE}
        weight="semibold"
        inControl
        numberOfLines={props.wraps ? 2 : 1}
        color={color}
        style={{ flexShrink: 1 }}
      >
        {props.label}
        {props.detail ? (
          <PhoneText size={LABEL_SIZE} inControl color={props.selected ? color : colors.textMuted}>
            {`  ${props.detail}`}
          </PhoneText>
        ) : null}
      </PhoneText>
      {props.opens ? (
        <SymbolView
          name="chevron.down"
          size={CHEVRON}
          type="monochrome"
          tintColor={colors.textMuted}
        />
      ) : null}
    </PressMorph>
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
