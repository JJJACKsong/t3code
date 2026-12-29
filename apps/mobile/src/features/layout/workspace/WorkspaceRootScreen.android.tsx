import { useGT } from "gt-react-native";
import { AndroidHomeFabLayout } from "../../home/AndroidHomeFab";
import { useAndroidFloatingTabs } from "../../settings/appearance/AppearancePreferencesProvider";
import { WorkspaceNoTabs } from "./WorkspaceNoTabs";
import { useEnabledNavigationTabs } from "./navigation-tabs";
import { NAVIGATION_TAB_ORDER } from "./navigation-tab-order";
import { WorkspaceExtraTab } from "./WorkspaceExtraTab";
import { RegistryContext } from "@effect/atom-react";
import { use, useMemo, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { useResolveClassNames } from "uniwind";
import { SafeAreaInsetsContext, useSafeAreaInsets } from "react-native-safe-area-context";
import { NativeStackScreenOptions } from "../../../native/StackHeader";
import { AppBar } from "../../../components/ui/AppBar";
import { WorkspaceEmptyDetail } from "../WorkspaceEmptyDetail";
import { ScreenContent } from "../../../components/ui/ScreenContent";
import { useAndroidControlSizing } from "../../../components/ui/useAndroidControlSizing";
import { HomeRouteScreen } from "../../home/HomeRouteScreen";
import { PhoneHome } from "../../home/phone/PhoneHome";
import { startPhoneHomeNewTask } from "../../home/phone/phoneHomeNavigation";
import { PullRequestsScreen } from "../../pull-requests/PullRequestsScreen";
import { ListSearchToolbar } from "./ListSearchToolbar.android";
import { IssuesScreen } from "../../issues/IssuesScreen";
import { useAdaptiveWorkspaceLayout } from "../AdaptiveWorkspaceLayout";
import { usePhoneScreen } from "../useAndroidPhone";
import { WorkspaceSettledContentWidthContext } from "../workspace-content-width";
import { AndroidWorkspaceNavigation, FloatingWorkspaceTabs } from "./AndroidWorkspaceNavigation";
import { FLOATING_TABS } from "./floating-workspace-tabs";
import {
  WorkspaceTabsContext,
  useWorkspaceTabControls,
  useWorkspaceTabsSelector,
} from "./WorkspaceTabsContext";
import { WorkspaceTabPanes } from "./WorkspaceTabPanes";
import { WorkspaceAppBarScope } from "../../../components/ui/WorkspaceAppBar.android";
import { usePaneRole } from "../../../components/ui/Pane";
import { AndroidWorkspaceSidebar } from "./AndroidWorkspaceSidebar.android";
import { workspaceUsesColumns, type WorkspaceTab } from "./workspace-tabs-state";
import { usePendingWorkspaceSelection } from "./useAndroidWorkspaceTabSelection";
import { useSelectWorkspaceTab } from "./useSelectWorkspaceTab";
import { useHardwareBack } from "../../../lib/backHandler";

const TABS: readonly WorkspaceTab[] = NAVIGATION_TAB_ORDER;

export function WorkspaceRootScreen() {
  return usePaneRole() === "sidebar" ? <AndroidWorkspaceSidebar /> : <WorkspaceRoot />;
}

function WorkspaceRoot() {
  usePendingWorkspaceSelection();
  const gt = useGT();
  const registry = use(RegistryContext);
  const floatingTabsEnabled = useAndroidFloatingTabs();
  const { layout, startNewTask, workspacePageWidth } = useAdaptiveWorkspaceLayout();
  const phone = usePhoneScreen();
  const compactPhone = phone && !layout.usesSplitView;
  // Android phones share the docked bottom bar and standalone FAB across top-level tabs.
  const sharesBars = !layout.usesSplitView;
  const useFloatingBar = sharesBars && !compactPhone && floatingTabsEnabled;
  const paneBackgroundColor = StyleSheet.flatten(
    useResolveClassNames(layout.usesSplitView ? "bg-screen" : "bg-header"),
  )?.backgroundColor;
  const controls = useWorkspaceTabControls()!;
  const tab = useWorkspaceTabsSelector((state) => state.selectedTab)!;
  const searchResting = useWorkspaceTabsSelector(
    (state) => state.tabs[state.selectedTab].searchMode === "resting",
  );
  const enabled = useEnabledNavigationTabs();
  const insets = useSafeAreaInsets();
  const { fabClearance, fabSize } = useAndroidControlSizing();
  const paneInsets = useMemo(
    () => (sharesBars && !useFloatingBar ? { ...insets, bottom: 0 } : insets),
    [sharesBars, useFloatingBar, insets],
  );
  // Keep context references stable across tab switches so hidden panes do not re-render.
  const paneContext = useMemo(() => {
    const bottomClearance = layout.usesSplitView
      ? controls.bottomClearance
      : useFloatingBar
        ? insets.bottom + FLOATING_TABS.bottom + FLOATING_TABS.edge + fabSize
        : compactPhone
          ? fabSize + 32
          : fabClearance + 16;
    return { ...controls, bottomClearance };
  }, [
    controls,
    layout.usesSplitView,
    useFloatingBar,
    compactPhone,
    insets.bottom,
    fabClearance,
    fabSize,
  ]);
  const selectTab = useSelectWorkspaceTab();
  // Tabs are panes of Home, not routes, so Back has nothing to pop and would leave the app.
  // An open search keeps Back for itself.
  useHardwareBack(
    tab !== "threads" && enabled.includes("threads") && searchResting === true,
    () => {
      selectTab("threads");
      return true;
    },
  );

  const renderPane = (tab: WorkspaceTab) =>
    tab === "threads" ? (
      compactPhone ? (
        <PhoneHome />
      ) : (
        <HomeRouteScreen />
      )
    ) : tab === "usage" || tab === "workflows" ? (
      <WorkspacePageFrame width={workspacePageWidth ?? null}>
        <WorkspaceExtraTab tab={tab} />
      </WorkspacePageFrame>
    ) : layout.usesSplitView ? (
      <>
        <NativeStackScreenOptions options={{ headerShown: false }} />
        <AppBar
          embedded
          title={
            tab === "issues"
              ? gt({ context: "screen title, list of issues" })`Issues`
              : gt`Pull requests`
          }
        />
        <WorkspaceEmptyDetail tab={tab} />
      </>
    ) : tab === "issues" ? (
      <IssuesScreen
        renderFrame={(filters, list, summary) => (
          <>
            <ListSearchToolbar tab="issues" filters={filters} summary={summary} />
            <ScreenContent>{list}</ScreenContent>
          </>
        )}
      />
    ) : (
      <PullRequestsScreen
        renderFrame={(filters, list, summary) => (
          <>
            <ListSearchToolbar tab="pullRequests" filters={filters} summary={summary} />
            <ScreenContent>{list}</ScreenContent>
          </>
        )}
      />
    );

  return (
    <WorkspaceTabsContext value={paneContext}>
      <View className={layout.usesSplitView ? "flex-1 bg-screen" : "flex-1 bg-header"}>
        {!layout.usesSplitView ? (
          <NativeStackScreenOptions options={{ headerShown: false }} />
        ) : null}
        {enabled.length === 0 ? (
          <SafeAreaInsetsContext value={paneInsets}>
            {layout.usesSplitView ? <View className="flex-1 bg-screen" /> : <WorkspaceNoTabs />}
          </SafeAreaInsetsContext>
        ) : (
          // Android phones keep each pane's own AppBar so PR/Issue retain Back and subtitle.
          <WorkspaceAppBarScope enabled={sharesBars && !compactPhone}>
            <SafeAreaInsetsContext value={paneInsets}>
              <WorkspaceTabPanes
                tabs={TABS}
                selected={tab}
                animate={compactPhone}
                backgroundColor={
                  typeof paneBackgroundColor === "string" ? paneBackgroundColor : undefined
                }
                renderTab={(tab) => (
                  <WorkspaceTabsContext value={paneContext}>
                    <AndroidHomeFabLayout
                      disabled={!sharesBars}
                      reserveSafeAreaBottom={!workspaceUsesColumns(tab)}
                      onStartNewTask={
                        tab === "threads" && compactPhone
                          ? () => {
                              if (!startPhoneHomeNewTask(registry)) startNewTask();
                            }
                          : startNewTask
                      }
                    >
                      {renderPane(tab)}
                    </AndroidHomeFabLayout>
                  </WorkspaceTabsContext>
                )}
              />
            </SafeAreaInsetsContext>
          </WorkspaceAppBarScope>
        )}
        {!sharesBars ? null : useFloatingBar ? (
          <FloatingWorkspaceTabs fillWidth onNewThread={startNewTask} />
        ) : (
          <AndroidWorkspaceNavigation onNewThread={startNewTask} />
        )}
      </View>
    </WorkspaceTabsContext>
  );
}

// Hidden, the page sits in the narrower pane beside the list; laying it out at the width it opens
// at keeps measured bars and breakpoints from catching up a frame after it appears.
function WorkspacePageFrame(props: {
  readonly width: number | null;
  readonly children: ReactNode;
}) {
  if (props.width === null) return props.children;
  return (
    <WorkspaceSettledContentWidthContext value={props.width}>
      <View style={{ flex: 1, width: props.width }}>{props.children}</View>
    </WorkspaceSettledContentWidthContext>
  );
}
