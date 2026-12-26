import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react-native";
import { useEffect } from "react";
import { Pressable, ScrollView, View } from "react-native";
import Animated, {
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from "react-native-reanimated";

import { PhoneText } from "./PhoneText";
import { FAST_SPRING, tapHaptic, usePhoneColors } from "./phoneTheme";

export interface StripEnvironment {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly offline: boolean;
}

/** The machines a page covers. Each names itself, and a dot marks one that waits elsewhere. */
export function EnvironmentStrip(props: {
  readonly environments: ReadonlyArray<StripEnvironment>;
  readonly selectedEnvironmentId: EnvironmentId | null;
  readonly attentionEnvironmentIds: ReadonlySet<EnvironmentId>;
  readonly onSelect: (environmentId: EnvironmentId | null) => void;
}) {
  const gt = useGT();
  const { selectedEnvironmentId } = props;
  if (props.environments.length < 2) return null;
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      accessibilityLabel={gt`Environments`}
      style={{ flexGrow: 0 }}
      contentContainerStyle={{ gap: 6, paddingHorizontal: 16, paddingBottom: 4 }}
    >
      <Pill
        label={gt({ context: "every machine" })`All`}
        selected={selectedEnvironmentId === null}
        onPress={() => props.onSelect(null)}
      />
      {props.environments.map(({ environmentId, label, offline }) => {
        const waits = props.attentionEnvironmentIds.has(environmentId);
        const selected = selectedEnvironmentId === environmentId;
        return (
          <Pill
            key={environmentId}
            label={label}
            accessibilityLabel={
              waits
                ? gt`${{ machine: label }}, something waits for you`
                : offline
                  ? gt`${{ machine: label }}, not connected`
                  : undefined
            }
            dimmed={offline}
            dot={waits && !selected && selectedEnvironmentId !== null}
            selected={selected}
            onPress={() => props.onSelect(environmentId)}
          />
        );
      })}
    </ScrollView>
  );
}

function Pill(props: {
  readonly label: string;
  readonly accessibilityLabel?: string;
  readonly selected: boolean;
  readonly dimmed?: boolean;
  readonly dot?: boolean;
  readonly onPress: () => void;
}) {
  const colors = usePhoneColors();
  const { selected } = props;
  const shape = useSharedValue(selected ? 1 : 0);
  const scale = useSharedValue(1);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- springs the pill's native shape when a tap or a swipe selects it
  useEffect(() => {
    if ((shape.get() === 1) === selected) return;
    shape.set(withSpring(selected ? 1 : 0, FAST_SPRING));
    if (selected) {
      scale.set(withSequence(withTiming(0.88, { duration: 0 }), withSpring(1, FAST_SPRING)));
    }
  }, [scale, selected, shape]);
  const morph = useAnimatedStyle(() => ({
    borderRadius: interpolate(shape.get(), [0, 1], [18, 12]),
    transform: [{ scale: scale.get() }],
  }));
  return (
    <View>
      <Animated.View style={[{ backgroundColor: selected ? colors.accent : colors.card }, morph]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={props.accessibilityLabel}
          accessibilityState={{ selected }}
          hitSlop={{ top: 6, bottom: 6 }}
          onPress={() => {
            tapHaptic();
            props.onPress();
          }}
          style={{ minHeight: 36, paddingHorizontal: 15, justifyContent: "center" }}
        >
          <PhoneText
            size={14}
            weight="semibold"
            inControl
            numberOfLines={1}
            color={selected ? colors.onAccent : colors.textMuted}
            style={{ maxWidth: 180, opacity: props.dimmed && !selected ? 0.6 : 1 }}
          >
            {props.label}
          </PhoneText>
        </Pressable>
      </Animated.View>
      {props.dot ? (
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            right: 1,
            top: 0,
            width: 13,
            height: 13,
            borderRadius: 7,
            borderWidth: 2,
            borderColor: colors.surface,
            backgroundColor: colors.primary,
          }}
        />
      ) : null}
    </View>
  );
}
