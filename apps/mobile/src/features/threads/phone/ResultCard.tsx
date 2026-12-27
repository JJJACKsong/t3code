import { useAtomValue } from "@effect/atom-react";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { turnChanges } from "@t3tools/client-runtime/state/thread-repositories";
import {
  resolveThreadCurrentPullRequest,
  type ThreadCurrentPullRequest,
} from "@t3tools/client-runtime/thread-pull-requests";
import { useGT, useMessages } from "gt-react-native";
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";

import { ChangesPill, CHANGES_PILL_HEIGHT } from "../../../components/phone/ChangesPill";
import { PhoneButton } from "../../../components/phone/PhoneButton";
import { PhonePill, pillTouchReach, PillWords } from "../../../components/phone/PhonePill";
import { PhoneText } from "../../../components/phone/PhoneText";
import { usePhoneColors } from "../../../components/phone/phoneTheme";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { useOpenPullRequest } from "../../../native/useOpenPullRequest";
import { useReconciledThreadPullRequests } from "../../../state/pull-request-observations";
import { composerPullRequests } from "../../../state/pull-requests";
import { useEnvironmentQuery } from "../../../state/query";
import { environmentThreadDetails } from "../../../state/threads";
import { MERGE_METHODS } from "../../pull-requests/pullRequestActions";
import { MergeTrouble } from "../../pull-requests/phone/MergeTrouble";
import { useMergeWithUndo } from "../../pull-requests/useMergeWithUndo";
import { pullRequestTarget } from "../../pull-requests/usePullRequestDiff";
import { usePullRequestLiveChecks } from "../../pull-requests/usePullRequestLiveChecks";
import { usePullRequestStack } from "../../pull-requests/usePullRequestStack";

/** What the finished work changed, and the way to merge it. Nothing changed, nothing drawn. */
export function ResultCard(props: { readonly thread: EnvironmentThreadShell }) {
  const { thread } = props;
  const navigation = useNavigation();
  const ref = scopeThreadRef(thread.environmentId, thread.id);
  const checkpoint = useAtomValue(environmentThreadDetails.checkpointSummariesAtom(ref)).findLast(
    (summary) => summary.runId === thread.latestRun?.runId,
  );
  const changes = checkpoint ? turnChanges(checkpoint) : null;
  const current = resolveThreadCurrentPullRequest(
    useReconciledThreadPullRequests(thread.environmentId, thread.pullRequests),
  );
  const pullRequest =
    current !== null && linkOf(current).snapshot?.state !== "closed" ? current : null;
  const changesPill = (raised: boolean) =>
    checkpoint && changes !== null && changes.totals.count > 0 ? (
      <ChangesPill
        changes={changes}
        raised={raised}
        onPress={() =>
          navigation.navigate("ThreadReview", { ...ref, turnCount: checkpoint.checkpointTurnCount })
        }
      />
    ) : null;
  if (pullRequest !== null)
    return <PullRequestResult thread={thread} current={pullRequest} changesPill={changesPill} />;
  const pill = changesPill(false);
  return pill && <Pills>{pill}</Pills>;
}

const linkOf = (current: ThreadCurrentPullRequest) =>
  current.kind === "single" ? current.link : current.top;

const REACH = pillTouchReach(CHANGES_PILL_HEIGHT);

/** Beside each other where they fit, each with the room its touch needs. */
function Pills(props: { readonly children: ReactNode }) {
  return (
    <View
      style={{
        flexDirection: "row",
        flexWrap: "wrap",
        alignItems: "center",
        columnGap: 6,
        rowGap: 2 * REACH,
        paddingVertical: REACH,
      }}
    >
      {props.children}
    </View>
  );
}

