import { useAtomValue } from "@effect/atom-react";
import { useFocusEffect } from "@react-navigation/native";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  machineProjectMatches,
  machineProjects,
  type MachineProject,
} from "@t3tools/client-runtime/state/machine-projects";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { collapseHomePath } from "@t3tools/shared/fileLinks";
import { part, plural, useGT, useMessages } from "gt-react-native";
import { useCallback, useRef, useState } from "react";
import { View } from "react-native";

import { PhoneIconButton } from "../../../components/phone/PhoneIconButton";
import { PhoneText } from "../../../components/phone/PhoneText";
import type { SheetListRow } from "../../../components/phone/SheetList";
import { usePhoneColors } from "../../../components/phone/phoneTheme";
import * as Dialog from "../../../components/ui/Dialog";
import { EmptyState } from "../../../components/ui/EmptyState";
import { useHardwareBack } from "../../../lib/backHandler";
import { scopedProjectKey } from "../../../lib/scopedEntities";
import { useProjects, useServerConfigs, useThreadShells } from "../../../state/entities";
import { projectGroupingModeAtom } from "../../../state/project-grouping";
import { projectEnvironment } from "../../../state/projects";
import { useAtomCommand } from "../../../state/use-atom-command";
import type { StripEnvironment } from "../../home/phone/EnvironmentStrip";
import { MachinePages, MachineRows, ProjectMark, useMachines } from "./MachinePages";

/**
 * Where new work goes: a machine, and one of its projects. Looking at another machine chooses
 * nothing; only a row does. What is typed is looked for on every machine.
 */
