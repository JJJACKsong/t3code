import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { resolveFilesystemReadAccess } from "@t3tools/client-runtime/state/filesystem";
import {
  branchChangesStatusRevision,
  revisionedQuery,
  workingTreeStatusRevision,
} from "@t3tools/client-runtime/state/revisionedQuery";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useContext, useLayoutEffect, useMemo } from "react";
import { msg, useMessages } from "gt-react-native";

import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ReviewDiffPreviewSource } from "@t3tools/contracts/review";

import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useCheckpointDiff } from "../../state/queries";
import { useAtomCommand } from "../../state/use-atom-command";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentConnection } from "../../state/presentation";
import { lastReviewGitSectionsAtom, reviewEnvironment } from "../../state/review";
import { reviewTurnDiffText } from "@t3tools/client-runtime/state/thread-repositories";
import { lastReviewTurnDiffsAtom, watchReviewSection } from "../../state/reviewTurnDiffs";
import { environmentSession } from "../../state/session";
import { environmentThreadDetails } from "../../state/threads";
import { useSelectedThreadWorktree } from "../../state/use-selected-thread-worktree";
import { useThreadSelection } from "../../state/use-thread-selection";
import { vcsEnvironment } from "../../state/vcs";
import {
  buildReviewSectionItems,
  getReadyReviewCheckpoints,
  getReviewSectionIdForCheckpoint,
  resolveReviewSelectedSectionId,
  reviewDefaultSectionFor,
  reviewTurnDiffsBySectionId,
  type ReviewGitSectionKind,
  type ReviewSectionItem,
} from "./reviewModel";
import { setReviewSelectedSectionId, type ReviewCacheForThread } from "./reviewState";

const NO_CHECKPOINTS_ATOM = Atom.make<readonly never[]>([]);
const NO_GIT_SECTIONS_ATOM = Atom.make<ReadonlyArray<ReviewDiffPreviewSource>>([]).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:review:git-sections:null"),
);
const NO_TURN_DIFFS_ATOM = Atom.make<Readonly<Record<number, string>>>({}).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:review:turn-diffs:null"),
);

