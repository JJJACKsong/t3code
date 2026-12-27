import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react-native";
import { useEffect, useRef } from "react";
import {
  ScrollView,
  View,
  type LayoutChangeEvent,
  type LayoutRectangle,
  type ScrollViewInstance,
} from "react-native";

import { PhoneChip } from "../../../components/phone/PhoneChip";

/** Shows the edge of the chip before the chosen one, so it is clear there are more. */
const PEEK = 48;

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
  /** What the dot says of a machine, when it is not that something waits there. */
  readonly attentionLabel?: (machine: string) => string;
  /** False where a page is always one machine's. */
  readonly withAll?: boolean;
  readonly onSelect: (environmentId: EnvironmentId | null) => void;
}) {
  const gt = useGT();
  const { selectedEnvironmentId } = props;
  const strip = useRef<ScrollViewInstance>(null);
  const chips = useRef(new Map<EnvironmentId | null, LayoutRectangle>());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the native strip to the machine a swipe over the page chose
  useEffect(() => {
    const chip = chips.current.get(selectedEnvironmentId);
    if (chip) strip.current?.scrollTo({ x: chip.x - PEEK, animated: true });
  }, [selectedEnvironmentId]);
  const placed = (environmentId: EnvironmentId | null) => (event: LayoutChangeEvent) => {
    const { layout } = event.nativeEvent;
    const first = !chips.current.has(environmentId);
    chips.current.set(environmentId, layout);
    if (first && environmentId === selectedEnvironmentId) {
      strip.current?.scrollTo({ x: layout.x - PEEK, animated: false });
    }
  };
  if (props.environments.length < 2) return null;
  return (
    <ScrollView
      ref={strip}
      horizontal
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      accessibilityLabel={gt`Environments`}
      style={{ flexGrow: 0 }}
      contentContainerStyle={{ gap: 6, paddingHorizontal: 16, paddingBottom: 8 }}
    >
      {props.withAll === false ? null : (
        <View onLayout={placed(null)}>
          <PhoneChip
            label={gt({ context: "every machine" })`All`}
            selected={selectedEnvironmentId === null}
            onPress={() => props.onSelect(null)}
          />
        </View>
      )}
      {props.environments.map(({ environmentId, label, offline }) => {
        const waits = props.attentionEnvironmentIds.has(environmentId);
        const selected = selectedEnvironmentId === environmentId;
        return (
          <View key={environmentId} onLayout={placed(environmentId)}>
            <PhoneChip
              label={label}
              accessibilityLabel={
                waits
                  ? (props.attentionLabel?.(label) ??
                    gt`${{ machine: label }}, something waits for you`)
                  : offline
                    ? gt`${{ machine: label }}, not connected`
                    : undefined
              }
              dimmed={offline}
              dot={waits && !selected && selectedEnvironmentId !== null}
              selected={selected}
              onPress={() => props.onSelect(environmentId)}
            />
          </View>
        );
      })}
    </ScrollView>
  );
}
