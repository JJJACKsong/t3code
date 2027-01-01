// oxlint-disable t3code/no-mock-soup-in-tests -- Tests phone room message Markdown rendering and link tap handling with minimal RN doubles in jsdom.
import { EnvironmentId, IsoDateTime, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  RoomEntryId,
  RoomHandle,
  RoomId,
  RoomSeatId,
  type ProjectRoomSeatView,
} from "@t3tools/contracts/room";
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { formatRoomMessageMarkdown, PhoneRoomMessage } from "./PhoneRoomMessage";

const state = vi.hoisted(() => ({
  lastMarkdownProps: null as null | {
    readonly markdown: string;
    readonly preserveSoftBreaks?: boolean;
    readonly onLinkPress?: (href: string) => void;
  },
  openWebLink: vi.fn(),
}));

const slot = vi.hoisted(
  () =>
    ({ children }: { readonly children?: ReactNode }) =>
      createElement("div", null, children),
);

vi.mock("react-native", () => ({
  Image: () => null,
  Pressable: slot,
  View: slot,
}));
vi.mock("@react-navigation/native", () => ({
  StackActions: { push: vi.fn() },
  useNavigation: () => ({ navigate: vi.fn(), dispatch: vi.fn() }),
}));
vi.mock("../../../components/phone/PhoneText", () => ({
  PhoneText: ({ children }: { readonly children?: ReactNode }) =>
    createElement("span", null, children),
}));
vi.mock("../../../components/phone/phoneTheme", () => ({
  ROW_GAP: 3,
  tapHaptic: () => {},
  usePhoneColors: () => ({
    card: "#ffffff",
    text: "#111111",
    textMuted: "#666666",
    accent: "#dbeafe",
    onAccent: "#1e3a8a",
    primary: "#2563eb",
  }),
}));
vi.mock("../../../components/phone/SheetList", () => ({ SheetList: () => null }));
vi.mock("../../../components/phone/WorkspaceIcon", () => ({ LetterShape: () => null }));
vi.mock("../../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../../lib/openExternalUrl", () => ({
  tryOpenWebLink: (...args: unknown[]) => state.openWebLink(...args),
}));
vi.mock("../../../native/SelectableMarkdownText", () => ({
  SelectableMarkdownText: (props: {
    readonly markdown: string;
    readonly preserveSoftBreaks?: boolean;
    readonly onLinkPress?: (href: string) => void;
  }) => {
    state.lastMarkdownProps = props;
    return createElement("div", { "data-testid": "md" }, props.markdown);
  },
}));
vi.mock("../../files/FileMarkdownPreview", () => ({
  useMarkdownPreviewStyles: () => ({ nativeTextStyle: {} }),
}));
vi.mock("../roomArtifact", () => ({
  roomArtifactPlace: () => ({}),
  roomMessageSource: (_item: unknown, seats: readonly ProjectRoomSeatView[]) => ({
    seat: seats[0],
  }),
  useRoomArtifact: () => ({ name: "f", image: false, uri: null, available: false, open: () => {} }),
}));

describe("formatRoomMessageMarkdown", () => {
  it("expands legacy single-line turn summaries with colon/stop bullets and separates edited files", () => {
    const legacy = "本轮完成：已完成两项修复： - 修复群聊换行。 - 修复用量限制页\n改动：a.ts, b.ts";
    expect(formatRoomMessageMarkdown(legacy)).toBe(
      "本轮完成：已完成两项修复：\n\n- 修复群聊换行。\n- 修复用量限制页\n\n改动：a.ts, b.ts",
    );
  });

  it("leaves already multi-line Markdown summaries untouched", () => {
    const modern = "本轮完成：\n- 第一项\n- 第二项\n\n改动：a.ts";
    expect(formatRoomMessageMarkdown(modern)).toBe(modern);
  });

  it("never alters inline code spans or prose dashes", () => {
    const withCode = "本轮完成：已运行 `foo： - bar` 且结果 A - B 正常";
    expect(formatRoomMessageMarkdown(withCode)).toBe(withCode);
  });

  it("adds a newline before a leading list item in legacy summaries", () => {
    const leadingList = "本轮完成：- 第一项。 - 第二项";
    expect(formatRoomMessageMarkdown(leadingList)).toBe("本轮完成：\n- 第一项。\n- 第二项");
  });
});

describe("PhoneRoomMessage", () => {
  let root: Root;
  let container: HTMLDivElement;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    state.lastMarkdownProps = null;
    state.openWebLink.mockClear();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  it("renders formatted Markdown with preserveSoftBreaks and opens links", () => {
    const host = EnvironmentId.make("env-1");
    const roomId = RoomId.make("room-1");
    const seat: ProjectRoomSeatView = {
      seatId: RoomSeatId.make("seat-1"),
      roomId,
      handle: RoomHandle.make("worker"),
      name: "Worker",
      responsibility: "",
      role: "seat",
      targetProjectId: ProjectId.make("project-1"),
      environmentId: host,
      threadId: ThreadId.make("thread-1"),
      workspaceMode: "worktree",
      letCook: true,
      lastSeenSeq: 0,
      directoryVersionSeen: 1,
      createdAt: IsoDateTime.make("2027-01-01T12:00:00.000Z"),
      threadTitle: "Worker",
      projectTitle: "T3 Code",
      modelSelection: null,
      state: "idle",
      activeRunSummary: null,
      unreadCount: 0,
      worktreePath: null,
      branch: "main",
      latestTurnSummary: null,
      pendingRequestCount: 0,
    };

    act(() => {
      root.render(
        createElement(PhoneRoomMessage, {
          cards: undefined,
          host,
          seats: [seat],
          time: "12:04",
          actions: () => {},
          preview: () => {},
          item: {
            type: "member_bubble",
            id: RoomEntryId.make("entry-1"),
            seq: 1,
            kind: "turn_summary",
            fromSeatId: seat.seatId,
            fromHandle: seat.handle,
            toHandles: [],
            visibility: "room",
            text: "本轮完成：完成： - 详情见 [文档](https://example.com)\n改动：a.ts",
            artifactRefs: [],
            sourceThreadId: seat.threadId,
            sourceRunId: null,
            runStatus: "completed",
            createdAt: IsoDateTime.make("2027-01-01T12:04:00.000Z"),
            isLong: false,
            isWorkflow: false,
          },
        }),
      );
    });

    expect(state.lastMarkdownProps?.preserveSoftBreaks).toBe(true);
    expect(state.lastMarkdownProps?.markdown).toBe(
      "本轮完成：完成：\n\n- 详情见 [文档](https://example.com)\n\n改动：a.ts",
    );
    state.lastMarkdownProps?.onLinkPress?.("https://example.com");
    expect(state.openWebLink).toHaveBeenCalledWith("https://example.com", "markdown-link");
  });
});
