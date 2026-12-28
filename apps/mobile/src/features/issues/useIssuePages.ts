import { useAtom } from "@effect/atom-react";
import {
  applyIssueContinuations,
  createIssuePageRereader,
  holdIssuePages,
  type HeldIssuePage,
} from "@t3tools/client-runtime/issue-list";
import type { IssueListTarget } from "@t3tools/client-runtime/state/issues";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { IssueListCursors, IssueListInput } from "@t3tools/contracts/issue";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { msg, useMessages } from "gt-react-native";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { issueEnvironment, type useIssueList } from "../../state/issues";
import { useAtomCommand } from "../../state/use-atom-command";

/** The first pages of a listing with what "Load more" added to them. */
export function useIssuePages(
  list: ReturnType<typeof useIssueList>,
  targets: ReadonlyArray<IssueListTarget>,
  listInput: IssueListInput,
) {
  const messages = useMessages();
  const [pagesAtom] = useState(() =>
    Atom.make<ReadonlyMap<EnvironmentId, HeldIssuePage>>(new Map()),
  );
  const [pages, setPages] = useAtom(pagesAtom);
  const listKey = JSON.stringify(targets);
  const held = holdIssuePages(list.answers, pages, listKey);
  const activeListKey = useRef<string | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Tracks which listing is mounted when a continuation settles.
  useLayoutEffect(() => {
    activeListKey.current = listKey;
    return () => {
      activeListKey.current = null;
    };
  }, [listKey]);
  const loadPage = useAtomCommand(issueEnvironment.listPage, { reportFailure: false });
  const readPage = async (environmentId: EnvironmentId, cursors: IssueListCursors) => {
    const result = await loadPage({ environmentId, input: { ...listInput, cursors } });
    if (!AsyncResult.isFailure(result)) return result.value;
    const failure = squashAtomCommandFailure(result);
    return {
      failure: failure instanceof Error ? failure.message : messages(msg("The next page failed.")),
    };
  };
  const [rereadPages] = useState(createIssuePageRereader);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- A refreshed first page reads the pages "Load more" had reached again from the server, so they show what changed.
  useEffect(() => {
    rereadPages(held, readPage, (environmentId, next) =>
      setPages((current) => new Map(current).set(environmentId, next)),
    );
  });
  const [loadingMore, setLoadingMore] = useState(false);
  const loading = useRef(false);
  const continuable = [...held].filter(
    ([, page]) => page.rereading === null && Object.keys(page.nextCursors).length > 0,
  );
  const moreFailure = [...held.values()].find((page) => page.moreFailure)?.moreFailure ?? null;
  const needsRetry = continuable.some(([, page]) => page.moreFailed);
  const loadMore = async (retry = false) => {
    // With nothing to continue, the spinner and new pages would only re-fire onEndReached forever.
    if (loading.current || continuable.length === 0 || (needsRetry && !retry)) return;
    loading.current = true;
    setLoadingMore(true);
    const loaded = await Promise.all(
      continuable.map(async ([environmentId, page]) => ({
        environmentId,
        page,
        result: await readPage(environmentId, page.nextCursors),
      })),
    );
    loading.current = false;
    setLoadingMore(false);
    if (activeListKey.current !== listKey) return;
    setPages((current) => applyIssueContinuations(current, list.readAnswers(), listKey, loaded));
  };
  return { continuable, held, loadMore, loadingMore, moreFailure, needsRetry };
}
