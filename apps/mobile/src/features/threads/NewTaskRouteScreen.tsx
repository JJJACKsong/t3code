import { isDraftThreadRoute } from "./thread-route-state";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { msg, T, useGT, useMessages } from "gt-react-native";
import * as Dialog from "../../components/ui/Dialog";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { NavigationRow } from "../../components/ui/NavigationRow";
import { AppBar } from "../../components/ui/AppBar";
import {
  StackActions,
  useFocusEffect,
  useIsFocused,
  useNavigation,
  type StaticScreenProps,
} from "@react-navigation/native";
import { SymbolView } from "../../components/ui/AppSymbol";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId } from "@t3tools/contracts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Platform, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { cn } from "../../lib/cn";
import { runtimeConnectionErrorText } from "../connection/environmentStatusText";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { Button } from "../../components/ui/Button";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { AppText as Text } from "../../components/ui/AppText";
import { ProjectFavicon } from "../../components/ProjectFavicon";
import { useProjects, useServerConfigs, useThreadShells } from "../../state/entities";
import { projectEnvironment } from "../../state/projects";
import { useAtomCommand } from "../../state/use-atom-command";
import { retargetSavedNewTaskDraft } from "../../state/use-composer-drafts";
import { useRemoteConnectionStatus } from "../../state/use-remote-environment-registry";
import type { WorkspaceState } from "../../state/workspaceModel";
import type { MessageResolver } from "../../i18n/messages";
import { useWorkspaceState } from "../../state/workspace";
import { useHomeListOptions } from "../home/home-list-options";

import { useIncomingShare } from "../sharing/IncomingShareProvider";
import { useNewTaskFlow } from "./new-task-flow-provider";
import { resolveNewTaskScratchOption } from "./new-task-project-selection";
import {
  planMobileNewTaskPicker,
  resolveMobileNewTaskPreferredEnvironmentId,
  type MobileNewTaskPickerEnvironment,
} from "./mobileNewTaskPicker";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";

type NewTaskRouteParams = {
  readonly incomingShareId?: string | string[];
  /** An existing draft whose project is gone; the chosen project takes it over. */
  readonly draftId?: string | string[];
  readonly prompt?: string | string[];
  readonly repo?: string | string[];
  readonly pr?: string | string[];
  readonly provider?: string | string[];
  readonly model?: string | string[];
};

function deriveProjectEmptyState(
  catalogState: WorkspaceState,
  resolve: MessageResolver,
): {
  readonly title: string;
  readonly detail: string;
  readonly loading: boolean;
} {
  if (catalogState.isLoadingConnections) {
    return {
      title: resolve(msg("Loading environments")),
      detail: resolve(msg("Checking saved environments on this device.")),
      loading: true,
    };
  }

  if (!catalogState.hasConnections) {
    return {
      title: resolve(msg("No environments connected")),
      detail: resolve(msg("Add an environment before creating a task.")),
      loading: false,
    };
  }

  if (
    (catalogState.connectionState === "available" ||
      catalogState.connectionState === "offline" ||
      catalogState.connectionState === "error" ||
      catalogState.connectionState === "unsupported") &&
    !catalogState.hasLoadedShellSnapshot
  ) {
    return {
      title:
        catalogState.connectionState === "unsupported"
          ? resolve(msg("Client not supported"))
          : resolve(msg("Environment unavailable")),
      detail:
        runtimeConnectionErrorText(catalogState, resolve) ??
        resolve(
          msg(
            "The saved environment is offline. Check the URL or start the environment, then retry.",
          ),
        ),
      loading: false,
    };
  }

  if (
    catalogState.hasConnectingEnvironment &&
    !catalogState.hasLoadedShellSnapshot &&
    catalogState.connectionError === null
  ) {
    return {
      title: resolve(msg("Connecting to environment")),
      detail: resolve(msg("Loading projects from the saved environment.")),
      loading: true,
    };
  }

  return {
    title: resolve(msg("No projects found")),
    detail: resolve(msg("The connected environment did not report any projects.")),
    loading: false,
  };
}

