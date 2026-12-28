import type { LegendListRef } from "@legendapp/list/react-native";
import { LegendList } from "@legendapp/list/react-native";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import {
  pullRequestArtifactPage,
  type PullRequestArtifactSelection,
} from "@t3tools/client-runtime/state/pull-requests";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { PullRequestDetail } from "@t3tools/contracts/pullRequest";
import { parsePullRequestAnchor } from "@t3tools/shared/pullRequestAnchor";
import { useGT } from "gt-react-native";
import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { OfflineBar } from "../../../components/phone/OfflineBar";
import { usePhoneColors } from "../../../components/phone/phoneTheme";
import { AppBar } from "../../../components/ui/AppBar";
import { RefreshControl } from "../../../components/ui/RefreshControl";
import { NativeScrollView } from "../../../native/NativeScrollViewMarker";
import { appAtomRegistry } from "../../../state/atom-registry";
import { composerPullRequests } from "../../../state/pull-requests";
import { useEnvironmentQuery } from "../../../state/query";
import { PullRequestGuideContent } from "../guide/PullRequestGuideScreen";
import { PullRequestActivityFilters } from "../PullRequestActivityFilters";
import { PullRequestArtifacts } from "../PullRequestArtifacts";
import { PullRequestCardGroup } from "../PullRequestControls";
import { PullRequestDescription } from "../PullRequestDescription";
import { PullRequestMarkdownRepository } from "../PullRequestMarkdown";
import { PullRequestReadStatus } from "../PullRequestPresentation";
import { PullRequestReactions } from "../PullRequestReactions";
import { PullRequestChecksList, PullRequestReviewersList } from "../PullRequestStatusRows";
import { usePullRequestActivityFilter } from "../usePullRequestActivityFilter";
import { usePullRequestActivityRows } from "../usePullRequestActivityRows";
import { usePullRequestDescription } from "../usePullRequestDescription";
import { pullRequestTarget, type PullRequestParams } from "../usePullRequestDiff";
import { usePullRequestLiveChecks } from "../usePullRequestLiveChecks";
import { usePullRequestPermissions } from "../usePullRequestPermissions";
import { usePullRequestPull } from "./usePullRequestPull";

export type PullRequestPart =
  | "description"
  | "checks"
  | "activity"
  | "artifacts"
  | "guide"
  | "reviewers";

type PartParams = PullRequestParams & { readonly part: PullRequestPart };

/** One thing about a pull request, on a page of its own. */
export function PullRequestPartScreen({ route }: StaticScreenProps<PartParams>) {
  const { part: which, ...params } = route.params;
  const gt = useGT();
  const colors = usePhoneColors();
  const navigation = useNavigation();
  const result = useEnvironmentQuery(composerPullRequests.detail(pullRequestTarget(params)));
  const pr = usePullRequestLiveChecks(params, result.data);
  const titles = {
    description: gt`Description`,
    checks: gt({ context: "CI checks row" })`Checks`,
    activity: gt`Comments and activity`,
    artifacts: gt`Artifacts`,
    guide: gt`Review guide`,
    reviewers: gt`Who reviews it`,
  };
  return (
    <PullRequestMarkdownRepository params={params} changeRequest={pr}>
      <View style={{ flex: 1, backgroundColor: colors.surface }}>
        <AppBar
          title={titles[which]}
          subtitle={`#${params.number}${pr ? ` ${pr.title}` : ""}`}
          onBack={() => navigation.goBack()}
        />
        <OfflineBar
          environmentId={EnvironmentId.make(params.environmentId)}
          missing={pr === null}
        />
        {pr === null ? (
          <PullRequestReadStatus
            pending={result.isPending}
            error={result.error}
            onRetry={result.refresh}
            terminology={sourceControlClients.get(params.initialSummary?.provider).changeRequest}
          />
        ) : which === "activity" ? (
          <Activity pr={pr} params={params} />
        ) : which === "artifacts" ? (
          <Artifacts pr={pr} params={params} />
        ) : (
          <Page
            params={params}
            {...(which === "guide"
              ? {
                  onPull: () =>
                    appAtomRegistry.refresh(
                      composerPullRequests.reviewGuide(pullRequestTarget(params)),
                    ),
                }
              : {})}
          >
            {which === "description" ? (
              <Description pr={pr} params={params} />
            ) : which === "checks" ? (
              <PullRequestCardGroup>
                <PullRequestChecksList pr={pr} params={params} />
              </PullRequestCardGroup>
            ) : which === "reviewers" ? (
              <PullRequestCardGroup>
                <PullRequestReviewersList pr={pr} params={params} />
              </PullRequestCardGroup>
            ) : (
              <PullRequestGuideContent params={params} />
            )}
          </Page>
        )}
      </View>
    </PullRequestMarkdownRepository>
  );
}

