import { useAtomValue } from "@effect/atom-react";
import { startingMachine } from "@t3tools/client-runtime/state/machine-projects";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";
import { ScrollView } from "react-native-gesture-handler";

import { OfflinePage } from "../../../components/phone/OfflineBar";
import { SheetList, type SheetListRow } from "../../../components/phone/SheetList";
import { ProjectFavicon } from "../../../components/ProjectFavicon";
import { EmptyState } from "../../../components/ui/EmptyState";
import { mobilePreferencesAtom } from "../../../state/preferences";
import { threadListEnvironmentsAtom } from "../../../state/presentation";
import { useWorkspaceEnvironments } from "../../../state/workspace";
import { homeListFilterEnvironments } from "../../home/home-list-filter-menu";
import { EnvironmentPager } from "../../home/phone/EnvironmentPager";
import { EnvironmentStrip, type StripEnvironment } from "../../home/phone/EnvironmentStrip";

/** The share of the window a sheet that chooses among machines takes, whichever one it shows. */
export const MACHINE_SHEET_HEIGHT = 0.62;

/** The user's machines in Home's order, those out of reach too. */
export function useMachines(): ReadonlyArray<StripEnvironment> {
  const kinds = useAtomValue(threadListEnvironmentsAtom, (state) => state.machineByEnvironmentId);
  return homeListFilterEnvironments(useWorkspaceEnvironments(), kinds).map(
    ({ environmentId, label, connectionState }) => ({
      environmentId,
      label,
      offline: connectionState !== "connected",
    }),
  );
}

/** One page of rows per machine. Going to another machine chooses nothing; only a row does. */
export function MachinePages(props: {
  readonly machines: ReadonlyArray<StripEnvironment>;
  /** The machines it would open on, the best first; the last used one comes after them. */
  readonly startOn: ReadonlyArray<string | null | undefined>;
  /** Where the chosen project is; its machine gets the dot. */
  readonly chosenOn: EnvironmentId | null;
  readonly rowsOf: (machine: StripEnvironment) => ReadonlyArray<SheetListRow>;
  readonly paddingBottom: number;
}) {
  const gt = useGT();
  const { chosenOn, machines } = props;
  const [viewed, setViewed] = useState<EnvironmentId | null>(null);
  const lastUsed = useAtomValue(mobilePreferencesAtom, (preferences) =>
    AsyncResult.isSuccess(preferences)
      ? preferences.value.lastThreadProject?.environmentId
      : undefined,
  );
  const shown = startingMachine(machines, [viewed, ...props.startOn, lastUsed]);
  const machine = machines.find(({ environmentId }) => environmentId === shown);
  const rows = machine && !machine.offline ? props.rowsOf(machine) : [];
  return (
    <View style={{ flex: 1 }}>
      <EnvironmentStrip
        withAll={false}
        environments={machines}
        selectedEnvironmentId={shown}
        attentionEnvironmentIds={new Set(chosenOn ? [chosenOn] : [])}
        attentionLabel={(label) => gt`${{ machine: label }}, the chosen project is there`}
        onSelect={setViewed}
      />
      <EnvironmentPager
        withAll={false}
        environmentIds={machines.map(({ environmentId }) => environmentId)}
        selectedEnvironmentId={shown}
        enabled
        onChange={setViewed}
      >
        {!machine ? null : machine.offline ? (
          <OfflinePage environmentId={machine.environmentId} />
        ) : rows.length === 0 ? (
          <EmptyState
            variant="plain"
            icon="folder"
            title={gt`No projects here yet`}
            detail={gt`${{ machine: machine.label }} has no project to choose.`}
          />
        ) : (
          <MachineRows
            key={machine.environmentId}
            rows={rows}
            paddingBottom={props.paddingBottom}
          />
        )}
      </EnvironmentPager>
    </View>
  );
}

export function MachineRows(props: {
  readonly rows: ReadonlyArray<SheetListRow>;
  readonly paddingBottom: number;
}) {
  return (
    <ScrollView
      style={{ flex: 1 }}
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: props.paddingBottom }}
    >
      <SheetList rows={props.rows} />
    </ScrollView>
  );
}

export function ProjectMark(props: {
  readonly project: EnvironmentProject;
  /** Its other folders, whose icon it may borrow. */
  readonly folders?: ReadonlyArray<EnvironmentProject>;
}) {
  const { project } = props;
  return (
    <ProjectFavicon
      environmentId={project.environmentId}
      faviconPath={project.faviconPath}
      projectIcon={project.projectIcon}
      size={24}
      projectTitle={project.title}
      workspaceRoot={project.workspaceRoot}
      fallbackProjects={props.folders?.filter((other) => other !== project)}
    />
  );
}
