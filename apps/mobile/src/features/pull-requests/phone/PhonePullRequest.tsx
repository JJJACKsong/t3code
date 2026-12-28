import { useNavigation, useFocusEffect } from "@react-navigation/native";
import {
  pullRequestAuthenticationSettingsProvider,
  sourceControlClients,
} from "@t3tools/client-runtime/source-control-clients";
import { pullRequestChecksStateOf } from "@t3tools/client-runtime/pull-request-standing";
import { updatedAgo } from "@t3tools/client-runtime/relative-time";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { pullRequestReferenceHostTarget } from "@t3tools/client-runtime/change-request-links";
import { pullRequestArtifactPage } from "@t3tools/client-runtime/state/pull-requests";
import { workflowRunsAboutPullRequest } from "@t3tools/client-runtime/workflows";
import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import {
  pullRequestConversationThreads,
  type PullRequestActivity,
  type PullRequestDetail,
  type PullRequestListEntry,
  type PullRequestSummary,
} from "@t3tools/contracts/pullRequest";
import { parsePullRequestAnchor, pullRequestLinkCommit } from "@t3tools/shared/pullRequestAnchor";
import * as Clipboard from "expo-clipboard";
import { part, plural, useGT, useMessages } from "gt-react-native";
import { useEffect, useEffectEvent, useState } from "react";
import { ScrollView, View } from "react-native";

import { OfflineBar } from "../../../components/phone/OfflineBar";
import { SectionTitle } from "../../../components/phone/PhoneRow";
import { PhoneRows, type PhoneRowSpec } from "../../../components/phone/PhoneRows";
import { PhoneText } from "../../../components/phone/PhoneText";
import { usePhoneColors } from "../../../components/phone/phoneTheme";
import { StandingShape } from "../../../components/phone/StandingShape";
import { RelativeTime } from "../../../components/RelativeTime";
import { AppBar } from "../../../components/ui/AppBar";
import { RefreshControl } from "../../../components/ui/RefreshControl";
import { useAndroidWorkspaceBack } from "../../layout/workspace/useAndroidWorkspaceNavigation";
import type { MessageResolver } from "../../../i18n/messages";
import { useProject } from "../../../state/entities";
import { composerPullRequests } from "../../../state/pull-requests";
import { useEnvironmentQuery } from "../../../state/query";
import { useProjectPlace } from "../../../state/use-workspace-names";
import { useWorkspaceState } from "../../../state/workspace";
import { WorkflowRunsAbout } from "../../workflows/WorkflowRunsAbout";
import { useReviewGuidesEnabled } from "../guide/useReviewGuide";
import { mergeLacks } from "../mergeStanding";
import { PullRequestLabels } from "../PullRequestLabels";
import { PullRequestReadStatus } from "../PullRequestPresentation";
import { PullRequestStackCard } from "../PullRequestStackCard";
import { usePullRequestBranchActions, usePullRequestStatusActions } from "../PullRequestStatusRows";
import {
  pullRequestBranchSummary,
  pullRequestChecksSummary,
  pullRequestReviewSummary,
} from "../pullRequestStatus";
import { SourceControlAppAccessNotice } from "../SourceControlAppAccessNotice";
import { usePullRequestAgentActions } from "../usePullRequestAgentActions";
import { pullRequestTarget, type PullRequestParams } from "../usePullRequestDiff";
import { usePullRequestLiveChecks } from "../usePullRequestLiveChecks";
import { usePullRequestMenu } from "../usePullRequestMenu";
import { usePullRequestPermissions } from "../usePullRequestPermissions";
import { usePullRequestStack } from "../usePullRequestStack";
import { usePullRequestDescription } from "../usePullRequestDescription";
import { firstWords } from "./firstWords";
import { PullRequestDock } from "./PullRequestDock";
import type { PullRequestPart } from "./PullRequestPartScreen";
import { pullRequestStandingLook, type StandingLook } from "./standing";
import { usePullRequestPull } from "./usePullRequestPull";

const COPY_BASE = "copy-base";
const COPY_HEAD = "copy-head";

