import type { MenuAction } from "@react-native-menu/menu";
import { collapseHomePath } from "@t3tools/shared/fileLinks";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { useWindowDimensions, View } from "react-native";

import { PhoneSheetWindow } from "../../../components/phone/PhoneSheetWindow";
import { SheetTitle } from "../../../components/phone/SheetAction";
import type { SheetListRow } from "../../../components/phone/SheetList";
import { useProjects } from "../../../state/entities";
import { ListFilterMenu } from "../../layout/workspace/ListFilterMenu";
import type { PullRequestFilterMenu } from "../../pull-requests/PullRequestListFilters";
import { MACHINE_SHEET_HEIGHT, MachinePages, ProjectMark, useMachines } from "./MachinePages";

/** All filters of a list. The projects of several machines get a sheet that shows one at a time. */
export function MoreFilters(props: {
  readonly menu: PullRequestFilterMenu;
  readonly active: boolean;
}) {
  const gt = useGT();
  const { actions, onSelect, projects } = props.menu;
  const [choosing, setChoosing] = useState(false);
  const machines = new Set([...projects.byActionId.values()].map((it) => it.environmentId));
  const choices = actions.find(({ id }) => id === projects.menuId);
  const apart = machines.size > 1 && choices !== undefined;
  return (
    <>
      <ListFilterMenu
        icon
        label={gt`More filters`}
        active={props.active}
        accessibilityLabel={gt`More filters`}
        actions={
          apart
            ? actions.map((action) =>
                action === choices ? { id: action.id, title: action.title } : action,
              )
            : actions
        }
        onSelect={(id) => {
          if (apart && id === projects.menuId) setChoosing(true);
          else onSelect(id);
        }}
      />
      <PhoneSheetWindow
        open={choosing}
        label={gt`Filter by project`}
        onClose={() => setChoosing(false)}
        header={<SheetTitle>{gt`Filter by project`}</SheetTitle>}
      >
        <ProjectChoices
          actions={choices?.subactions ?? []}
          projectOf={projects.byActionId}
          onSelect={(id) => {
            setChoosing(false);
            onSelect(id);
          }}
        />
      </PhoneSheetWindow>
    </>
  );
}

function ProjectChoices(props: {
  readonly actions: ReadonlyArray<MenuAction>;
  readonly projectOf: PullRequestFilterMenu["projects"]["byActionId"];
  readonly onSelect: (id: string) => void;
}) {
  const window = useWindowDimensions();
  const machines = useMachines();
  const known = useProjects();
  const rows = props.actions.map((action) => {
    const ref = props.projectOf.get(action.id ?? "");
    const project = known.find(
      (candidate) => candidate.environmentId === ref?.environmentId && candidate.id === ref.id,
    );
    const row: SheetListRow = {
      key: action.id ?? action.title,
      title: project?.title ?? action.title,
      detail: project ? collapseHomePath(project.workspaceRoot) : undefined,
      leading: project ? <ProjectMark project={project} /> : undefined,
      selected: action.state === "on",
      onPress: () => props.onSelect(action.id ?? ""),
    };
    return { row, environmentId: ref?.environmentId };
  });
  const chosenOn = machines.find(({ environmentId }) =>
    rows.some((choice) => choice.row.selected && choice.environmentId === environmentId),
  )?.environmentId;
  return (
    <View style={{ height: window.height * MACHINE_SHEET_HEIGHT, marginHorizontal: -16 }}>
      <MachinePages
        machines={machines}
        startOn={[chosenOn]}
        chosenOn={chosenOn ?? null}
        paddingBottom={16}
        rowsOf={(machine) =>
          rows.flatMap(({ row, environmentId }) =>
            environmentId === undefined || environmentId === machine.environmentId ? [row] : [],
          )
        }
      />
    </View>
  );
}