export function ProjectPicker(props: {
  /** Open on phones: leaving the folders of a project comes before leaving the picker. */
  readonly active: boolean;
  readonly selected: Pick<EnvironmentProject, "environmentId" | "id"> | null;
  /** The machines it would open on, the best first; the last used one comes after them. */
  readonly startOn: ReadonlyArray<string | null | undefined>;
  readonly query?: string;
  readonly disabled?: boolean;
  readonly paddingBottom: number;
  readonly onChoose: (project: EnvironmentProject) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { selected } = props;
  const projects = useProjects();
  const threads = useThreadShells();
  const configs = useServerConfigs();
  const projectGroupingMode = useAtomValue(projectGroupingModeAtom);
  const machines = useMachines();
  const [opened, setOpened] = useState<{
    readonly environmentId: EnvironmentId;
    readonly key: string;
    /** What was typed then: typing on leaves the folders. */
    readonly query: string;
  } | null>(null);

  const noProjectOn = useNoProject(props.onChoose);
  const choose = (project: EnvironmentProject) => {
    noProjectOn.cancel();
    props.onChoose(project);
  };

  const projectsOf = (environmentId: EnvironmentId) =>
    machineProjects(
      {
        environmentId,
        projects,
        threads,
        projectGroupingMode,
        scratchWorkspaceRoot: configs.get(environmentId)?.scratchWorkspaceRoot,
      },
      m,
    );
  const query = props.query?.trim() ?? "";
  const searching = query !== "";
  const openedProject =
    opened?.query === query &&
    projectsOf(opened.environmentId).find(({ key }) => key === opened.key);
  useHardwareBack(props.active && Boolean(openedProject), () => {
    setOpened(null);
    return true;
  });

  const isSelected = (project: EnvironmentProject) =>
    project.environmentId === selected?.environmentId && project.id === selected.id;
  const rowOf = (on: StripEnvironment, project: MachineProject): SheetListRow => {
    const [usual] = project.folders;
    const several = project.folders.length > 1;
    const place = several
      ? gt`${plural(
          { count: project.folders.length },
          { other: part`${{ count: project.folders.length }} workspaces` },
        )}`
      : collapseHomePath(usual.workspaceRoot);
    return {
      key: `${on.environmentId}:${project.key}`,
      title: project.title,
      detail: !searching
        ? place
        : on.offline
          ? gt`${{ machine: on.label }}, not connected`
          : `${on.label} · ${place}`,
      leading: <ProjectMark project={usual} folders={project.folders} />,
      selected: project.folders.some(isSelected),
      disabled: props.disabled === true || on.offline,
      opens: several,
      onPress: () =>
        several
          ? setOpened({ environmentId: on.environmentId, key: project.key, query })
          : choose(usual),
    };
  };
  if (openedProject) {
    const on = machines.find(({ environmentId }) => environmentId === opened.environmentId);
    return (
      <View style={{ flex: 1 }}>
        <FoldersTitle title={openedProject.title} onBack={() => setOpened(null)} />
        <MachineRows
          paddingBottom={props.paddingBottom}
          rows={openedProject.folders.map((folder) => ({
            key: scopedProjectKey(folder.environmentId, folder.id),
            title: folder.title,
            detail: [searching ? on?.label : null, collapseHomePath(folder.workspaceRoot)]
              .filter(Boolean)
              .join(" · "),
            leading: <ProjectMark project={folder} folders={openedProject.folders} />,
            selected: isSelected(folder),
            disabled: props.disabled === true || on?.offline !== false,
            onPress: () => choose(folder),
          }))}
        />
      </View>
    );
  }
  if (searching) {
    const found = machines.flatMap((on) =>
      projectsOf(on.environmentId)
        .filter((project) => machineProjectMatches(project, query))
        .map((project) => rowOf(on, project)),
    );
    return found.length > 0 ? (
      <MachineRows rows={found} paddingBottom={props.paddingBottom} />
    ) : (
      <EmptyState
        variant="plain"
        icon="magnifyingglass"
        title={gt`No matching projects`}
        detail={gt`Try a different project name or workspace path.`}
      />
    );
  }

  return (
    <MachinePages
      machines={machines}
      startOn={props.startOn}
      chosenOn={selected?.environmentId ?? null}
      paddingBottom={props.paddingBottom}
      rowsOf={(on) => {
        const scratchRoot = configs.get(on.environmentId)?.scratchWorkspaceRoot;
        const rows = projectsOf(on.environmentId).map((project) => rowOf(on, project));
        if (scratchRoot == null) return rows;
        const noProject: SheetListRow = {
          key: "no-project",
          title: gt`No project`,
          detail: gt`Start a task without a project`,
          icon: "text.bubble",
          selected: projects.some(
            (project) =>
              isSelected(project) &&
              project.environmentId === on.environmentId &&
              isScratchProject(project, scratchRoot),
          ),
          disabled: props.disabled === true || noProjectOn.preparing,
          onPress: () => void noProjectOn.open(on.environmentId),
        };
        return [noProject, ...rows];
      }}
    />
  );
}

/** Work without a project goes into a folder its machine makes on demand. */
function useNoProject(onReady: (project: EnvironmentProject) => void) {
  const gt = useGT();
  const m = useMessages();
  const openScratch = useAtomCommand(projectEnvironment.openScratch, { reportFailure: false });
  const [preparing, setPreparing] = useState(false);
  // Another choice, or leaving, comes before a folder that is still being made.
  const request = useRef(0);
  const cancel = useCallback(() => {
    request.current += 1;
    setPreparing(false);
  }, []);
  useFocusEffect(useCallback(() => cancel, [cancel]));
  const open = async (environmentId: EnvironmentId) => {
    const own = ++request.current;
    setPreparing(true);
    const result = await openScratch({ environmentId, input: {} });
    if (request.current !== own) return;
    setPreparing(false);
    if (result._tag === "Success") onReady(result.value);
    else if (!isAtomCommandInterrupted(result)) {
      Dialog.alert(
        gt`Could not start without a project`,
        errorDisplayMessage(squashAtomCommandFailure(result), m) ??
          gt`The folder for threads without a project could not be created.`,
      );
    }
  };
  return { preparing, open, cancel };
}

function FoldersTitle(props: { readonly title: string; readonly onBack: () => void }) {
  const gt = useGT();
  const colors = usePhoneColors();
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        paddingHorizontal: 16,
        paddingBottom: 10,
      }}
    >
      <PhoneIconButton
        accessibilityLabel={gt`Back`}
        icon="chevron.left"
        variant="tonal"
        onPress={props.onBack}
      />
      <PhoneText
        size={16}
        weight="bold"
        accessibilityRole="header"
        color={colors.text}
        style={{ flex: 1 }}
      >
        {props.title}
      </PhoneText>
    </View>
  );
}
