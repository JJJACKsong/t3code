import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react-native";
import { ScrollView } from "react-native";

import { PhoneChip } from "../../../components/phone/PhoneChip";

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
      contentContainerStyle={{ gap: 6, paddingHorizontal: 16, paddingBottom: 8 }}
    >
      <PhoneChip
        label={gt({ context: "every machine" })`All`}
        selected={selectedEnvironmentId === null}
        onPress={() => props.onSelect(null)}
      />
      {props.environments.map(({ environmentId, label, offline }) => {
        const waits = props.attentionEnvironmentIds.has(environmentId);
        const selected = selectedEnvironmentId === environmentId;
        return (
          <PhoneChip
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
