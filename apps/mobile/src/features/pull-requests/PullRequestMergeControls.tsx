import type { PullRequestDetail } from "@t3tools/contracts/pullRequest";
import { useGT, useMessages } from "gt-react-native";
import { View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { SplitButton } from "../../components/ui/SplitButton";
import { pullRequestStackMergeLabel } from "./pullRequestStack";
import { type PullRequestParams } from "./usePullRequestDiff";
import { PullRequestGlyph } from "./pullRequestGlyphs";
import type { PullRequestStackState } from "./usePullRequestStack";
import { usePullRequestMerge } from "./usePullRequestMerge";

export function PullRequestMergeControls(props: {
  readonly pr: PullRequestDetail;
  readonly params: PullRequestParams;
  readonly stack: PullRequestStackState;
}) {
  const { pr, stack } = props;
  const gt = useGT();
  const m = useMessages();
  const merge = usePullRequestMerge(props);
  const { permissions, stateAction, busy, scope, reason, canMerge, label, status, checkingStack } =
    merge;
  return (
    <View className="gap-2 border-t border-border-subtle p-3">
      <SplitButton
        label={
          busy || stateAction.busy
            ? gt`Working…`
            : !permissions.connected
              ? gt`Reconnect to merge`
              : (status?.label ?? label)
        }
        accessibilityLabel={
          status
            ? status.label
            : scope
              ? pullRequestStackMergeLabel(label, scope.layers.length, pr.number, m)
              : label
        }
        icon={status?.icon ?? PullRequestGlyph.merged}
        disabled={status?.action ? stateAction.busy : !canMerge || status !== null}
        loading={busy || stateAction.busy || (!status?.action && checkingStack)}
        onPress={() =>
          status?.action ? void stateAction.perform(status.action) : merge.confirm("merge")
        }
        menuTitle={gt`Merge options`}
        actions={merge.menuActions}
        onPressAction={merge.selectMenuAction}
      />
      {permissions.connected && !status && reason ? (
        <Text className="px-1 text-xs text-foreground-muted">{reason}</Text>
      ) : null}
      {stack.error && stack.supportsStackActions ? (
        <Button label={gt`Retry stack lookup`} tone="text" onPress={stack.refresh} />
      ) : null}
    </View>
  );
}
