import type { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { ScrollView, View } from "react-native";

import { Chip } from "../../components/ui/Chip";
import type { HomeListFilterMenuEnvironment } from "../home/home-list-filter-menu";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";

export function EnvironmentScopeBar(props: {
  readonly environments: ReadonlyArray<
    Pick<HomeListFilterMenuEnvironment, "environmentId" | "label">
  >;
  readonly selectedEnvironmentId: EnvironmentId | null;
  readonly onEnvironmentChange: (environmentId: EnvironmentId | null) => void;
  /** List padding the scroller bleeds through so pills align with row content. */
  readonly gutter?: number;
  readonly pane?: "screen" | "sidebar";
}) {
  const gt = useGT();
  const { themeAppearance } = useAppearancePreferences();

  if (props.environments.length < 2) {
    return null;
  }

  const gutter = props.gutter ?? 0;
  const sidebarPane = props.pane === "sidebar";
  const allSelected = props.selectedEnvironmentId === null;

  return (
    <View testID="environment-scope-bar">
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={gutter > 0 ? { marginHorizontal: -gutter } : undefined}
        contentContainerStyle={{
          gap: 8,
          paddingHorizontal: sidebarPane ? 12 : 20,
          paddingTop: 2,
          paddingBottom: 8,
        }}
      >
        <Chip
          label={gt("All", { $context: "all environments scope chip" })}
          accessibilityLabel={gt("All environments")}
          selected={allSelected}
          glass
          colorScheme={themeAppearance}
          onPress={() => props.onEnvironmentChange(null)}
        />
        {props.environments.map((environment) => {
          const selected = props.selectedEnvironmentId === environment.environmentId;
          return (
            <Chip
              key={environment.environmentId}
              label={environment.label}
              accessibilityLabel={environment.label}
              selected={selected}
              glass
              colorScheme={themeAppearance}
              onPress={() => props.onEnvironmentChange(environment.environmentId)}
            />
          );
        })}
      </ScrollView>
    </View>
  );
}