function NewTaskHeader(props: {
  readonly title: string;
  readonly subtitle: string | null;
  readonly canAddProject: boolean;
  readonly searchText: string;
  readonly onSearchTextChange: (text: string) => void;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const goBack = () => {
    if (navigation.canGoBack()) navigation.goBack();
    else navigation.getParent()?.goBack();
  };
  return (
    <>
      <AppBar
        title={props.title}
        subtitle={props.subtitle ?? undefined}
        hideBottomBorder
        onBack={goBack}
        actions={
          props.canAddProject
            ? [
                {
                  accessibilityLabel: gt("Add project"),
                  icon: "plus",
                  onPress: () => navigation.dispatch(StackActions.push("AddProject")),
                },
              ]
            : []
        }
        search={{
          value: props.searchText,
          onChangeText: props.onSearchTextChange,
          placeholder: gt("Search projects"),
        }}
      />
    </>
  );
}

function resolveRouteThreadProject(
  routes:
    | ReadonlyArray<{
        readonly name: string;
        readonly params?: unknown;
      }>
    | undefined,
  routeLimit: number | undefined,
  projects: ReadonlyArray<EnvironmentProject>,
  threads: ReadonlyArray<EnvironmentThreadShell>,
): EnvironmentProject | null {
  if (!routes || routes.length === 0) return null;
  const limit =
    typeof routeLimit === "number" ? Math.min(routeLimit, routes.length) : routes.length;
  const firstString = (value: unknown): string | undefined =>
    typeof value === "string"
      ? value
      : Array.isArray(value) && typeof value[0] === "string"
        ? value[0]
        : undefined;

  for (let index = limit - 1; index >= 0; index -= 1) {
    const entry = routes[index];
    if (entry?.name !== "Thread" || typeof entry.params !== "object" || entry.params === null) {
      continue;
    }
    const params = entry.params as {
      readonly environmentId?: unknown;
      readonly threadId?: unknown;
      readonly draft?: {
        readonly environmentId?: unknown;
        readonly projectId?: unknown;
      };
    };
    const draftEnvId = firstString(params.draft?.environmentId);
    const draftProjectId = firstString(params.draft?.projectId);
    if (draftEnvId && draftProjectId) {
      return (
        projects.find(
          (project) =>
            String(project.environmentId) === draftEnvId && String(project.id) === draftProjectId,
        ) ?? null
      );
    }
    const threadEnvId = firstString(params.environmentId);
    const threadId = firstString(params.threadId);
    if (threadEnvId && threadId) {
      const thread = threads.find(
        (candidate) =>
          String(candidate.environmentId) === threadEnvId && String(candidate.id) === threadId,
      );
      if (thread) {
        return (
          projects.find(
            (project) =>
              project.environmentId === thread.environmentId && project.id === thread.projectId,
          ) ?? null
        );
      }
    }
  }
  return null;
}

export function NewTaskRouteScreen({ route }: StaticScreenProps<NewTaskRouteParams | undefined>) {
  const gt = useGT();
  const m = useMessages();
  const projects = useProjects();
  const threads = useThreadShells();
  const [searchText, setSearchText] = useState("");
  const newTaskFlow = useNewTaskFlow();
  const { selectedEnvironmentId, setProject } = newTaskFlow;
  const flowSelectedProject = (
    newTaskFlow as { readonly selectedProject?: EnvironmentProject | null }
  ).selectedProject;
  const flowHasExplicitProjectSelection = (
    newTaskFlow as { readonly hasExplicitProjectSelection?: boolean }
  ).hasExplicitProjectSelection;
  const flowEnvironments = (
    newTaskFlow as { readonly environments?: ReadonlyArray<MobileNewTaskPickerEnvironment> }
  ).environments;
  const { state: catalogState } = useWorkspaceState();
  const navigation = useNavigation();
  const selectDetail = useSelectWorkspaceDetail();
  const isFocused = useIsFocused();
  const insets = useSafeAreaInsets();
  const { getShare, releaseShareReservation } = useIncomingShare();
  const routeShareId = Array.isArray(route.params?.incomingShareId)
    ? route.params.incomingShareId[0]
    : route.params?.incomingShareId;
  const incomingShare = routeShareId ? getShare(routeShareId) : null;
  const routeDraftId = Array.isArray(route.params?.draftId)
    ? route.params.draftId[0]
    : route.params?.draftId;
  const incomingShareSubtitle = incomingShare
    ? incomingShare.attachments.length === 0
      ? gt("Choose a project for what you shared")
      : incomingShare.attachments.length === 1
        ? incomingShare.attachments[0]?.type === "image"
          ? gt("Choose a project for the image you shared")
          : gt("Choose a project for the file you shared")
        : incomingShare.attachments.every((attachment) => attachment.type === "image")
          ? gt("{count, plural, other {Choose a project for the {count} images you shared}}", {
              count: incomingShare.attachments.length,
            })
          : gt("{count, plural, other {Choose a project for the {count} files you shared}}", {
              count: incomingShare.attachments.length,
            })
    : null;
  const screenTitle = incomingShare ? gt("Start a task") : gt("Choose project");
  const projectEmptyState = deriveProjectEmptyState(catalogState, m);
  const serverConfigs = useServerConfigs();
  const resumedDestinationKeyRef = useRef<string | null>(null);
  const reservedDestinationProject = incomingShare?.destination
    ? (projects.find(
        (project) =>
          project.environmentId === incomingShare.destination?.environmentId &&
          project.id === incomingShare.destination?.projectId,
      ) ?? null)
    : null;
  const { connectedEnvironments } = useRemoteConnectionStatus();
  const availableEnvironmentIds = useMemo(() => {
    const ids = new Set<EnvironmentId>();
    for (const environment of connectedEnvironments) ids.add(environment.environmentId);
    for (const project of projects) ids.add(project.environmentId);
    return ids;
  }, [connectedEnvironments, projects]);
  const { options: homeListOptions } = useHomeListOptions(availableEnvironmentIds);
  const rootNavState = (
    navigation.getState()?.routeNames.includes("NewTaskProject")
      ? navigation
      : navigation.getParent()
  )?.getState();
  const routeThreadProject = resolveRouteThreadProject(
    rootNavState?.routes,
    rootNavState?.index,
    projects,
    threads,
  );
  const explicitFlowProject =
    flowHasExplicitProjectSelection === false ? null : (flowSelectedProject ?? null);
  const currentProject = routeThreadProject ?? explicitFlowProject;
  const preferredEnvironmentId = resolveMobileNewTaskPreferredEnvironmentId({
    activeEnvironmentFilterId: homeListOptions.selectedEnvironmentId,
    currentEnvironmentId: currentProject?.environmentId,
    defaultEnvironmentId: selectedEnvironmentId,
  });
  const pickerEnvironments = useMemo<ReadonlyArray<MobileNewTaskPickerEnvironment>>(() => {
    const seen = new Set<EnvironmentId>();
    const list: MobileNewTaskPickerEnvironment[] = [];
    for (const env of flowEnvironments ?? []) {
      if (seen.has(env.environmentId)) continue;
      seen.add(env.environmentId);
      list.push(env);
    }
    for (const env of connectedEnvironments) {
      if (seen.has(env.environmentId)) continue;
      seen.add(env.environmentId);
      const label = (env as { readonly environmentLabel?: string }).environmentLabel;
      list.push({
        environmentId: env.environmentId,
        environmentLabel: label ?? String(env.environmentId),
      });
    }
    return list;
  }, [connectedEnvironments, flowEnvironments]);
  const openScratch = useAtomCommand(projectEnvironment.openScratch, {
    reportFailure: false,
  });
  const scratchOption =
    reservedDestinationProject === null
      ? resolveNewTaskScratchOption({
          environments: connectedEnvironments,
          serverConfigs,
          selectedEnvironmentId: preferredEnvironmentId,
        })
      : null;
  const canStartScratch = scratchOption?.ready === true;
  const pickerPlan = useMemo(
    () =>
      planMobileNewTaskPicker({
        projects,
        environments: pickerEnvironments,
        serverConfigs,
        activeEnvironmentFilterId: homeListOptions.selectedEnvironmentId,
        currentProject,
        defaultEnvironmentId: selectedEnvironmentId,
        scratchOption,
        reservedDestinationProject,
        searchText,
      }),
    [
      currentProject,
      homeListOptions.selectedEnvironmentId,
      pickerEnvironments,
      projects,
      reservedDestinationProject,
      scratchOption,
      searchText,
      selectedEnvironmentId,
      serverConfigs,
    ],
  );
  const hasVisibleResults = pickerPlan.quick !== null || pickerPlan.environmentSections.length > 0;
  const pendingScratchRef = useRef<AbortController | null>(null);
  const cancelPendingScratch = useCallback(() => {
    pendingScratchRef.current?.abort();
    pendingScratchRef.current = null;
  }, []);
  useFocusEffect(useCallback(() => cancelPendingScratch, [cancelPendingScratch]));

  async function selectProject(project: EnvironmentProject, signal?: AbortSignal): Promise<void> {
    if (incomingShare?.destination && !reservedDestinationProject) {
      try {
        await releaseShareReservation(incomingShare.id, incomingShare.destination);
      } catch (error) {
        if (signal?.aborted) return;
        Dialog.alert(
          gt("Could not change project"),
          errorDisplayMessage(error, m) ??
            gt("The shared content reservation could not be updated."),
        );
        return;
      }
      if (signal?.aborted) return;
    }
    const root = navigation.getState()?.routeNames.includes("NewTaskProject")
      ? navigation
      : navigation.getParent();
    const rootState = root?.getState();
    const threadRoute = rootState?.routes[rootState.index - 1];
    if (routeDraftId === undefined && isDraftThreadRoute(threadRoute)) {
      setProject(project);
      root?.goBack();
      return;
    }
    // Restamp only on choice, so backing out leaves the draft as it was.
    const retargeted =
      routeDraftId === undefined
        ? false
        : await retargetSavedNewTaskDraft(
            routeDraftId,
            { environmentId: project.environmentId, projectId: project.id },
            signal,
          ).then(
            (found) => found,
            () => null,
          );
    if (signal?.aborted) return;
    if (retargeted === null) {
      Dialog.alert(
        gt("Could not change project"),
        gt("Saved drafts could not be loaded. Try again."),
      );
      return;
    }
    const draftId = retargeted ? routeDraftId : undefined;
    selectDetail({
      name: "Thread",
      params: {
        draft: {
          environmentId: String(project.environmentId),
          projectId: String(project.id),
          draftId,
          incomingShareId: incomingShare?.id,
        },
      },
    });
  }

  function chooseProject(project: EnvironmentProject): void {
    cancelPendingScratch();
    void selectProject(project);
  }

  async function startScratch(): Promise<void> {
    if (!canStartScratch || !scratchOption || pendingScratchRef.current) return;
    const environmentId = scratchOption.environmentId;
    const request = new AbortController();
    pendingScratchRef.current = request;
    const result = await openScratch({ environmentId, input: {} });
    if (request.signal.aborted) return;
    if (result._tag === "Failure") {
      pendingScratchRef.current = null;
      if (!isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        Dialog.alert(
          gt("Could not start without a project"),
          errorDisplayMessage(error, m) ??
            gt("The folder for threads without a project could not be created."),
        );
      }
      return;
    }
    await selectProject(result.value, request.signal);
    if (pendingScratchRef.current === request) pendingScratchRef.current = null;
  }

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- navigates to the incoming share's reserved destination draft once its project loads and the screen is focused
  useEffect(() => {
    const destination = incomingShare?.destination;
    if (!destination) {
      resumedDestinationKeyRef.current = null;
      return;
    }
    if (!isFocused) {
      // Reset on return so reserved-draft resume can retry without leaving project rows disabled.
      resumedDestinationKeyRef.current = null;
      return;
    }
    const destinationKey = `${incomingShare.id}:${destination.environmentId}:${destination.projectId}`;
    if (resumedDestinationKeyRef.current === destinationKey) {
      return;
    }
    if (!reservedDestinationProject) {
      return;
    }
    resumedDestinationKeyRef.current = destinationKey;
    selectDetail({
      name: "Thread",
      params: {
        draft: {
          environmentId: reservedDestinationProject.environmentId,
          projectId: reservedDestinationProject.id,
          title: reservedDestinationProject.title,
          incomingShareId: incomingShare.id,
        },
      },
    });
  }, [incomingShare, isFocused, reservedDestinationProject, selectDetail]);

  return (
    <View collapsable={false} className="flex-1 bg-sheet">
      <NewTaskHeader
        title={screenTitle}
        subtitle={incomingShareSubtitle}
        canAddProject={catalogState.hasReadyEnvironment}
        searchText={searchText}
        onSearchTextChange={setSearchText}
      />

      <ScreenContent>
        <ScrollView
          contentInsetAdjustmentBehavior="automatic"
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          className="flex-1"
          contentContainerStyle={{
            gap: Platform.OS === "android" ? 8 : 12,
            paddingBottom: Math.max(insets.bottom, 18) + 18,
            paddingHorizontal: Platform.OS === "android" ? 16 : 20,
            paddingTop: Platform.OS === "android" ? 16 : 8,
            ...(Platform.OS === "android" && !hasVisibleResults
              ? { flexGrow: 1, justifyContent: "center" as const }
              : {}),
          }}
        >
          {pickerPlan.pickableProjectCount === 0 ? (
            <View
              collapsable={false}
              className={cn(
                "items-center gap-3 px-6 py-8",
                Platform.OS !== "android" && "rounded-[24px] bg-grouped-card",
              )}
            >
              {projectEmptyState.loading ? (
                <AppActivityIndicator colorClassName="accent-icon-muted" />
              ) : null}
              <Text className="text-center text-lg font-t3-bold text-foreground">
                {projectEmptyState.title}
              </Text>
              <Text className="text-center text-sm leading-normal text-foreground-muted">
                {projectEmptyState.detail}
              </Text>
              {Platform.OS === "android" ? (
                <>
                  <View>
                    <Button
                      label={
                        catalogState.hasReadyEnvironment
                          ? gt("Add new project")
                          : gt("Add environment")
                      }
                      tone="primary"
                      onPress={() =>
                        catalogState.hasReadyEnvironment
                          ? navigation.dispatch(StackActions.push("AddProject"))
                          : navigation.navigate("ConnectionsNew")
                      }
                    />
                  </View>
                  {canStartScratch ? (
                    <View>
                      <Button
                        label={gt("Start without a project")}
                        tone="secondary"
                        onPress={() => void startScratch()}
                      />
                    </View>
                  ) : null}
                </>
              ) : !catalogState.hasReadyEnvironment ? (
                <View className="mt-1">
                  <Button
                    label={gt("Add environment")}
                    tone="primary"
                    onPress={() => navigation.navigate("ConnectionsNew")}
                  />
                </View>
              ) : (
                <>
                  <View className="mt-1">
                    <Button
                      label={gt("Add new project")}
                      tone="primary"
                      onPress={() => navigation.dispatch(StackActions.push("AddProject"))}
                    />
                  </View>
                  {canStartScratch ? (
                    <View>
                      <Button
                        label={gt("Start without a project")}
                        tone="secondary"
                        onPress={() => void startScratch()}
                      />
                    </View>
                  ) : null}
                </>
              )}
            </View>
          ) : !hasVisibleResults ? (
            <View className="items-center gap-2 px-6 py-8">
              <Text className="text-center text-lg font-t3-bold text-foreground">
                <T>No matching projects</T>
              </Text>
              <Text className="text-center text-sm leading-normal text-foreground-muted">
                <T>Try a different project name, environment, or workspace path.</T>
              </Text>
            </View>
          ) : (
            <View className="gap-4">
              {pickerPlan.quick !== null ? (
                <View className="gap-1.5">
                  <Text className="px-2 text-xs font-t3-medium text-foreground-muted">
                    {gt("Quick", { $context: "section of quick-pick project destinations" })}
                  </Text>
                  <View
                    collapsable={false}
                    className={
                      Platform.OS === "android"
                        ? "overflow-hidden rounded-[28px] bg-grouped-card"
                        : "overflow-hidden rounded-[24px] bg-grouped-card"
                    }
                  >
                    {pickerPlan.quick.scratch !== null ? (
                      Platform.OS === "android" ? (
                        <NavigationRow
                          className="bg-grouped-card"
                          title={gt("No project")}
                          subtitle={
                            pickerPlan.quick.scratch.environmentLabel
                              ? gt("Start without a project on {environment}", {
                                  environment: pickerPlan.quick.scratch.environmentLabel,
                                })
                              : gt("Start a task without a project")
                          }
                          disabled={!canStartScratch}
                          onPress={() => void startScratch()}
                          leading={
                            <SymbolView
                              name="text.bubble"
                              size={22}
                              tintColorClassName="accent-icon-muted"
                              type="monochrome"
                            />
                          }
                        />
                      ) : (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={gt("No project")}
                          disabled={!canStartScratch}
                          onPress={() => void startScratch()}
                          className={cn(
                            "flex-row items-center gap-3 bg-grouped-card px-4 py-3.5",
                            !canStartScratch && "opacity-45",
                          )}
                        >
                          <View className="h-7 w-7 items-center justify-center">
                            <SymbolView
                              name="text.bubble"
                              size={18}
                              tintColorClassName="accent-icon-muted"
                              type="monochrome"
                            />
                          </View>
                          <View className="min-w-0 flex-1">
                            <Text className="text-base font-t3-bold leading-snug">
                              <T>No project</T>
                            </Text>
                            <Text
                              className="text-xs leading-snug text-foreground-muted"
                              numberOfLines={1}
                            >
                              {pickerPlan.quick.scratch.environmentLabel
                                ? gt("Start without a project on {environment}", {
                                    environment: pickerPlan.quick.scratch.environmentLabel,
                                  })
                                : gt("Start a task without a project")}
                            </Text>
                          </View>
                          <SymbolView
                            name="chevron.right"
                            size={14}
                            tintColorClassName="accent-chevron"
                            type="monochrome"
                          />
                        </Pressable>
                      )
                    ) : null}
                    {pickerPlan.quick.currentProject !== null ? (
                      <View
                        className={cn(
                          pickerPlan.quick.scratch !== null && "border-t border-border-subtle",
                        )}
                      >
                        {(() => {
                          const current = pickerPlan.quick.currentProject;
                          const currentSubtitle = current.environmentLabel
                            ? `${current.environmentLabel} · ${current.project.workspaceRoot}`
                            : current.project.workspaceRoot;
                          if (Platform.OS === "android") {
                            return (
                              <NavigationRow
                                className="bg-grouped-card"
                                title={current.project.title}
                                subtitle={currentSubtitle}
                                subtitleNumberOfLines={1}
                                subtitleEllipsizeMode="middle"
                                disabled={reservedDestinationProject !== null}
                                onPress={() => chooseProject(current.project)}
                                leading={
                                  <ProjectFavicon
                                    environmentId={current.project.environmentId}
                                    faviconPath={current.project.faviconPath}
                                    projectIcon={current.project.projectIcon}
                                    size={24}
                                    projectTitle={current.project.title}
                                    workspaceRoot={current.project.workspaceRoot}
                                  />
                                }
                                trailing={
                                  <View className="flex-row items-center gap-2">
                                    <View className="rounded-full bg-primary/15 px-2 py-0.5">
                                      <Text className="text-[11px] font-t3-medium text-primary">
                                        {gt("Current", {
                                          $context: "badge for active thread project",
                                        })}
                                      </Text>
                                    </View>
                                    <SymbolView
                                      name="chevron.right"
                                      size={14}
                                      tintColorClassName="accent-chevron"
                                      type="monochrome"
                                    />
                                  </View>
                                }
                              />
                            );
                          }
                          return (
                            <Pressable
                              accessibilityRole="button"
                              accessibilityLabel={current.project.title}
                              disabled={reservedDestinationProject !== null}
                              onPress={() => chooseProject(current.project)}
                              className="flex-row items-center gap-3 bg-grouped-card px-4 py-3.5"
                            >
                              <View className="h-7 w-7 items-center justify-center">
                                <ProjectFavicon
                                  environmentId={current.project.environmentId}
                                  faviconPath={current.project.faviconPath}
                                  projectIcon={current.project.projectIcon}
                                  size={20}
                                  projectTitle={current.project.title}
                                  workspaceRoot={current.project.workspaceRoot}
                                />
                              </View>
                              <View className="min-w-0 flex-1">
                                <View className="flex-row items-center gap-2">
                                  <Text
                                    className="shrink text-base font-t3-bold leading-snug"
                                    numberOfLines={1}
                                  >
                                    {current.project.title}
                                  </Text>
                                  <View className="rounded-full bg-primary/15 px-2 py-0.5">
                                    <Text className="text-[11px] font-t3-medium text-primary">
                                      {gt("Current", {
                                        $context: "badge for active thread project",
                                      })}
                                    </Text>
                                  </View>
                                </View>
                                <Text
                                  className="text-xs leading-snug text-foreground-muted"
                                  ellipsizeMode="middle"
                                  numberOfLines={1}
                                >
                                  {currentSubtitle}
                                </Text>
                              </View>
                              <SymbolView
                                name="chevron.right"
                                size={14}
                                tintColorClassName="accent-chevron"
                                type="monochrome"
                              />
                            </Pressable>
                          );
                        })()}
                      </View>
                    ) : null}
                  </View>
                </View>
              ) : null}

              {pickerPlan.environmentSections.map((section) => (
                <View key={section.environmentId} className="gap-1.5">
                  <Text className="px-2 text-xs font-t3-medium text-foreground-muted">
                    {section.environmentLabel}
                  </Text>
                  <View
                    collapsable={false}
                    className={
                      Platform.OS === "android"
                        ? "overflow-hidden rounded-[28px] bg-grouped-card"
                        : "overflow-hidden rounded-[24px] bg-grouped-card"
                    }
                  >
                    {section.projects.map((project, projectIndex) => {
                      const rowKey = `${project.environmentId}:${project.id}`;
                      if (Platform.OS === "android") {
                        return (
                          <View
                            key={rowKey}
                            className={cn(projectIndex > 0 && "border-t border-border-subtle")}
                          >
                            <NavigationRow
                              className="bg-grouped-card"
                              title={project.title}
                              subtitle={project.workspaceRoot}
                              subtitleNumberOfLines={1}
                              subtitleEllipsizeMode="middle"
                              disabled={reservedDestinationProject !== null}
                              onPress={() => chooseProject(project)}
                              leading={
                                <ProjectFavicon
                                  environmentId={project.environmentId}
                                  faviconPath={project.faviconPath}
                                  projectIcon={project.projectIcon}
                                  size={24}
                                  projectTitle={project.title}
                                  workspaceRoot={project.workspaceRoot}
                                />
                              }
                            />
                          </View>
                        );
                      }
                      return (
                        <View
                          key={rowKey}
                          className={cn(projectIndex > 0 && "border-t border-border-subtle")}
                        >
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={project.title}
                            disabled={reservedDestinationProject !== null}
                            onPress={() => chooseProject(project)}
                            className="flex-row items-center gap-3 bg-grouped-card px-4 py-3.5"
                          >
                            <View className="h-7 w-7 items-center justify-center">
                              <ProjectFavicon
                                environmentId={project.environmentId}
                                faviconPath={project.faviconPath}
                                projectIcon={project.projectIcon}
                                size={20}
                                projectTitle={project.title}
                                workspaceRoot={project.workspaceRoot}
                              />
                            </View>
                            <View className="min-w-0 flex-1">
                              <Text
                                className="text-base font-t3-bold leading-snug"
                                numberOfLines={1}
                              >
                                {project.title}
                              </Text>
                              <Text
                                className="text-xs leading-snug text-foreground-muted"
                                ellipsizeMode="middle"
                                numberOfLines={1}
                              >
                                {project.workspaceRoot}
                              </Text>
                            </View>
                            <SymbolView
                              name="chevron.right"
                              size={14}
                              tintColorClassName="accent-chevron"
                              type="monochrome"
                            />
                          </Pressable>
                        </View>
                      );
                    })}
                  </View>
                </View>
              ))}
            </View>
          )}
        </ScrollView>
      </ScreenContent>
    </View>
  );
}
