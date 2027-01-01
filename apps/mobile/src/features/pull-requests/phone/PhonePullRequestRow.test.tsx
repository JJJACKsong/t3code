// oxlint-disable t3code/no-mock-soup-in-tests -- React Native primitives have no jsdom counterpart.
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { PullRequestListEntry } from "@t3tools/contracts/pullRequest";
import { SourceControlProviderKind } from "@t3tools/contracts/sourceControl";
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

vi.mock("react-native", () => ({
  Pressable: (props: { accessibilityLabel?: string; onPress?: () => void; children?: ReactNode }) =>
    createElement(
      "button",
      { type: "button", "aria-label": props.accessibilityLabel, onClick: props.onPress },
      props.children,
    ),
  Text: (props: { children?: ReactNode }) => createElement("span", null, props.children),
  View: (props: { children?: ReactNode }) => createElement("div", null, props.children),
}));
vi.mock("gt-react-native", async (importOriginal) => {
  const gt = await importOriginal<typeof import("gt-react-native")>();
  const sourceGT = await gt.getGT();
  return { ...gt, useGT: () => sourceGT, useMessages: () => gt.mSource };
});
vi.mock("../../../components/phone/PhoneIconButton", () => ({
  PhoneIconButton: (props: { accessibilityLabel?: string; onPress?: () => void }) =>
    createElement("button", {
      type: "button",
      "aria-label": props.accessibilityLabel,
      onClick: props.onPress,
    }),
}));
vi.mock("../../../components/phone/PhoneText", () => ({
  PhoneText: (props: { children?: ReactNode }) => createElement("span", null, props.children),
}));
vi.mock("../../../components/phone/PhoneRow", () => ({
  PhoneRow: (props: {
    overline?: string;
    title: string;
    titleLines?: number;
    detail?: string;
    detailLines?: number;
    accessibilityLabel?: string;
  }) =>
    createElement(
      "article",
      {
        "aria-label": props.accessibilityLabel,
        "data-title-lines": props.titleLines ?? "",
        "data-detail-lines": props.detailLines ?? "",
      },
      createElement("h3", null, props.title),
      createElement("p", null, props.detail),
    ),
}));
vi.mock("../../../components/phone/phoneTheme", () => ({
  ROW_GAP: 2,
  usePhoneColors: () => ({ textMuted: "#aaa" }),
}));
vi.mock("../../../components/phone/StandingShape", () => ({ StandingShape: () => null }));
vi.mock("../../../components/RelativeTime", () => ({
  RelativeTime: () => createElement("span", null, "2m"),
}));
vi.mock("../../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../../components/ui/Menu", () => ({
  Menu: (props: { children?: ReactNode }) => createElement("div", null, props.children),
}));

import { PhonePullRequestRow } from "./PhonePullRequestRow";
import type { EnvironmentPullRequestListEntry } from "../pullRequestList";

function makePr(patch: Partial<PullRequestListEntry> = {}): EnvironmentPullRequestListEntry {
  return {
    environmentId: EnvironmentId.make("env-1"),
    number: 42,
    provider: SourceControlProviderKind.make("github"),
    host: "github.com",
    repository: "org/repo",
    projectId: "proj-1" as PullRequestListEntry["projectId"],
    projectTitle: "Project",
    title: "Fix mobile header",
    url: "https://github.com/org/repo/pull/42",
    author: { login: "octocat", name: null, avatarUrl: null },
    headBranch: "fix/header",
    baseBranch: "main",
    state: "open",
    isDraft: false,
    mergeability: "unknown",
    checksState: "pending",
    reviewDecision: "review-required",
    additions: 10,
    deletions: 2,
    createdAt: "2026-12-27T00:00:00Z",
    updatedAt: "2026-12-27T01:00:00Z",
    observedAt: 1,
    viewerReviewRequested: true,
    labels: [],
    ...patch,
  };
}

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

const renderPr = async (patch: Partial<PullRequestListEntry>) => {
  await act(async () => {
    root.render(
      <PhonePullRequestRow
        item={makePr(patch)}
        place="t3code"
        first
        last
        busy={false}
        onSelect={vi.fn()}
        getActions={() => []}
        onAction={vi.fn()}
      />,
    );
  });
  return container.querySelector("p")?.textContent ?? "";
};

it("surfaces Waiting for your review when CI, failure, conflict, or draft masks it", async () => {
  expect(await renderPr({ checksState: "pending", viewerReviewRequested: true })).toBe(
    "Checks are still running · Waiting for your review",
  );
  const article = container.querySelector("article");
  expect(article?.getAttribute("data-title-lines")).toBe("2");
  expect(article?.getAttribute("data-detail-lines")).toBe("2");
  expect(await renderPr({ checksState: "failing", viewerReviewRequested: true })).toBe(
    "A check didn't pass · Waiting for your review",
  );
  expect(
    await renderPr({
      checksState: "passing",
      mergeability: "conflicting",
      viewerReviewRequested: true,
    }),
  ).toBe("Clashes with newer code · Waiting for your review");
  expect(await renderPr({ isDraft: true, viewerReviewRequested: true })).toBe(
    "Still a draft · Waiting for your review",
  );
});

it("does not duplicate Waiting for your review when it is already the primary standing", async () => {
  const detail = await renderPr({
    checksState: "passing",
    reviewDecision: "review-required",
    viewerReviewRequested: true,
  });
  expect(detail).toBe("Waiting for your review");
});

it("does not falsely show Waiting for your review once approved, closed, merged, or unrequested", async () => {
  expect(
    await renderPr({
      checksState: "pending",
      reviewDecision: "approved",
      viewerReviewRequested: true,
    }),
  ).not.toContain("Waiting for your review");
  expect(
    await renderPr({
      state: "merged",
      viewerReviewRequested: true,
    }),
  ).not.toContain("Waiting for your review");
  expect(
    await renderPr({
      state: "closed",
      viewerReviewRequested: true,
    }),
  ).not.toContain("Waiting for your review");
  expect(
    await renderPr({
      checksState: "pending",
      viewerReviewRequested: false,
    }),
  ).not.toContain("Waiting for your review");
  expect(
    await renderPr({
      provider: SourceControlProviderKind.make("bitbucket"),
      checksState: "pending",
      viewerReviewRequested: true,
    }),
  ).not.toContain("Waiting for your review");
});
