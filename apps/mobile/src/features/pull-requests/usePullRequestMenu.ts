import { useGT, useMessages, select } from "gt-react-native";
import { canPerformPullRequestAction } from "@t3tools/client-runtime/pull-request-actions";
import { openOnProviderLabel, PR_ACTION_ICONS, pullRequestActionLabel } from "./pullRequestActions";
import { usePullRequestPermissions } from "./usePullRequestPermissions";
import { usePullRequestAction } from "./usePullRequestAction";
import { useNavigation } from "@react-navigation/native";
import { type PullRequestDetail } from "@t3tools/contracts/pullRequest";
import { copyPullRequestLink, sharePullRequestLink } from "./pullRequestLink";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { type AppBarMenu } from "../../components/ui/AppBar";
import { usePullRequestConnected } from "./usePullRequestConnected";
import { type PullRequestParams } from "./usePullRequestDiff";
import { usePullRequestMaintainerEdits } from "./usePullRequestMaintainerEdits";
import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import { changeRequestTermKind } from "../../lib/changeRequestTerm";

/** What can be done with a pull request besides merging it, as its page's menu. */
export function usePullRequestMenu(input: {
  readonly params: PullRequestParams;
  readonly pr: PullRequestDetail | null;
  /** Where it lives on its host, when that is known. */
  readonly link:
    | (Parameters<typeof copyPullRequestLink>[0] & Pick<PullRequestDetail, "provider">)
    | null;
  readonly permissions: ReturnType<typeof usePullRequestPermissions>;
  readonly savingDescription: boolean;
}): AppBarMenu {
  const { params, pr, link, permissions } = input;
  const navigation = useNavigation();
  const gt = useGT();
  const messages = useMessages();
  const connected = usePullRequestConnected(params.environmentId);
  const terminology = sourceControlClients.get(
    (pr ?? params.initialSummary)?.provider,
  ).changeRequest;
  const action = usePullRequestAction(params, pr);
  const maintainerEdits = usePullRequestMaintainerEdits(
    params,
    pr,
    permissions.canEditMaintainerEdits,
  );
  const showsDeleteBranch = pr !== null && canPerformPullRequestAction(pr, "delete-branch");
  const stateAction = action.available("close")
    ? "close"
    : action.available("reopen")
      ? "reopen"
      : null;
  const runStateAction = () =>
    stateAction === "close" ? action.confirmClose() : void action.perform("reopen");
  const confirmDeleteBranch = () =>
    pr &&
    action.confirm(
      "delete-branch",
      pullRequestActionLabel("delete-branch", terminology, messages),
      gt`Delete ${{ branch: pr.headBranch }} from ${{ repository: pr.headRepositoryNameWithOwner ?? pr.repository }}? Local branches and worktrees are not changed.`,
    );
  return {
    title: gt`${select(
      { term: changeRequestTermKind(terminology) },
      {
        mr: "Merge request",
        cr: "Change request",
        other: "Pull request",
      },
    )} actions`,
    icon: "ellipsis",
    items: [
      ...(permissions.verdicts.length
        ? [
            {
              id: "submit-review",
              title: gt`Submit review`,
              icon: "text.bubble",
              onPress: () =>
                navigation.navigate("PullRequestReview", {
                  ...params,
                  mode: "review",
                  reviewedHeadSha: pr?.headSha,
                }),
            },
          ]
        : []),
      ...(permissions.canComment
        ? [
            {
              id: "add-comment",
              title: gt`Add comment`,
              icon: "plus.bubble",
              onPress: () =>
                navigation.navigate("PullRequestReview", { ...params, mode: "comment" }),
            },
          ]
        : []),
      ...(permissions.canEditChangeRequest
        ? [
            {
              id: "edit-title",
              title: gt`Edit title`,
              icon: "pencil",
              onPress: () => navigation.navigate("PullRequestEdit", { ...params, field: "title" }),
            },
            {
              id: "edit-description",
              title: gt`Edit description`,
              icon: "doc.text",
              disabled: input.savingDescription,
              subtitle: input.savingDescription ? gt`Saving…` : undefined,
              onPress: () => navigation.navigate("PullRequestEdit", { ...params, field: "body" }),
            },
          ]
        : []),
      ...(maintainerEdits.visible
        ? [
            {
              id: "maintainer-edits",
              title: gt`Allow edits from maintainers`,
              icon: "pencil",
              selected: maintainerEdits.value,
              disabled: maintainerEdits.saving,
              subtitle: maintainerEdits.subtitle,
              onPress: maintainerEdits.toggle,
            },
          ]
        : []),
      ...(link
        ? [
            {
              id: "open-on-provider",
              title: openOnProviderLabel(link.provider, messages),
              icon: "arrow.up.right",
              onPress: () => void tryOpenExternalUrl(link.url, "pull-request"),
            },
            {
              id: "copy-link",
              title: gt`Copy link`,
              icon: "link",
              onPress: () => copyPullRequestLink(link),
            },
            {
              id: "share",
              title: gt`Share…`,
              icon: "square.and.arrow.up",
              onPress: () => sharePullRequestLink(link),
            },
          ]
        : []),
      ...(stateAction
        ? [
            {
              id: "state",
              title: pullRequestActionLabel(stateAction, terminology, messages),
              icon: PR_ACTION_ICONS[stateAction],
              destructive: stateAction === "close",
              onPress: runStateAction,
            },
          ]
        : []),
      ...(showsDeleteBranch
        ? [
            {
              id: "delete-branch",
              title: pullRequestActionLabel("delete-branch", terminology, messages),
              icon: PR_ACTION_ICONS["delete-branch"],
              destructive: true,
              disabled: !action.available("delete-branch"),
              subtitle: action.busy
                ? gt`Deleting…`
                : connected
                  ? pr.headBranch
                  : gt`Reconnect to delete this branch.`,
              onPress: confirmDeleteBranch,
            },
          ]
        : []),
    ],
  };
}