/** A pull request on a phone: whether it can go in, and one row for each thing to look into. */
export function PhonePullRequest({ params }: { readonly params: PullRequestParams }) {
  const onBack = useAndroidWorkspaceBack();
  const m = useMessages();
  const colors = usePhoneColors();
  const navigation = useNavigation();
  const environmentId = EnvironmentId.make(params.environmentId);
  const target = pullRequestTarget(params);
  const result = useEnvironmentQuery(composerPullRequests.detail(target));
  useFocusEffect(result.refresh);
  const pr = usePullRequestLiveChecks(params, result.data);
  const shown = pr ?? params.initialSummary ?? null;
  const stack = usePullRequestStack(params, pr);
  const permissions = usePullRequestPermissions(params, pr);
  const description = usePullRequestDescription(params, pr, permissions.canEditChangeRequest);
  const agent = usePullRequestAgentActions(params, pr);
  const pull = usePullRequestPull(params, stack.refresh);
  const [dockHeight, setDockHeight] = useState(0);
  const { environments } = useWorkspaceState();
  const place = useProjectPlace(
    null,
    environments.map((item) => ({
      environmentId: item.environmentId,
      label: item.environmentLabel,
    })),
  )({ environmentId, projectId: ProjectId.make(params.projectId) }, params.repository);
  const project = useProject(scopeProjectRef(environmentId, ProjectId.make(params.projectId)));
  // One opened from a link that cannot be read still has its place on the host.
  const { provider, url } = pullRequestReferenceHostTarget(params, project?.repositoryIdentity);
  const menu = usePullRequestMenu({
    params,
    pr,
    link:
      shown ??
      (provider && url ? { provider, url, title: `${params.repository}#${params.number}` } : null),
    permissions,
    savingDescription: description.pending,
  });
  const settingsProvider = pullRequestAuthenticationSettingsProvider(result.failure);
  const lacks = pr && permissions.connected ? mergeLacks(pr, permissions, m) : null;
  const followLink = useEffectEvent(() => {
    const anchor = parsePullRequestAnchor(params.navigationUrl);
    if (anchor?.kind === "diff" || anchor?.kind === "code") {
      const commit = pullRequestLinkCommit(params.navigationUrl);
      navigation.navigate("PullRequestFile", {
        ...params,
        path: "",
        ...(commit ? { commit } : {}),
      });
    } else if (anchor?.kind === "timeline" || anchor?.kind === "commits")
      navigation.navigate("PullRequestPart", { ...params, part: "activity" });
    else if (anchor?.kind === "checks")
      navigation.navigate("PullRequestPart", { ...params, part: "checks" });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a link goes on to the part it names, also when the route is reused
  useEffect(() => {
    followLink();
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- each clicked URL is a fresh navigation request
  }, [params.navigationUrl, params.navigationId]);
  return (
    <View style={{ flex: 1, backgroundColor: colors.surface }}>
      <AppBar title={`#${params.number}`} subtitle={place.title} onBack={onBack} menus={[menu]} />
      <ScrollView
        style={{ flex: 1 }}
        refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} />}
        contentContainerStyle={{ paddingBottom: dockHeight + 24 }}
      >
        <OfflineBar environmentId={environmentId} missing={shown === null} />
        <View style={{ paddingHorizontal: 16 }}>
          {shown === null ? null : <Head pr={shown} look={lookOf(shown, lacks, m)} />}
          <PullRequestReadStatus
            pending={result.isPending && pr === null}
            error={result.error}
            onRetry={result.refresh}
            terminology={sourceControlClients.get(shown?.provider).changeRequest}
            {...(settingsProvider === undefined
              ? {}
              : {
                  onOpenSettings: () =>
                    navigation.navigate("SettingsSourceControlProvider", {
                      environmentId,
                      kind: settingsProvider,
                    }),
                })}
          />
          {shown === null ? null : (
            <SourceControlAppAccessNotice
              environmentId={params.environmentId}
              provider={shown.provider}
              host={params.host}
              repository={params.repository}
            />
          )}
          <PullRequestStackCard params={params} state={stack} />
          {pr === null ? null : (
            <Rows pr={pr} params={params} body={description.body} agent={agent} />
          )}
        </View>
      </ScrollView>
      {pr === null ? null : (
        <PullRequestDock
          pr={pr}
          params={params}
          stack={stack}
          agent={agent}
          onHeightChange={setDockHeight}
        />
      )}
    </View>
  );
}