function PullRequestResult(props: {
  readonly thread: EnvironmentThreadShell;
  readonly current: ThreadCurrentPullRequest;
  readonly changesPill: (raised: boolean) => ReactNode;
}) {
  const { thread, current } = props;
  const gt = useGT();
  const m = useMessages();
  const colors = usePhoneColors();
  const link = linkOf(current);
  const params = {
    environmentId: thread.environmentId,
    projectId: thread.projectId,
    repository: link.repository,
    number: link.number,
    host: link.host,
  };
  const openPullRequest = useOpenPullRequest({ context: thread });
  const open = () => void openPullRequest(link.url);
  const alreadyMerged = link.snapshot?.state === "merged";
  const detail = useEnvironmentQuery(
    alreadyMerged ? null : composerPullRequests.detail(pullRequestTarget(params)),
  );
  // Checks and commits move while the user is elsewhere.
  useFocusEffect(detail.refresh);
  const pr = usePullRequestLiveChecks(params, detail.data);
  const stack = usePullRequestStack(params, pr);
  const merging = useMergeWithUndo(params, pr, stack);
  const { method } = merging;
  const stage = alreadyMerged ? "merged" : merging.stage;
  const lacks =
    merging.lacks ?? (current.kind === "single" ? null : gt`Open it to merge its stack`);
  const name = pr?.title ?? link.snapshot?.title;
  const title = name === undefined ? `#${link.number}` : `#${link.number} ${name}`;
  if (stage === "merged") {
    const merged = gt({ context: "the pull request has been merged" })`Merged ✓`;
    return (
      <View accessibilityLiveRegion="polite">
        <Pills>
          <PhonePill
            height={CHANGES_PILL_HEIGHT}
            accessibilityLabel={`${title}, ${merged}`}
            accessibilityHint={gt`Opens the pull request`}
            onPress={open}
          >
            <PillWords shrinks color={colors.text}>
              {title}
            </PillWords>
            <PillWords color={colors.primaryText}>{merged}</PillWords>
            <Chevron />
          </PhonePill>
          {props.changesPill(false)}
        </Pills>
      </View>
    );
  }
  const status =
    stage === "sending"
      ? gt`Merging…`
      : stage === "checking"
        ? gt`Not sure yet, checking…`
        : stage === "queued"
          ? gt`Queued to merge`
          : stage === null && pr !== null
            ? lacks
            : null;
  const decision =
    stage === "holding"
      ? {
          label: gt({
            context: "button, takes a merge back before it goes out",
          })`Undo, about to merge`,
          onPress: merging.undo,
        }
      : stage === null && pr !== null && lacks === null
        ? {
            label: gt({ context: "button, merges the pull request" })`Good, merge it`,
            onPress: merging.merge,
          }
        : null;
  const changes = props.changesPill(true);
  return (
    <View
      style={{
        backgroundColor: colors.card,
        borderRadius: 22,
        paddingHorizontal: 8,
        paddingVertical: 4,
        marginTop: 6,
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityHint={gt`Opens the pull request`}
        onPress={open}
        style={{
          minHeight: 48,
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          paddingHorizontal: 8,
          paddingVertical: 4,
        }}
      >
        <View style={{ flex: 1, minWidth: 0 }}>
          <PhoneText size={15} weight="bold" numberOfLines={2} color={colors.text}>
            {title}
          </PhoneText>
          <PhoneText size={13} color={colors.textMuted}>
            {pr === null
              ? link.repository
              : `${link.repository} → ${pr.baseBranch}${lacks === null && method ? ` · ${m(MERGE_METHODS[method].title)}` : ""}`}
          </PhoneText>
          <View accessibilityLiveRegion="polite">
            {status === null ? null : (
              <PhoneText size={13} weight="semibold" color={colors.textMuted}>
                {status}
              </PhoneText>
            )}
          </View>
        </View>
        <Chevron />
      </Pressable>
      {merging.ended === null ? null : (
        <View accessibilityLiveRegion="polite" style={{ paddingHorizontal: 8 }}>
          <MergeTrouble text={merging.ended} detail={merging.endedDetail} />
        </View>
      )}
      {decision === null && changes === null ? null : (
        <Pills>
          {changes}
          {decision === null ? null : <PhoneButton size="compact" tone="primary" {...decision} />}
        </Pills>
      )}
    </View>
  );
}

function Chevron() {
  const { textMuted } = usePhoneColors();
  return <SymbolView name="chevron.right" size={14} type="monochrome" tintColor={textMuted} />;
}
