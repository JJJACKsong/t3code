import { useAtomValue } from "@effect/atom-react";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { turnChanges } from "@t3tools/client-runtime/state/thread-repositories";
import {
  resolveThreadCurrentPullRequest,
  type ThreadCurrentPullRequest,
} from "@t3tools/client-runtime/thread-pull-requests";
import { part, plural, useGT, useMessages } from "gt-react-native";
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";

import { PhoneButton } from "../../../components/phone/PhoneButton";
import { PhoneText } from "../../../components/phone/PhoneText";
import { usePhoneColors } from "../../../components/phone/phoneTheme";
import { useOpenPullRequest } from "../../../native/useOpenPullRequest";
import { useReconciledThreadPullRequests } from "../../../state/pull-request-observations";
import { composerPullRequests } from "../../../state/pull-requests";
import { useEnvironmentQuery } from "../../../state/query";
import { environmentThreadDetails } from "../../../state/threads";
import { MERGE_METHODS } from "../../pull-requests/pullRequestActions";
import { useMergeWithUndo } from "../../pull-requests/useMergeWithUndo";
import { pullRequestTarget } from "../../pull-requests/usePullRequestDiff";
import { usePullRequestLiveChecks } from "../../pull-requests/usePullRequestLiveChecks";
import { usePullRequestStack } from "../../pull-requests/usePullRequestStack";

/** What the finished work changed, and the way to merge it. Nothing changed, nothing drawn. */
export function ResultCard(props: { readonly thread: EnvironmentThreadShell }) {
  const { thread } = props;
  const gt = useGT();
  const navigation = useNavigation();
  const ref = scopeThreadRef(thread.environmentId, thread.id);
  const checkpoint = useAtomValue(environmentThreadDetails.checkpointSummariesAtom(ref)).findLast(
    (summary) => summary.runId === thread.latestRun?.runId,
  );
  const totals = checkpoint ? turnChanges(checkpoint).totals : null;
  const current = resolveThreadCurrentPullRequest(
    useReconciledThreadPullRequests(thread.environmentId, thread.pullRequests),
  );
  const changed = totals !== null && totals.count > 0;
  const seeChanges = (
    <PhoneButton
      fullWidth
      label={gt({ context: "button, shows what the work changed" })`What changed`}
      onPress={() =>
        navigation.navigate("ThreadReview", {
          ...ref,
          ...(changed && checkpoint ? { turnCount: checkpoint.checkpointTurnCount } : {}),
        })
      }
    />
  );
  if (current !== null && linkOf(current).snapshot?.state !== "closed")
    return <PullRequestResult thread={thread} current={current} seeChanges={seeChanges} />;
  if (!changed) return null;
  return (
    <ResultFrame
      title={gt`${plural(
        { count: totals.count },
        {
          one: part`${{ count: totals.count }} file changed`,
          other: part`${{ count: totals.count }} files changed`,
        },
      )}`}
      detail={`+${totals.additions} −${totals.deletions}`}
    >
      {seeChanges}
    </ResultFrame>
  );
}

const linkOf = (current: ThreadCurrentPullRequest) =>
  current.kind === "single" ? current.link : current.top;

function ResultFrame(props: {
  readonly title: string;
  readonly detail: string;
  readonly onOpen?: () => void;
  readonly children: ReactNode;
}) {
  const colors = usePhoneColors();
  const gt = useGT();
  const words = (
    <>
      <PhoneText size={16} weight="bold" color={colors.text}>
        {props.title}
      </PhoneText>
      <PhoneText size={13} color={colors.textMuted}>
        {props.detail}
      </PhoneText>
    </>
  );
  const box = {
    minHeight: 48,
    justifyContent: "center",
    paddingHorizontal: 10,
    paddingVertical: 6,
  } as const;
  return (
    <View
      style={{
        backgroundColor: colors.card,
        borderRadius: 28,
        padding: 8,
        gap: 6,
        marginTop: 12,
      }}
    >
      {props.onOpen ? (
        <Pressable
          accessibilityRole="button"
          accessibilityHint={gt`Opens the pull request`}
          onPress={props.onOpen}
          style={box}
        >
          {words}
        </Pressable>
      ) : (
        <View style={box}>{words}</View>
      )}
      {props.children}
    </View>
  );
}

function PullRequestResult(props: {
  readonly thread: EnvironmentThreadShell;
  readonly current: ThreadCurrentPullRequest;
  readonly seeChanges: ReactNode;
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
  const title = pr?.title ?? link.snapshot?.title;
  const place =
    stage === "merged" ? (
      <View
        style={{
          minHeight: 48,
          borderRadius: 24,
          paddingHorizontal: 12,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: colors.accent,
        }}
      >
        <PhoneText size={15} weight="bold" color={colors.onAccent}>
          {gt({ context: "the pull request has been merged" })`Merged ✓`}
        </PhoneText>
      </View>
    ) : stage === "holding" ? (
      <PhoneButton
        fullWidth
        tone="primary"
        label={gt({
          context: "button, takes a merge back before it goes out",
        })`Undo, about to merge`}
        onPress={merging.undo}
      />
    ) : stage === "sending" ? (
      <PhoneButton fullWidth tone="primary" loading label={gt`Merging…`} onPress={() => {}} />
    ) : stage === "checking" ? (
      <PhoneButton fullWidth loading label={gt`Not sure yet, checking…`} onPress={() => {}} />
    ) : stage === "queued" ? (
      <PhoneButton
        fullWidth
        tone="text"
        label={gt`Queued to merge`}
        accessibilityHint={gt`Opens the pull request`}
        onPress={open}
      />
    ) : pr === null ? (
      <PhoneButton
        fullWidth
        tone="text"
        loading={detail.isPending}
        label={gt({ context: "button, opens the pull request" })`Take a look`}
        onPress={open}
      />
    ) : lacks !== null ? (
      <PhoneButton
        fullWidth
        tone="text"
        label={lacks}
        accessibilityHint={gt`Opens the pull request`}
        onPress={open}
      />
    ) : (
      <PhoneButton
        fullWidth
        tone="primary"
        label={gt({ context: "button, merges the pull request" })`Good, merge it`}
        onPress={merging.merge}
      />
    );
  return (
    <ResultFrame
      title={title === undefined ? `#${link.number}` : `#${link.number} ${title}`}
      detail={
        pr === null
          ? link.repository
          : `${link.repository} → ${pr.baseBranch}${lacks === null && method ? ` · ${m(MERGE_METHODS[method].title)}` : ""}`
      }
      onOpen={open}
    >
      {merging.ended === null || stage === "merged" ? null : (
        <PhoneText
          size={13}
          color={colors.danger}
          accessibilityLiveRegion="polite"
          style={{ paddingHorizontal: 10 }}
        >
          {merging.ended}
        </PhoneText>
      )}
      <View style={{ flexDirection: "row", gap: 6 }}>
        <View style={{ flex: 1 }}>{props.seeChanges}</View>
        <View style={{ flex: 1 }} accessibilityLiveRegion="polite">
          {place}
        </View>
      </View>
    </ResultFrame>
  );
}