type Shown = PullRequestDetail | PullRequestListEntry | PullRequestSummary;

const lookOf = (pr: Shown, lacks: string | null, m: MessageResolver): StandingLook => {
  const look = pullRequestStandingLook(
    "checks" in pr ? { ...pr, checksState: pullRequestChecksStateOf(pr.checks) } : pr,
    m,
  );
  return look.tone === "good" && lacks !== null
    ? { tone: "calm", icon: "ellipsis", sentence: lacks }
    : look;
};

function Head({ pr, look }: { readonly pr: Shown; readonly look: StandingLook }) {
  const gt = useGT();
  const colors = usePhoneColors();
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 16,
        paddingTop: 6,
        paddingHorizontal: 6,
        paddingBottom: 16,
      }}
    >
      <StandingShape tone={look.tone} icon={look.icon} size={84} />
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <PhoneText
          size={20}
          weight="bold"
          selectable
          accessibilityRole="header"
          color={colors.text}
        >
          {pr.title}
        </PhoneText>
        <PhoneText size={14} color={colors.textMuted} accessibilityLiveRegion="polite">
          {look.sentence}
        </PhoneText>
        <PhoneText size={12.5} color={colors.textMuted}>
          {pr.author?.login ?? gt`Unknown author`}
          {" · "}
          <RelativeTime timestamp={pr.updatedAt} sentence={updatedAgo} />
          {"visibility" in pr && pr.visibility === "private" ? ` · ${gt`Private`}` : ""}
        </PhoneText>
      </View>
    </View>
  );
}

function useActivitySentence(activity: PullRequestActivity | null) {
  const gt = useGT();
  if (activity === null) return "";
  const threads = pullRequestConversationThreads(activity);
  const count = activity.comments.length + threads.length;
  const open = threads.filter((thread) => !thread.isResolved).length;
  if (count === 0) return gt`Nobody said anything yet`;
  const said = gt`${plural(
    { count },
    { one: part`${{ count }} comment`, other: part`${{ count }} comments` },
  )}`;
  return open > 0
    ? gt`${{ said }}, ${plural(
        { open },
        { one: part`${{ open }} still open`, other: part`${{ open }} still open` },
      )}`
    : threads.length > 0
      ? gt`${{ said }}, all resolved`
      : said;
}