export function useReviewSections(input: {
  readonly enabled?: boolean;
  readonly environmentId?: EnvironmentId;
  readonly threadId?: ThreadId;
  readonly reviewCache: ReviewCacheForThread;
}) {
  const { environmentId, reviewCache, threadId } = input;
  const messages = useMessages();
  const enabled = input.enabled ?? true;
  const preferences = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const defaultSection = AsyncResult.isSuccess(preferences)
    ? preferences.value.reviewDefaultSection
    : undefined;
  const fileAccessSession = useEnvironmentQuery(
    environmentId === undefined ? null : environmentSession.sessionStateAtom(environmentId),
  );
  const fileEnvironment = useEnvironmentConnection(environmentId ?? null);
  const fileAccess = resolveFilesystemReadAccess(
    {
      isCatalogReady: fileEnvironment.isReady,
      connection: fileEnvironment.connection,
      session: fileAccessSession.data,
      sessionError: fileAccessSession.error,
    },
    messages,
  );
  const { canReadFiles } = fileAccess;
  const checkpoints = useAtomValue(
    environmentId !== undefined && threadId !== undefined
      ? environmentThreadDetails.checkpointSummariesAtom({ environmentId, threadId })
      : NO_CHECKPOINTS_ATOM,
  );
  const { selectedThreadCwd } = useSelectedThreadWorktree();
  const { selectedThreadProject } = useThreadSelection();
  const atomRegistry = useContext(RegistryContext);
  const diffPreviewQuery = (sourceKind: ReviewGitSectionKind) =>
    canReadFiles && enabled && environmentId !== undefined && selectedThreadCwd !== null
      ? reviewEnvironment.diffPreview({
          environmentId,
          input: { cwd: selectedThreadCwd, sourceKind },
        })
      : null;
  const gitStatus = useEnvironmentQuery(
    enabled && environmentId !== undefined && selectedThreadCwd !== null
      ? vcsEnvironment.status({ environmentId, input: { cwd: selectedThreadCwd } })
      : null,
  );
  const statusRevisionedPreview = (kind: ReviewGitSectionKind) => {
    const query = diffPreviewQuery(kind);
    const detail =
      kind === "working-tree"
        ? workingTreeStatusRevision(gitStatus.data)
        : branchChangesStatusRevision(gitStatus.data);
    return query && revisionedQuery(query, null, detail === undefined ? {} : { detail });
  };
  const workingTreePreview = useEnvironmentQuery(statusRevisionedPreview("working-tree"));
  const branchPreview = useEnvironmentQuery(statusRevisionedPreview("branch-range"));
  const lastGitSections = useAtomValue(
    environmentId !== undefined && selectedThreadCwd !== null
      ? lastReviewGitSectionsAtom(environmentId, selectedThreadCwd)
      : NO_GIT_SECTIONS_ATOM,
  );

  const gitSections = (
    [
      ["working-tree", workingTreePreview],
      ["branch-range", branchPreview],
    ] as const
  ).flatMap(([kind, preview]) =>
    (preview.data?.incomplete
      ? lastGitSections
      : (preview.data?.sources ?? lastGitSections)
    ).filter((source) => source.kind === kind),
  );

  const lastTurnDiffs = useAtomValue(
    environmentId !== undefined && threadId !== undefined
      ? lastReviewTurnDiffsAtom(environmentId, threadId)
      : NO_TURN_DIFFS_ATOM,
  );

  const readyCheckpoints = useMemo(() => getReadyReviewCheckpoints(checkpoints), [checkpoints]);
  const checkpointBySectionId = new Map(
    readyCheckpoints.map((checkpoint) => [getReviewSectionIdForCheckpoint(checkpoint), checkpoint]),
  );
  // Turns show their last answered diff; the active turn's live query below overrides it.
  // Section ids and the selection do not depend on the live query, so they are resolved first.
  const cachedSections = buildReviewSectionItems({
    readyCheckpoints,
    gitSections: canReadFiles || fileAccess.isPending ? gitSections : [],
    turnDiffById: reviewTurnDiffsBySectionId(readyCheckpoints, lastTurnDiffs),
    gitSectionStates: {
      "working-tree": gitSectionState(fileAccess.isPending, workingTreePreview),
      "branch-range": gitSectionState(fileAccess.isPending, branchPreview),
    },
    ...(selectedThreadProject ? { rootName: selectedThreadProject.title } : {}),
    resolve: messages,
  });
  const selectedSectionId = resolveReviewSelectedSectionId(
    cachedSections,
    reviewCache.selectedSectionId,
    defaultSection,
  );

  const selectedCheckpoint =
    selectedSectionId === null ? undefined : checkpointBySectionId.get(selectedSectionId);
  const activeCheckpoint = selectedCheckpoint ?? readyCheckpoints[0] ?? null;
  const activeSectionId = activeCheckpoint
    ? getReviewSectionIdForCheckpoint(activeCheckpoint)
    : null;
  const activeTurnDiff = useCheckpointDiff({
    environmentId: enabled ? (environmentId ?? null) : null,
    threadId: enabled ? (threadId ?? null) : null,
    fromTurnCount:
      enabled && activeCheckpoint ? Math.max(0, activeCheckpoint.checkpointTurnCount - 1) : null,
    toTurnCount: enabled ? (activeCheckpoint?.checkpointTurnCount ?? null) : null,
    ignoreWhitespace: false,
  });
  const activeTurnDiffData = activeTurnDiff.data;
  const activeTurnDiffText = useMemo(
    () => (activeTurnDiffData == null ? null : reviewTurnDiffText(activeTurnDiffData)),
    [activeTurnDiffData],
  );

  const reviewSections = cachedSections.map((section): ReviewSectionItem => {
    if (section.kind === "turn") {
      return section.id === activeSectionId
        ? {
            ...section,
            diff: activeTurnDiffText ?? section.diff,
            isLoading: activeTurnDiff.isPending,
          }
        : section;
    }
    // Keep the selected section while its grant loads, without displaying cached host files.
    return fileAccess.isPending ? { ...section, diff: null, isLoading: true } : section;
  });
  const selectedSection =
    reviewSections.find((section) => section.id === selectedSectionId) ?? null;

  const selectedKind = selectedSection?.kind;
  const selectedTurn = selectedCheckpoint?.checkpointTurnCount;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- protect only the section the mounted review actually displays
  useLayoutEffect(() => {
    if (!enabled || !environmentId) return;
    if (selectedKind === "turn" && threadId && selectedTurn !== undefined) {
      return watchReviewSection(atomRegistry, environmentId, { threadId, turn: selectedTurn });
    }
    if (selectedThreadCwd && (selectedKind === "working-tree" || selectedKind === "branch-range")) {
      return watchReviewSection(atomRegistry, environmentId, {
        cwd: selectedThreadCwd,
        kind: selectedKind,
      });
    }
  }, [
    atomRegistry,
    enabled,
    environmentId,
    threadId,
    selectedTurn,
    selectedThreadCwd,
    selectedKind,
  ]);

  const selectedGitPreview =
    selectedSection?.kind === "working-tree"
      ? workingTreePreview
      : selectedSection?.kind === "branch-range"
        ? branchPreview
        : null;

  const refreshSelectedSection = async () => {
    if (!enabled) {
      return;
    }
    if (selectedSection?.kind === "turn") {
      activeTurnDiff.refresh();
      return;
    }
    if (environmentId !== undefined && selectedThreadCwd !== null) {
      const refreshedKinds =
        selectedSection?.kind === "working-tree" || selectedSection?.kind === "branch-range"
          ? [selectedSection.kind]
          : (["working-tree", "branch-range"] as const);
      for (const sourceKind of refreshedKinds) {
        reviewEnvironment.markDiffPreviewUserRefresh(atomRegistry, {
          environmentId,
          input: { cwd: selectedThreadCwd, sourceKind },
        });
      }
    }
    if (selectedGitPreview) {
      selectedGitPreview.refresh();
    } else {
      workingTreePreview.refresh();
      branchPreview.refresh();
    }
  };

  const selectSection = (sectionId: string) => {
    if (reviewCache.threadKey) {
      setReviewSelectedSectionId(reviewCache.threadKey, sectionId);
    }
    const reviewDefaultSection = reviewDefaultSectionFor(cachedSections, sectionId);
    if (reviewDefaultSection !== null && reviewDefaultSection !== defaultSection) {
      void savePreferences({ reviewDefaultSection });
    }
  };

  return {
    error:
      (selectedSection?.kind === "turn"
        ? activeTurnDiff.error
        : (selectedGitPreview?.error ?? null)) ??
      (selectedSection === null && !fileAccess.isPending && !canReadFiles
        ? (fileAccess.error ?? messages(msg("This connection cannot read local diffs.")))
        : null),
    isSelectedSectionPending:
      selectedSection?.kind === "turn"
        ? activeTurnDiff.isPending
        : (selectedGitPreview?.isPending ?? false),
    reviewSections,
    selectedSection,
    refreshSelectedSection,
    selectSection,
  };
}

function gitSectionState(
  isFileAccessPending: boolean,
  preview: { readonly isPending: boolean; readonly error: string | null },
) {
  if (isFileAccessPending || preview.isPending) return "loading";
  return preview.error === null ? null : "failed";
}
