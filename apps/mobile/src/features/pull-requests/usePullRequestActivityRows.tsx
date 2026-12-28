import {
  parsePullRequestAnchor,
  pullRequestAnchorMatchesUrl,
  resolvePullRequestReviewAnchor,
} from "@t3tools/shared/pullRequestAnchor";
import { T, useMessages } from "gt-react-native";
import {
  filterPullRequestActivity,
  type ActivityFilter,
} from "@t3tools/client-runtime/pull-request-activity-filter";
import { usePullRequestPermissions } from "./usePullRequestPermissions";
import { useNavigation } from "@react-navigation/native";
import {
  pullRequestConversationThreads,
  type PullRequestDetail,
} from "@t3tools/contracts/pullRequest";
import { AppText as Text } from "../../components/ui/AppText";
import { composerPullRequests } from "../../state/pull-requests";
import { useEnvironmentQuery } from "../../state/query";
import { pullRequestTimelineRows } from "./PullRequestTimeline";
import { pullRequestTarget as requestTarget, type PullRequestParams } from "./usePullRequestDiff";

export function usePullRequestActivityRows(
  params: PullRequestParams,
  filter: ActivityFilter,
  provider: PullRequestDetail["provider"] | undefined,
  permissions: ReturnType<typeof usePullRequestPermissions>,
) {
  const navigation = useNavigation();
  const messages = useMessages();
  const result = useEnvironmentQuery(composerPullRequests.activity(requestTarget(params)));
  const filtered =
    result.data && provider ? filterPullRequestActivity(result.data, filter, provider) : null;
  const rows = (() => {
    if (!filtered) return [];
    const rows = pullRequestTimelineRows(
      filtered.activity,
      params,
      navigation,
      { permissions, onChanged: result.refresh, provider },
      filter.newestFirst,
      messages,
    );
    if (!rows.length)
      rows.push({
        key: "empty",
        date: "",
        content: (
          <Text className="py-6 text-sm text-foreground-muted">
            <T>No activity matches these filters.</T>
          </Text>
        ),
      });
    return rows;
  })();
  const location = parsePullRequestAnchor(params.navigationUrl);
  const anchor =
    location?.kind !== "timeline"
      ? null
      : result.data
        ? resolvePullRequestReviewAnchor(
            location.anchor,
            result.data.comments,
            result.data.reviewThreads,
          )
        : location.anchor;
  const targetComment = anchor
    ? result.data?.comments.find((comment) => pullRequestAnchorMatchesUrl(anchor, comment.url))
    : null;
  const targetThread = anchor
    ? result.data &&
      pullRequestConversationThreads(result.data).find((thread) =>
        thread.comments.some((comment) => pullRequestAnchorMatchesUrl(anchor, comment.url)),
      )
    : null;
  const targetKey = targetThread
    ? `discussion:${targetThread.id}`
    : targetComment
      ? `comment:${targetComment.id}`
      : null;
  return {
    rows,
    targetKey,
    targetThread,
    hiddenCount: filtered?.hiddenCount ?? 0,
    pending: result.isPending && !result.data,
    error: result.error,
  };
}