function Rows(props: {
  readonly pr: PullRequestDetail;
  readonly params: PullRequestParams;
  readonly body: string;
  readonly agent: ReturnType<typeof usePullRequestAgentActions>;
}) {
  const { pr, params, agent } = props;
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const target = pullRequestTarget(params);
  const activity = useEnvironmentQuery(composerPullRequests.activity(target));
  const said = useActivitySentence(activity.data);
  const review = pullRequestReviewSummary(pr, activity.data, m);
  const branch = usePullRequestBranchActions({ pr, params });
  const guide = useReviewGuidesEnabled(params);
  const artifacts = pullRequestArtifactPage(target, pr, null) !== null;
  const status = usePullRequestStatusActions({ pr, params }).filter(
    ({ id }) => id !== "close" && id !== "reopen",
  );
  const open = (what: PullRequestPart) => () =>
    navigation.navigate("PullRequestPart", { ...params, part: what });
  const threads = agent.threads;
  const askable = agent.canAsk && !agent.disabled;
  const parts: ReadonlyArray<PhoneRowSpec> = [
    {
      key: "description",
      title: gt`Description`,
      detail: firstWords(props.body) ?? gt`No description provided.`,
      onPress: open("description"),
    },
    {
      key: "changes",
      title: gt`What changed`,
      detail: `${gt`${plural(
        { count: pr.changedFiles },
        {
          one: part`${{ count: pr.changedFiles }} file`,
          other: part`${{ count: pr.changedFiles }} files`,
        },
      )}`} · +${pr.additions} −${pr.deletions}`,
      onPress: () => navigation.navigate("PullRequestFile", { ...params, path: "" }),
    },
    {
      key: "checks",
      title: gt({ context: "CI checks row" })`Checks`,
      detail: pullRequestChecksSummary(pr, m).label,
      onPress: open("checks"),
    },
    {
      key: "activity",
      title: gt`Comments and activity`,
      detail: said,
      onPress: open("activity"),
    },
    ...(artifacts
      ? [{ key: "artifacts", title: gt`Artifacts`, detail: "", onPress: open("artifacts") }]
      : []),
    ...(guide
      ? [
          {
            key: "guide",
            title: gt`Review guide`,
            detail: gt`Walks you through the changes`,
            onPress: open("guide"),
          },
        ]
      : []),
  ];
  const others: ReadonlyArray<PhoneRowSpec> = [
    {
      key: "reviewers",
      title: gt`Who reviews it`,
      detail: `${review.title} · ${review.count}`,
      onPress: open("reviewers"),
    },
    {
      key: "branch",
      title: gt({ context: "git branch" })`Branch`,
      detail: `${pr.headBranch} → ${pr.baseBranch} · ${
        branch.busy ? gt`Updating…` : pullRequestBranchSummary(pr, m)
      }`,
      menu: {
        actions: [
          ...branch.actions,
          { id: COPY_BASE, title: gt`Copy base branch ${{ branch: pr.baseBranch }}`, image: COPY },
          { id: COPY_HEAD, title: gt`Copy head branch ${{ branch: pr.headBranch }}`, image: COPY },
        ],
        onPick: (id) => {
          if (id === COPY_BASE) void Clipboard.setStringAsync(pr.baseBranch);
          else if (id === COPY_HEAD) void Clipboard.setStringAsync(pr.headBranch);
          else branch.select(id);
        },
      },
    },
    ...(threads.length > 0
      ? [
          {
            key: "threads",
            title: gt`The conversation behind it`,
            detail:
              threads.length === 1
                ? (threads[0]?.title ?? "")
                : gt`${plural(
                    { count: threads.length },
                    {
                      one: part`${{ count: threads.length }} conversation`,
                      other: part`${{ count: threads.length }} conversations`,
                    },
                  )}`,
            ...(agent.chooseThread
              ? { menu: { actions: agent.threadActions("ask"), onPick: agent.select } }
              : { onPress: () => agent.start("ask") }),
          },
        ]
      : []),
    ...(askable
      ? [
          {
            key: "helpers",
            title: gt`Have an agent help`,
            detail: gt`Explain it, answer the feedback, watch it`,
            menu: {
              actions: agent.actions.map(({ task }) => agent.menuAction(task)),
              onPick: agent.select,
            },
          },
        ]
      : []),
    ...(status.length > 0
      ? [
          {
            key: "status",
            title: gt`Change its status`,
            detail: status.map(({ title }) => title).join(", "),
            menu: {
              actions: status.map(({ id, title, icon }) => ({ id, title, image: icon })),
              onPick: (picked: string) => status.find(({ id }) => id === picked)?.onPress(),
            },
          },
        ]
      : []),
  ];
  return (
    <>
      <PhoneRows rows={parts} />
      <SectionTitle>{gt({ context: "section, the remaining facts" })`More`}</SectionTitle>
      <PhoneRows rows={others} />
      <View style={{ gap: 16, marginTop: 14 }}>
        <PullRequestLabels pr={pr} params={params} />
        <WorkflowRunsAbout
          item={workflowRunsAboutPullRequest(
            {
              projectId: ProjectId.make(params.projectId),
              repository: params.repository,
              number: params.number,
              host: params.host,
            },
            pr.url,
          )}
        />
      </View>
    </>
  );
}

const COPY = "document.on.document";
