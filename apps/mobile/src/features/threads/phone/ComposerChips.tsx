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
const TOUCH_REACH = 8;
const CHIP_PADDING = 12;
const MODEL_ICON = 16;
const CHEVRON = 11;
/** The model's chip keeps enough room to remain readable before wrapping. */
const MODEL_MIN_WIDTH = Math.max(2 * (CHIP_PADDING + CHIP_GAP) + MODEL_ICON + CHEVRON, 112);

/**
 * What the message goes out with, under the text it belongs to, and how full the context is.
 * Chips wrap to a second line when narrow so the model never collapses to an icon.
 */
export function ComposerChipRow(props: {
  readonly model: ModelChipProps;
  /** Null outside a conversation. */
  readonly context: ContextTagProps | null;
  readonly note?: string | undefined;
  readonly followUp?: FollowUpProps | undefined;
  readonly children: ReactNode;
}) {
  const model = useModelControlText(props.model);
  const gt = useGT();
  const limited = props.followUp && props.followUp.choices.length < 2;
  return (
    <>
      <View
        style={{
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "center",
          columnGap: CHIP_GAP,
          rowGap: 2 * TOUCH_REACH,
          paddingHorizontal: 6,
          paddingVertical: TOUCH_REACH,
          // Reaches into the card's own edge, where the touch areas end.
          marginBottom: -6,
        }}
      >
        <View style={{ flexShrink: 1, minWidth: MODEL_MIN_WIDTH, maxWidth: "100%" }}>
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
        {props.followUp && !limited ? <FollowUpChip {...props.followUp} /> : null}
        {props.context ? <ContextTag {...props.context} /> : null}
      </View>
      {props.note ? <ComposerChipNote>{props.note}</ComposerChipNote> : null}
      {limited ? (
        <ComposerChipNote>{gt`It can't be told now, only when it's done`}</ComposerChipNote>
      ) : null}
    </>
  );
}

interface ContextTagProps {
  readonly window: ContextWindowSnapshot | null;
  readonly tps?: number | null;
  readonly onOpen: () => void;
}

function ContextTag(props: ContextTagProps) {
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
        flexGrow: 1,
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
        hitSlop={{ top: TOUCH_REACH, bottom: TOUCH_REACH }}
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
      hitSlop={{ top: TOUCH_REACH, bottom: TOUCH_REACH }}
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

function ComposerChipNote(props: { readonly children: string }) {
  const colors = usePhoneColors();
  return (
    <PhoneText
      size={13}
      color={colors.textMuted}
      style={{ paddingHorizontal: 12, paddingVertical: 8 }}
    >
      {props.children}
    </PhoneText>
  );
}

const FOLLOW_UP_ORDER: ReadonlyArray<ActiveTurnComposerAction> = ["steer", "queue", "restart"];

/** How a message reaches an agent at work. Each press goes on to the next way it can. */
interface FollowUpProps {
  readonly choices: ReadonlyArray<ActiveTurnComposerAction>;
  readonly chosen: ActiveTurnComposerAction;
  readonly onChoose: (choice: ActiveTurnComposerAction) => void;
}
function FollowUpChip(props: FollowUpProps) {
  const gt = useGT();
  const label = {
    steer: gt({ context: "how a message reaches an agent at work" })`Tell it now`,
    queue: gt({ context: "how a message reaches an agent at work" })`Tell it when it's done`,
    restart: gt({ context: "how a message reaches an agent at work" })`Stop and start over`,
  } satisfies Record<ActiveTurnComposerAction, string>;
  const ways = FOLLOW_UP_ORDER.filter((choice) => props.choices.includes(choice));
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
