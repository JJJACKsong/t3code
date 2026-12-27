import { useGT } from "gt-react-native";
import { Pressable, ScrollView } from "react-native";
import { SymbolView } from "../../components/ui/AppSymbol";
import { Chip } from "../../components/ui/Chip";
import { ListFilterMenu } from "../layout/workspace/ListFilterMenu";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  HomeListFilterMenuEnvironment,
  HomeListFilterMenuProject,
} from "./home-list-filter-menu";
import type { ThreadOrigin } from "./home-list-options";

export function ThreadListFilters(props: {
  readonly originFilter?:
    | {
        readonly value: ThreadOrigin;
        readonly change: (origin: ThreadOrigin) => void;
        readonly defaultValue?: ThreadOrigin;
      }
    | undefined;
  readonly environments: ReadonlyArray<HomeListFilterMenuEnvironment>;
  readonly projects: ReadonlyArray<HomeListFilterMenuProject>;
  readonly selectedEnvironmentId: EnvironmentId | null;
  readonly selectedProjectKey: string | null;
  readonly onEnvironmentChange: (environmentId: EnvironmentId | null) => void;
  readonly onProjectChange: (projectKey: string | null) => void;
  readonly roomSeats?: { readonly shown: boolean; readonly toggle: () => void } | undefined;
  readonly selectionActive?: boolean;
  readonly onToggleSelectionMode?: () => void;
  /** List padding the scroller bleeds through so pills start where row content does. */
  readonly gutter: number;
}) {
  const gt = useGT();
  const { themeAppearance } = useAppearancePreferences();
  const originFilter = props.originFilter;
  const defaultOrigin = originFilter?.defaultValue ?? "all";
  const originLabels: Record<ThreadOrigin, string> = {
    user: gt`Started by me`,
    agent: gt`Started by agents`,
    all: gt`All threads`,
  };
  const selectedEnvironment = props.environments.find(
    (environment) => environment.environmentId === props.selectedEnvironmentId,
  );
  const selectedProject = props.projects.find(
    (project) => project.key === props.selectedProjectKey,
  );
  const hasActiveFilters =
    (originFilter !== undefined && originFilter.value !== defaultOrigin) ||
    props.selectedEnvironmentId !== null ||
    props.selectedProjectKey !== null;
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={{ marginHorizontal: -props.gutter, overflow: "visible" }}
      contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 2, paddingBottom: 10, gap: 8 }}
    >
      {originFilter ? (
        <ListFilterMenu
          label={originLabels[originFilter.value]}
          accessibilityLabel={gt`Thread origin`}
          active={originFilter.value !== defaultOrigin}
          actions={(["user", "agent", "all"] as const).map((origin) => ({
            id: origin,
            title: originLabels[origin],
            state: originFilter.value === origin ? ("on" as const) : ("off" as const),
          }))}
          onSelect={(id) => {
            if (id === "user" || id === "agent" || id === "all") {
              originFilter.change(id);
            }
          }}
        />
      ) : null}
      <ListFilterMenu
        label={selectedEnvironment?.label ?? gt`All environments`}
        selectionIcon={selectedEnvironment?.icon}
        accessibilityLabel={gt`Filter threads by environment`}
        active={selectedEnvironment !== undefined}
        actions={[
          {
            id: "all",
            title: gt`All environments`,
            state: props.selectedEnvironmentId === null ? "on" : "off",
          },
          ...props.environments.map((environment) => ({
            id: JSON.stringify(environment.environmentId),
            title: environment.label,
            image: environment.icon,
            state:
              environment.environmentId === props.selectedEnvironmentId
                ? ("on" as const)
                : ("off" as const),
          })),
        ]}
        onSelect={(id) => {
          if (id === "all") props.onEnvironmentChange(null);
          else {
            const environment = props.environments.find(
              (candidate) => JSON.stringify(candidate.environmentId) === id,
            );
            if (environment) props.onEnvironmentChange(environment.environmentId);
          }
        }}
      />
      <ListFilterMenu
        label={selectedProject?.label ?? gt`All projects`}
        accessibilityLabel={gt`Filter threads by project`}
        active={selectedProject !== undefined}
        actions={[
          {
            id: "all",
            title: gt`All projects`,
            state: props.selectedProjectKey === null ? "on" : "off",
          },
          ...props.projects.map((project) => ({
            id: JSON.stringify(project.key),
            title: project.label,
            state: project.key === props.selectedProjectKey ? ("on" as const) : ("off" as const),
          })),
        ]}
        onSelect={(id) => {
          if (id === "all") props.onProjectChange(null);
          else {
            const project = props.projects.find(
              (candidate) => JSON.stringify(candidate.key) === id,
            );
            if (project) props.onProjectChange(project.key);
          }
        }}
      />
      {props.roomSeats ? (
        <Chip
          label={gt`Show room member threads`}
          icon="person.2"
          selected={props.roomSeats.shown}
          glass
          colorScheme={themeAppearance}
          onPress={props.roomSeats.toggle}
        />
      ) : null}
      {hasActiveFilters ? (
        <Pressable
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel={gt`Reset thread filters`}
          className="h-8 w-8 items-center justify-center"
          onPress={() => {
            if (originFilter && originFilter.value !== defaultOrigin) {
              originFilter.change(defaultOrigin);
            }
            props.onEnvironmentChange(null);
            props.onProjectChange(null);
          }}
        >
          <SymbolView name="xmark.circle.fill" size={18} tintColorClassName="accent-icon-muted" />
        </Pressable>
      ) : null}
      {props.onToggleSelectionMode ? (
        <Chip
          label={gt({ context: "verb, enters multi-select mode for threads" })`Select`}
          accessibilityLabel={props.selectionActive ? gt`Cancel selection` : gt`Select threads`}
          icon="checkmark.circle"
          selected={props.selectionActive}
          glass
          colorScheme={themeAppearance}
          onPress={props.onToggleSelectionMode}
        />
      ) : null}
    </ScrollView>
  );
}
