import { RegistryContext } from "@effect/atom-react";
import { CommonActions, useNavigation, useRoute, type Route } from "@react-navigation/native";
import { use, useEffectEvent, useLayoutEffect } from "react";
import { dismissPhoneHomeSheet, requestPhoneHomeTab } from "../../home/phone/phoneHomeNavigation";
import { useWorkspaceTabControls } from "./WorkspaceTabsContext";
import type { WorkspaceSelection } from "./android-workspace-tabs";

export function useApplyWorkspaceSelection() {
  const registry = use(RegistryContext);
  const workspace = useWorkspaceTabControls()!;
  return (selection: WorkspaceSelection) => {
    if (selection.phone === "dismiss") dismissPhoneHomeSheet(registry);
    else if (selection.phone) requestPhoneHomeTab(selection.phone, registry);
    workspace.dispatch({ type: "select", tab: selection.tab });
  };
}

// A guarded reset may be cancelled or replayed later. Only the Home route it installs
// receives the selection, so an unrelated Back cannot apply a cancelled tab press.
export function usePendingWorkspaceSelection() {
  const navigation = useNavigation();
  const { params } = useRoute<Route<"Home", { workspaceSelection?: WorkspaceSelection }>>();
  const apply = useEffectEvent(useApplyWorkspaceSelection());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- consume the tab request delivered by the committed root reset
  useLayoutEffect(() => {
    if (!params?.workspaceSelection?.tab) return;
    const { workspaceSelection, ...rest } = params;
    navigation.dispatch(CommonActions.replaceParams(rest));
    apply(workspaceSelection);
  }, [navigation, params]);
}