interface PartProps {
  readonly pr: PullRequestDetail;
  readonly params: PullRequestParams;
}

function Page(props: {
  readonly params: PullRequestParams;
  readonly onPull?: () => void;
  readonly children: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const pull = usePullRequestPull(props.params, props.onPull);
  return (
    <ScrollView
      style={{ flex: 1 }}
      refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} />}
      contentContainerStyle={{
        paddingHorizontal: 16,
        paddingTop: 8,
        paddingBottom: insets.bottom + 24,
      }}
    >
      {props.children}
    </ScrollView>
  );
}

function Description({ pr, params }: PartProps) {
  const permissions = usePullRequestPermissions(params, pr);
  const description = usePullRequestDescription(params, pr, permissions.canEditChangeRequest);
  return (
    <PullRequestDescription
      markdown={description.body}
      onTaskListChange={description.toggleTask}
      footer={<PullRequestReactions params={params} />}
    />
  );
}

function Artifacts({ pr, params }: PartProps) {
  const [picked, setPicked] = useState<PullRequestArtifactSelection | null>(null);
  const view = pullRequestArtifactPage(pullRequestTarget(params), pr, picked);
  if (!view) return null;
  return (
    <Page
      params={params}
      onPull={() => appAtomRegistry.refresh(composerPullRequests.artifacts(view.target))}
    >
      <PullRequestArtifacts view={view} onSelect={setPicked} />
    </Page>
  );
}

/** Everything that was said and done; a link lands on what it names. */
function Activity({ pr, params }: PartProps) {
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const pull = usePullRequestPull(params);
  const permissions = usePullRequestPermissions(params, pr);
  const choice = usePullRequestActivityFilter(parsePullRequestAnchor(params.navigationUrl)?.kind);
  const activity = usePullRequestActivityRows(params, choice.filter, pr.provider, permissions);
  const list = useRef<LegendListRef>(null);
  const { targetKey, targetThread } = activity;
  const index = activity.rows.findIndex((row) => row.key === targetKey);
  const revealed = useRef(false);
  // Rows above it measure in after the first jump, so it is held until the user scrolls.
  const held = useRef<number | null>(null);
  const position = (to: number) =>
    void list.current?.scrollToIndex({ index: to, viewPosition: 0, animated: false });
  const reveal = useEffectEvent(() => {
    if (revealed.current) return;
    if (targetThread) {
      revealed.current = true;
      navigation.navigate("PullRequestDiscussion", { ...params, discussionId: targetThread.id });
    } else if (index >= 0) {
      revealed.current = true;
      held.current = index;
      position(index);
    }
  });
  const threadId = targetThread?.id;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- shows the linked activity once its asynchronous rows arrive
  useEffect(() => {
    reveal();
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- reruns when the activity resolves the link's target
  }, [index, threadId]);
  return (
    <LegendList
      ref={list}
      renderScrollComponent={NativeScrollView}
      style={{ flex: 1 }}
      data={activity.rows}
      keyExtractor={(row) => row.key}
      renderItem={({ item }) => item.content}
      recycleItems={false}
      estimatedItemSize={220}
      maintainVisibleContentPosition={false}
      onScrollBeginDrag={() => {
        held.current = null;
      }}
      onItemSizeChanged={() => {
        if (held.current !== null) position(held.current);
      }}
      refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} />}
      contentContainerStyle={{
        paddingHorizontal: 16,
        paddingTop: 8,
        paddingBottom: insets.bottom + 24,
      }}
      ListHeaderComponent={
        <>
          <PullRequestActivityFilters
            value={choice.filter}
            onChange={choice.setFilter}
            hiddenCount={activity.hiddenCount}
          />
          <PullRequestReadStatus
            pending={activity.pending}
            error={activity.error}
            terminology={sourceControlClients.get(pr.provider).changeRequest}
          />
        </>
      }
    />
  );
}
