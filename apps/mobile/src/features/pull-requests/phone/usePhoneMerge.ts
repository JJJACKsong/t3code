import { useNavigation } from "@react-navigation/native";
import { pullRequestStackLayerBases } from "@t3tools/client-runtime/pull-request-stack";
import type { PullRequestDetail } from "@t3tools/contracts/pullRequest";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";

import * as Dialog from "../../../components/ui/Dialog";
import { holdMerge, mergeNow } from "../mergeHold";
import { mergeProblems, UNKNOWN_COMMIT } from "../mergeStanding";
import { pinnedMerge, readPullRequestAnew } from "../pinnedMerge";
import { useSharedMerge } from "../useMergeWithUndo";
import type { PullRequestParams } from "../usePullRequestDiff";
import { usePullRequestMerge } from "../usePullRequestMerge";
import type { PullRequestStackState } from "../usePullRequestStack";

/**
 * Merging on a phone: at a press where nothing is missing, with a moment to take it back; else, and
 * for several layers at once, only after every one of them was named with what it still lacks.
 */
export function usePhoneMerge(props: {
  readonly pr: PullRequestDetail;
  readonly params: PullRequestParams;
  readonly stack: PullRequestStackState;
}) {
  const { pr, params, stack } = props;
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const merge = usePullRequestMerge(props);
  const shared = useSharedMerge(params, pr);
  const [reading, setReading] = useState(false);
  const { method, permissions, scope } = merge;
  const layers = scope?.layers.length ?? 1;
  const problemsOf = (shown: PullRequestDetail) => [
    ...new Set(mergeProblems(shown, permissions, m).map(({ text }) => text)),
  ];
  const problems = problemsOf(pr);
  const reason = merge.reason ?? (pr.headSha === undefined ? m(UNKNOWN_COMMIT) : null);
  const canMerge =
    merge.canMerge && reason === null && merge.status === null && shared.stage === null && !reading;

  const pinned = (shown: PullRequestDetail, below: ReadonlyArray<PullRequestDetail>) =>
    method === undefined
      ? null
      : pinnedMerge({
          params,
          pr: shown,
          method,
          ...(stack.stack && scope
            ? {
                stack: {
                  stackNumber: stack.stack.number,
                  expectedStackHeads: scope.heads,
                  below,
                },
              }
            : {}),
          resolve: m,
        });
  const ask = (warning: string, complete: boolean, confirmed: ReturnType<typeof pinned>) =>
    Dialog.alert(merge.mergeTitle, [warning, merge.mergeMessage].join("\n\n"), [
      { text: gt`Cancel`, style: "cancel" },
      {
        text: complete
          ? merge.label
          : gt({ context: "button, merges although something is missing" })`Merge anyway`,
        onPress: () => confirmed && mergeNow(confirmed),
      },
    ]);
  const askForStack = async (
    shownStack: NonNullable<typeof stack.stack>,
    heads: NonNullable<typeof scope>["heads"],
  ) => {
    setReading(true);
    const read = await Promise.all(
      heads.map(async ({ number, headSha }) => ({
        number,
        headSha,
        // The page names the branch of its own pull request, the stack those of the layers below.
        bases:
          number === pr.number ? [pr.baseBranch] : pullRequestStackLayerBases(shownStack, number),
        now: await readPullRequestAnew(params, number),
      })),
    );
    setReading(false);
    if (!navigation.isFocused()) return;
    const unread = read.filter(({ now }) => now === null).map(({ number }) => `#${number}`);
    if (unread.length > 0) {
      Dialog.alert(
        gt`Nothing was merged`,
        gt`The current state of ${{ layers: unread.join(", ") }} could not be read. Try again.`,
      );
      return;
    }
    const shown = read.flatMap(({ now }) => (now === null ? [] : [now]));
    const top = shown.at(-1);
    const moved = read.filter(
      ({ headSha, bases, now }) =>
        now?.headSha !== headSha || now.state !== "open" || !bases.includes(now.baseBranch),
    );
    if (top === undefined || top.headSha !== pr.headSha || moved.length > 0) {
      stack.refresh();
      Dialog.alert(
        gt`Nothing was merged`,
        gt`The stack changed in the meantime. Take another look before you merge it.`,
      );
      return;
    }
    const lacks = shown.map((layer) => ({ number: layer.number, texts: problemsOf(layer) }));
    ask(
      lacks
        .map(({ number, texts }) =>
          texts.length > 0
            ? gt`#${{ number }}: ${{ problems: texts.join(", ") }}`
            : gt`#${{ number }}: nothing is missing`,
        )
        .join("\n"),
      lacks.every(({ texts }) => texts.length === 0),
      pinned(top, shown.slice(0, -1)),
    );
  };
  const press = () => {
    if (!canMerge) return;
    if (stack.stack && scope && layers > 1) {
      void askForStack(stack.stack, scope.heads);
      return;
    }
    const single = pinned(pr, []);
    if (problems.length > 0)
      ask(gt`It is not ready yet: ${{ problems: problems.join(", ") }}.`, false, single);
    else if (single) holdMerge(single);
  };
  return { ...merge, ...shared, reason, canMerge, layers, problems, reading, press };
}
