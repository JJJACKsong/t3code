import {
  EnvironmentId,
  IsoDateTime,
  MessageId,
  ProjectId,
  RunId,
  RuntimeRequestId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import {
  RoomEntryId,
  RoomHandle,
  RoomId,
  RoomSeatId,
  type ProjectRoomEntry,
  type ProjectRoomPendingRequestRef,
  type ProjectRoomSummary,
} from "@t3tools/contracts/room";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { presentThreadShell, type EnvironmentThreadShell } from "./state/models.ts";
import { v2ThreadShell } from "./state/orchestrationV2TestFixtures.ts";
import {
  dedupeRoomEntriesById,
  selectActiveSeats,
  selectRoomLiveActivity,
  selectRoomStreamingReply,
  isRoomMilestone,
  filterNewRoomEntriesAfter,
  roomEntryCompositeKey,
  roomLinkCards,
  roomChatKey,
  roomAttachmentLimitExceeded,
  roomSeatMode,
  activeRoomMembers,
  archivedRoomThreadKeys,
  roomChatPresentation,
  roomProcessHistoryStep,
  roomCandidates,
  roomDestination,
  roomEchoed,
  roomStopFailures,
  roomSendAttempt,
  canMarkRoomRead,
  createRoomApprovalGate,
  roomApprovalHint,
  roomWaitingHint,
  roomApprovalStatus,
  roomApprovalOptions,
  roomMentionChoices,
  roomRequestKey,
  roomRequestsInOrder,
  initialRoomHistory,
  prependRoomPage,
  roomHistoryView,
  syncRoomHistory,
  validRoomPage,
  beginRoomSend,
  retryAfterRoomMismatch,
  ownsRoomSend,
  firstRoomUnread,
  roomDayBreaks,
  filterRoomCards,
  formatWatermarkBadge,
  isImageArtifactRef,
  projectRoomCards,
  projectRoomTimeline,
  selectTurnSummaryCards,
  projectSidebarRoomGrouping,
  promptContainsRoomMention,
  roomDraftNeedsRecipient,
  roomReplyFor,
} from "./room-inbox.ts";

const NOW = IsoDateTime.make("2026-12-22T06:00:00.000Z");
const ENV_ID = EnvironmentId.make("env:local");
const ROOM_ID = RoomId.make("room:1");
const ARCHIVED_ROOM_ID = RoomId.make("room:archived");

function makeEntry(
  overrides: Partial<ProjectRoomEntry> & Pick<ProjectRoomEntry, "seq">,
): ProjectRoomEntry {
  return {
    id: RoomEntryId.make(`rent:${overrides.seq}`),
    roomId: ROOM_ID,
    kind: "agent_post",
    fromSeatId: RoomSeatId.make("seat:writer"),
    fromHandle: "writer",
    toHandles: [],
    wokenHandles: [],
    proposedWakeHandles: [],
    proposalApprovedAt: null,
    visibility: "room",
    sourceThreadId: ThreadId.make("thread:writer"),
    sourceRunId: null,
    runStatus: null,
    text: `entry-${overrides.seq}`,
    createdAt: NOW,
    ...overrides,
  };
}

it("keeps live child work on the lead while approvals remain visible", () => {
  const lead = {
    role: "lead",
    state: "waiting_owner",
    activeSubagentCount: 2,
    waitingOnChildren: true,
  } as const;
  const worker = { role: "seat", state: "working" } as const;
  const seats = [worker, lead, { ...worker, environmentStatus: "offline" as const }];
  expect(selectActiveSeats(seats)).toEqual([lead, worker]);
  expect(selectRoomLiveActivity(seats)).toEqual({
    active: [lead, worker],
    waitingForOwner: [lead],
    waitingOnChildren: [lead],
    activeSubagentCount: 2,
  });
});

it("replaces the lead stream only with its own formal reply, never a milestone or an owner message", () => {
  const threadId = ThreadId.make("lead");
  const runId = RunId.make("run:lead");
  const lead = {
    role: "lead" as const,
    threadId,
    environmentId: ENV_ID,
    seatId: RoomSeatId.make("lead"),
    handle: RoomHandle.make("lead"),
    activeRunId: runId,
    activeMessageId: MessageId.make("message"),
  };
  const message = {
    id: lead.activeMessageId,
    threadId,
    runId,
    streaming: true,
    role: "assistant" as const,
    text: "reply",
  };
  const post = makeEntry({
    seq: 1,
    sourceEnvironmentId: ENV_ID,
    sourceThreadId: threadId,
    sourceRunId: runId,
    fromSeatId: lead.seatId,
    fromHandle: lead.handle,
  });
  const milestone = {
    ...post,
    id: RoomEntryId.make("room-milestone:started:1"),
    kind: "system" as const,
  };
  expect(isRoomMilestone(milestone)).toBe(true);
  expect(isRoomMilestone({ ...milestone, id: RoomEntryId.make("director-result:1") })).toBe(false);
  const stream = (entries: ProjectRoomEntry[]) =>
    selectRoomStreamingReply(lead, ENV_ID, [message], entries);
  expect(
    stream([
      milestone,
      { ...post, fromHandle: "owner" },
      { ...post, sourceEnvironmentId: EnvironmentId.make("other") },
      { ...post, sourceRunId: RunId.make("other") },
    ]),
  ).toBe(message);
  for (const kind of ["turn_summary", "agent_post", "lead_feed"] as const)
    expect(stream([{ ...post, kind }])).toBeUndefined();
  expect(
    selectRoomStreamingReply(lead, ENV_ID, [{ ...message, id: MessageId.make("other") }], []),
  ).toBeUndefined();
  expect(
    selectRoomStreamingReply(lead, ENV_ID, [{ ...message, streaming: false }], []),
  ).toBeUndefined();
  expect(
    selectRoomStreamingReply(lead, EnvironmentId.make("other"), [message], []),
  ).toBeUndefined();
});

it("groups local days across midnight and the spring DST transition", () => {
  const items = projectRoomTimeline(
    [
      "2026-03-08T07:59:00Z",
      "2026-03-08T08:00:00Z",
      "2026-03-09T06:59:00Z",
      "2026-03-09T07:00:00Z",
    ].map((iso, i) => makeEntry({ seq: i + 1, createdAt: IsoDateTime.make(iso) })),
  );
  const now = DateTime.toDateUtc(DateTime.makeUnsafe("2026-03-09T08:00:00Z"));
  expect([...roomDayBreaks(items, now, "America/Los_Angeles")]).toEqual([
    [1, expect.any(Date)],
    [2, "yesterday"],
    [4, "today"],
  ]);
  expect([...roomDayBreaks(items, now, "Asia/Shanghai").keys()]).toEqual([1, 3]);
  expect(
    firstRoomUnread(
      projectRoomTimeline([makeEntry({ seq: 1, kind: "owner_message" }), makeEntry({ seq: 2 })]),
      0,
      1,
    ),
  ).toBeUndefined();
  expect(firstRoomUnread(items, 2, 4)).toBe(3);
});

function makeRoomSummary(overrides: {
  readonly roomId?: RoomId;
  readonly leadThreadId: ThreadId;
  readonly seatThreadIds: ReadonlyArray<ThreadId>;
  readonly archivedAt?: IsoDateTime | null;
  readonly pausedAt?: IsoDateTime | null;
  readonly workingCount?: number;
  readonly attentionCount?: number;
  readonly ownerUnreadCount?: number;
}): ProjectRoomSummary {
  const roomId = overrides.roomId ?? ROOM_ID;
  return {
    room: {
      id: roomId,
      projectId: ProjectId.make("proj:1"),
      title: "Demo Room",
      leadSeatId: RoomSeatId.make("seat:lead"),
      leadThreadId: overrides.leadThreadId,
      directoryVersion: 1,
      ownerLastReadSeq: 0,
      whiteboard: "",
      rules: "",
      wakePolicy: "bench_only",
      hopBudgetPerHumanTurn: 2,
      hopsUsedSinceHuman: 0,
      createdAt: NOW,
      updatedAt: NOW,
      archivedAt: overrides.archivedAt ?? null,
      pausedAt: overrides.pausedAt ?? null,
    },
    seatCount: overrides.seatThreadIds.length,
    workingCount: overrides.workingCount ?? 0,
    attentionCount: overrides.attentionCount ?? 0,
    ownerUnreadCount: overrides.ownerUnreadCount ?? 0,
    latestSeq: 5,
    leadThreadId: overrides.leadThreadId,
    seatThreadIds: [...overrides.seatThreadIds],
  };
}

describe("projectRoomTimeline", () => {
  it("deduplicates by sourceRunId and separates owner bubbles, member bubbles, and system lines", () => {
    const longText = "这是一段非常长的总结正文。".repeat(30);
    const items = projectRoomTimeline([
      makeEntry({
        seq: 1,
        kind: "system",
        fromSeatId: null,
        fromHandle: "system",
        sourceThreadId: null,
        text: "项目群已建立，群主 @lead。",
      }),
      makeEntry({
        seq: 2,
        kind: "agent_post",
        fromSeatId: null,
        fromHandle: "owner",
        toHandles: ["writer"],
        text: "请先完成初稿",
      }),
      makeEntry({
        seq: 3,
        kind: "agent_post",
        fromHandle: "writer",
        toHandles: ["lead"],
        sourceRunId: RunId.make("run:w1"),
        artifactRefs: [{ path: "out/draft.md", label: "初稿" }],
        text: longText,
      }),
      makeEntry({
        seq: 4,
        kind: "turn_summary",
        fromHandle: "writer",
        sourceRunId: RunId.make("run:w1"),
        runStatus: "completed",
        text: "重复的自动摘要应被去重",
      }),
      makeEntry({
        seq: 5,
        kind: "system",
        fromSeatId: null,
        fromHandle: "workflow",
        sourceThreadId: null,
        sourceRunId: RunId.make("wf:1"),
        artifactRefs: [{ path: "out/video.mp4" }],
        text: "Workflow「daily」步骤完成（render）",
      }),
      makeEntry({
        seq: 6,
        kind: "system",
        fromSeatId: null,
        fromHandle: "workflow",
        sourceThreadId: null,
        text: "Workflow「daily」已暂停",
      }),
      makeEntry({
        seq: 7,
        kind: "watermark",
        fromHandle: "writer",
        text: "@writer 上下文水位偏高（85%，G1）",
      }),
    ]);

    expect(items.map((item) => item.type)).toEqual([
      "system_line",
      "owner_bubble",
      "member_bubble",
      "member_bubble",
      "system_line",
      "system_line",
    ]);

    const ownerBubble = items[1]!;
    expect(ownerBubble.type).toBe("owner_bubble");
    if (ownerBubble.type === "owner_bubble") {
      expect(ownerBubble.toHandles).toEqual(["writer"]);
    }

    const writerBubble = items[2]!;
    expect(writerBubble.type).toBe("member_bubble");
    if (writerBubble.type === "member_bubble") {
      expect(writerBubble.isLong).toBe(true);
      expect(writerBubble.artifactRefs).toEqual([{ path: "out/draft.md", label: "初稿" }]);
      expect(writerBubble.text).toBe(longText);
    }

    const wfBubble = items[3]!;
    expect(wfBubble.type).toBe("member_bubble");
    if (wfBubble.type === "member_bubble") {
      expect(wfBubble.isWorkflow).toBe(true);
    }
  });
  it("preserves both Owner question and seat reply when they share the same sourceRunId", () => {
    const sharedRunId = RunId.make("run:qa-1");
    const items = projectRoomTimeline([
      makeEntry({
        seq: 10,
        kind: "owner_message",
        fromSeatId: null,
        fromHandle: "owner",
        toHandles: ["writer"],
        sourceRunId: sharedRunId,
        text: "帮我检查第一段措辞",
      }),
      makeEntry({
        seq: 11,
        kind: "turn_summary",
        fromHandle: "writer",
        sourceRunId: sharedRunId,
        runStatus: "completed",
        text: "本轮完成：已精简第一段措辞。",
      }),
    ]);

    expect(items.map((i) => i.type)).toEqual(["owner_bubble", "member_bubble"]);
    expect(items[0]?.text).toBe("帮我检查第一段措辞");
    expect(items[1]?.text).toBe("本轮完成：已精简第一段措辞。");
  });

  it.each([
    [
      "本轮完成：## Part 1 the runs a why it **broke** …",
      "本轮完成：Part 1 the runs a why it **broke** …",
    ],
    [
      "本轮失败：# 结果 没跑通。 ## 原因 少了 C# 的包，见 #12 ### 下一步 - 重试\n改动：a.ts, b.ts",
      "本轮失败：结果 没跑通。 原因 少了 C# 的包，见 #12 下一步 - 重试\n改动：a.ts, b.ts",
    ],
    [
      "[自动兜底回报 · @writer · completed]\n本轮完成：- 加了 `grep ' ## ' a.md` 这一步",
      "[自动兜底回报 · @writer · completed]\n本轮完成：加了 `grep ' ## ' a.md` 这一步",
    ],
  ])("shows no heading marks in a turn told on one line: %j", (text, shown) => {
    const entry = makeEntry({ seq: 1, kind: "turn_summary", fromHandle: "writer", text });
    expect(projectRoomTimeline([entry])[0]?.text).toBe(shown);
    expect(selectTurnSummaryCards([entry])[0]?.text).toBe(shown);
  });

  it("leaves what was written with its own lines alone", () => {
    const text = "## 结果\n本轮完成得很顺\n\n## 下一步";
    const post = makeEntry({ seq: 1, kind: "agent_post", fromHandle: "writer", text });
    const asked = "本轮完成：## 是什么意思";
    const owner = makeEntry({ seq: 2, kind: "owner_message", fromHandle: "owner", text: asked });
    expect(projectRoomTimeline([post, owner]).map((item) => item.text)).toEqual([text, asked]);
  });

  it("keeps legacy owner agent_post with same sourceRunId from suppressing seat turn_summary", () => {
    const sharedRunId = RunId.make("run:qa-legacy");
    const items = projectRoomTimeline([
      makeEntry({
        seq: 1,
        kind: "agent_post",
        fromSeatId: null,
        fromHandle: "owner",
        sourceRunId: sharedRunId,
        text: "旧记录里的 Owner 提问",
      }),
      makeEntry({
        seq: 2,
        kind: "turn_summary",
        fromHandle: "writer",
        sourceRunId: sharedRunId,
        runStatus: "completed",
        text: "席位回复不应被隐藏",
      }),
    ]);
    expect(items).toHaveLength(2);
    expect(items.map((i) => i.type)).toEqual(["owner_bubble", "member_bubble"]);
  });
});

describe("projectSidebarRoomGrouping", () => {
  const lead = ThreadId.make("thread:lead");
  const seatA = ThreadId.make("thread:seat-a");
  const seatB = ThreadId.make("thread:seat-b");
  const archivedLead = ThreadId.make("thread:arch-lead");
  const archivedSeat = ThreadId.make("thread:arch-seat");

  const leadKey = `${ENV_ID}:${lead}`;
  const seatAKey = `${ENV_ID}:${seatA}`;
  const seatBKey = `${ENV_ID}:${seatB}`;
  const archivedSeatKey = `${ENV_ID}:${archivedSeat}`;

  it("folds members under lead, surfaces aggregated badges, keeps search/active hits visible, and restores archived rooms", () => {
    const roomsByEnv = new Map([
      [
        ENV_ID,
        [
          makeRoomSummary({
            leadThreadId: lead,
            seatThreadIds: [lead, seatA, seatB],
            workingCount: 1,
            attentionCount: 2,
            ownerUnreadCount: 3,
            pausedAt: NOW,
          }),
          makeRoomSummary({
            roomId: ARCHIVED_ROOM_ID,
            leadThreadId: archivedLead,
            seatThreadIds: [archivedLead, archivedSeat],
            archivedAt: NOW,
          }),
        ],
      ],
    ]);

    const visibleKeys = new Set([
      leadKey,
      seatAKey,
      seatBKey,
      `${ENV_ID}:${archivedLead}`,
      archivedSeatKey,
    ]);

    const collapsed = projectSidebarRoomGrouping({
      roomsByEnvironment: roomsByEnv,
      visibleThreadKeys: visibleKeys,
      expandedRoomIds: new Set(),
    });
    expect(collapsed.hiddenMemberKeys.has(seatAKey)).toBe(true);
    expect(collapsed.hiddenMemberKeys.has(seatBKey)).toBe(true);
    expect(collapsed.hiddenMemberKeys.has(archivedSeatKey)).toBe(false);
    expect(collapsed.leadBadgeByKey.get(leadKey)).toMatchObject({
      roomId: ROOM_ID,
      seatCount: 3,
      workingCount: 1,
      attentionCount: 2,
      ownerUnreadCount: 3,
      paused: true,
      expanded: false,
    });

    const expanded = projectSidebarRoomGrouping({
      roomsByEnvironment: roomsByEnv,
      visibleThreadKeys: visibleKeys,
      expandedRoomIds: new Set([ROOM_ID]),
    });
    // Expanded members stay hidden from top-level lists so they never duplicate under the lead row.
    expect(expanded.hiddenMemberKeys.has(seatAKey)).toBe(true);
    expect(expanded.hiddenMemberKeys.has(seatBKey)).toBe(true);
    expect(expanded.hiddenMemberKeys.has(archivedSeatKey)).toBe(false);

    const searchVisible = projectSidebarRoomGrouping({
      roomsByEnvironment: roomsByEnv,
      visibleThreadKeys: visibleKeys,
      expandedRoomIds: new Set(),
      searchMatchedThreadKeys: new Set([seatAKey]),
      activeThreadKey: seatBKey,
    });
    expect(searchVisible.hiddenMemberKeys.has(seatAKey)).toBe(false);
    expect(searchVisible.hiddenMemberKeys.has(seatBKey)).toBe(false);
  });

  it("groups cross-environment members using seatThreadRefs without mutating lead environment", () => {
    const remoteEnv = EnvironmentId.make("env:remote-mac");
    const lead = ThreadId.make("thread:lead-cross");
    const remoteSeat = ThreadId.make("thread:remote-seat");
    const summary: ProjectRoomSummary = {
      ...makeRoomSummary({
        leadThreadId: lead,
        seatThreadIds: [lead, remoteSeat],
      }),
      seatThreadRefs: [
        { environmentId: ENV_ID, threadId: lead },
        { environmentId: remoteEnv, threadId: remoteSeat },
      ],
      seatSummaries: [
        {
          seatId: RoomSeatId.make("seat:lead"),
          handle: RoomHandle.make("lead"),
          name: "Lead",
          role: "lead",
          workspaceMode: "local",
          state: "cooking",
          contextGeneration: 2,
          contextRatio: 0.42,
          contextLevel: "ok",
        },
        {
          seatId: RoomSeatId.make("seat:remote"),
          handle: RoomHandle.make("worker"),
          name: "Worker",
          role: "seat",
          workspaceMode: "worktree",
          state: "working",
          contextGeneration: 3,
          contextRatio: null,
          contextLevel: "ok",
          contextUsageUnknown: true,
        },
      ],
    };
    const grouped = projectSidebarRoomGrouping({
      roomsByEnvironment: new Map([[ENV_ID, [summary]]]),
      visibleThreadKeys: new Set([`${ENV_ID}:${lead}`, `${remoteEnv}:${remoteSeat}`]),
      expandedRoomIds: new Set(),
    });
    expect(grouped.hiddenMemberKeys.has(`${remoteEnv}:${remoteSeat}`)).toBe(true);
    expect(grouped.hiddenMemberKeys.has(`${ENV_ID}:${remoteSeat}`)).toBe(false);
    expect(grouped.seatSummaryByThreadKey.get(`${remoteEnv}:${remoteSeat}`)).toMatchObject({
      handle: "worker",
      workspaceMode: "worktree",
      contextGeneration: 3,
      contextUsageUnknown: true,
    });
  });
});

describe("room watermark and attachment helpers", () => {
  it("reports unknown context usage explicitly instead of fake 0%", () => {
    expect(
      formatWatermarkBadge({
        usedTokens: null,
        maxTokens: 400_000,
        ratio: null,
        level: "ok",
        contextGeneration: 2,
        usageUnknown: true,
      }),
    ).toBe("? · G2");
    expect(
      formatWatermarkBadge({
        usedTokens: 248_000,
        maxTokens: 400_000,
        ratio: 0.62,
        level: "warn",
        contextGeneration: 2,
      }),
    ).toBe("62% · G2");
  });

  it("classifies image vs non-image artifactRefs accurately", () => {
    expect(isImageArtifactRef({ path: "out/render.png", type: "image" })).toBe(true);
    expect(isImageArtifactRef({ path: "att:1", mimeType: "image/webp" })).toBe(true);
    expect(isImageArtifactRef({ path: "assets/cover.JPG" })).toBe(true);
    expect(isImageArtifactRef({ path: "att:2", label: "shot.heic" })).toBe(true);
    expect(isImageArtifactRef({ path: "out/report.md", type: "file" })).toBe(false);
    expect(isImageArtifactRef({ path: "out/data.pdf", mimeType: "application/pdf" })).toBe(false);
  });

  it("preserves image-only owner entries with empty text", () => {
    const items = projectRoomTimeline([
      makeEntry({
        seq: 1,
        kind: "owner_message",
        fromSeatId: null,
        fromHandle: "owner",
        text: "",
        artifactRefs: [
          {
            path: "att:img-1",
            label: "mock.png",
            type: "image",
            attachmentId: "att-1",
            mimeType: "image/png",
          },
        ],
      }),
    ]);
    expect(items).toHaveLength(1);
    expect(items[0]?.type).toBe("owner_bubble");
    if (items[0]?.type === "owner_bubble") {
      expect(items[0].text).toBe("");
      expect(items[0].artifactRefs).toHaveLength(1);
    }
  });

  it("requires a recipient for restored, explicitly addressed drafts but not email or code", () => {
    const lead = { seatId: RoomSeatId.make("lead"), handle: RoomHandle.make("lead") };
    const writer = { seatId: RoomSeatId.make("writer"), handle: RoomHandle.make("writer") };
    const seats = [lead, writer];
    for (const text of ["@writer please review", " @writer/改稿", "@writer👍", "@writer请改稿"]) {
      expect(roomDraftNeedsRecipient(text, seats, lead.seatId)).toBe(true);
    }
    for (const text of [
      "@lead 正常",
      "name@writer.com",
      "`@writer`",
      "@writer.dev",
      "@writer-old",
      "const s = '@writer';",
    ]) {
      expect(roomDraftNeedsRecipient(text, seats, lead.seatId)).toBe(false);
    }
  });

  it("matches temporary @handle mentions accurately without partial prefix collisions", () => {
    expect(promptContainsRoomMention("@writer please check", "writer")).toBe(true);
    expect(promptContainsRoomMention("请看，@导演 帮忙审稿", "导演")).toBe(true);
    for (const prompt of [
      "@writer👍",
      "@writer/改稿",
      "@writer！",
      "请@writer改稿",
      "@writer？",
      "（@writer）",
      "“@writer”",
    ]) {
      expect(promptContainsRoomMention(prompt, "writer")).toBe(true);
    }
    expect(promptContainsRoomMention("请@导演改稿", "导演")).toBe(true);
    for (const prompt of [
      "@writer-2",
      "@writer_2",
      "@writers",
      "name@writer.com",
      "`@writer`",
      "@writer.dev",
    ]) {
      expect(promptContainsRoomMention(prompt, "writer")).toBe(false);
    }
    expect(promptContainsRoomMention("removed mention text", "writer")).toBe(false);
  });
});

describe("projectRoomCards", () => {
  const seat = (
    id: string,
    overrides: Partial<EnvironmentThreadShell> = {},
    raw: Partial<typeof v2ThreadShell> = {},
  ): EnvironmentThreadShell => ({
    ...presentThreadShell(ENV_ID, {
      ...v2ThreadShell,
      id: ThreadId.make(id),
      projectId: ProjectId.make("proj:1"),
      status: "idle",
      activeRunId: null,
      latestRunId: null,
      ...raw,
    }),
    ...overrides,
  });
  const cardsFor = (
    summaries: ReadonlyArray<ProjectRoomSummary>,
    threads: ReadonlyArray<EnvironmentThreadShell>,
  ) =>
    projectRoomCards({
      roomsByEnvironment: new Map([[ENV_ID, summaries]]),
      threads,
      projectTitleByKey: new Map([[`${ENV_ID}:proj:1`, "Site"]]),
    });
  const room = (id: string) =>
    makeRoomSummary({
      roomId: RoomId.make(id),
      leadThreadId: ThreadId.make(`${id}-lead`),
      seatThreadIds: [ThreadId.make(`${id}-lead`), ThreadId.make(`${id}-member`)],
    });

  it("orders attention, then working, then the rest by latest activity", () => {
    const cards = cardsFor(["quiet-old", "busy", "quiet-new", "blocked"].map(room), [
      seat("quiet-new-lead", { updatedAt: "2026-12-22T09:00:00.000Z" }),
      seat(
        "busy-member",
        {},
        { status: "running", activeRunId: RunId.make("run:1"), latestRunId: RunId.make("run:1") },
      ),
      seat("blocked-member", { hasPendingApprovals: true }),
    ]);
    expect(cards.map((card) => [card.key, card.status])).toEqual([
      [`${ENV_ID}:blocked`, "attention"],
      [`${ENV_ID}:busy`, "working"],
      [`${ENV_ID}:quiet-new`, "idle"],
      [`${ENV_ID}:quiet-old`, "idle"],
    ]);
  });

  it("counts every seat once and skips archived rooms", () => {
    const [card, ...rest] = cardsFor(
      [
        room("one"),
        makeRoomSummary({
          roomId: ARCHIVED_ROOM_ID,
          leadThreadId: ThreadId.make("gone"),
          seatThreadIds: [ThreadId.make("gone")],
          archivedAt: NOW,
        }),
      ],
      [seat("one-member", { hasPendingUserInput: true })],
    );
    expect(rest).toEqual([]);
    expect(card?.toneCounts).toEqual({ attention: 1, failed: 0, working: 0, done: 0, idle: 1 });
    expect(card?.lead.threadId).toBe("one-lead");
    expect(card?.members.map((member) => member.threadId)).toEqual(["one-member"]);
    expect(card?.projectTitles).toEqual(["Site"]);
  });

  it("trusts a live thread over the seat state the server cached", () => {
    const base = room("one");
    const seatSummary = (id: string) => ({
      seatId: RoomSeatId.make(id),
      handle: RoomHandle.make(id),
      name: id,
      role: "seat" as const,
      workspaceMode: "local" as const,
      state: "waiting_owner" as const,
      contextGeneration: 1,
      contextRatio: null,
      contextLevel: "ok" as const,
    });
    const summary = { ...base, seatSummaries: [seatSummary("lead"), seatSummary("member")] };
    expect(cardsFor([summary], [])[0]?.status).toBe("attention");
    expect(cardsFor([summary], [seat("one-lead"), seat("one-member")])[0]?.status).toBe("idle");
    const child = { ...seatSummary("member"), activeSubagentCount: 1, waitingOnChildren: true };
    const status = (state: "working" | "waiting_owner") =>
      cardsFor(
        [{ ...summary, seatSummaries: [seatSummary("lead"), { ...child, state }] }],
        [seat("one-lead"), seat("one-member")],
      )[0]?.status;
    expect(status("working")).toBe("working");
    expect(status("waiting_owner")).toBe("attention");
  });

  it("filters by machine, project and search", () => {
    const cards = cardsFor([room("one")], [seat("one-member")]);
    const all = {
      environmentId: null,
      projectKeys: null,
      searchQuery: "",
      searchHitKeys: new Set<string>(),
    };
    const count = (scope: Partial<typeof all> | Parameters<typeof filterRoomCards>[1]) =>
      filterRoomCards(cards, { ...all, ...scope }).length;
    expect(count({})).toBe(1);
    expect(count({ ...all, environmentId: EnvironmentId.make("env:other") })).toBe(0);
    expect(count({ ...all, projectKeys: new Set([`${ENV_ID}:proj:1`]) })).toBe(1);
    expect(count({ ...all, projectKeys: new Set([`${ENV_ID}:proj:2`]) })).toBe(0);
    expect(count({ searchQuery: "demo" })).toBe(1);
    expect(count({ searchQuery: "missing" })).toBe(0);
    expect(
      count({ searchQuery: "missing", searchHitKeys: new Set([`${ENV_ID}:one-member`]) }),
    ).toBe(1);
  });
});

// Keep RoomHandle import referenced for strict contract sanity check.
void RoomHandle.make("lead");

it("reuses a persisted room request only for the same unsent draft", () => {
  const input = { roomId: "r", seatId: "s", text: "hello", version: "first" };
  const first = roomSendAttempt(undefined, input, () => "one");
  const saved = JSON.parse(JSON.stringify(first));
  expect(roomSendAttempt(saved, input, () => "two")).toEqual(first);
  for (const change of [
    { text: "edit", version: "edited" },
    { seatId: "other" },
    { version: "new-attachment" },
    { roomId: "other" },
  ]) {
    expect(roomSendAttempt(saved, { ...input, ...change }, () => "two").id).not.toBe(first.id);
  }
  expect(roomSendAttempt(undefined, input, () => "two").id).not.toBe(first.id);
});

it("allows only one in-flight room send and replaces the id after a definitive rejection", () => {
  const finish = beginRoomSend("draft");
  expect(beginRoomSend("draft")).toBeNull();
  finish?.();
  const second = beginRoomSend("draft");
  expect(second).not.toBeNull();
  second?.();
  const attempt = roomSendAttempt(
    undefined,
    { roomId: "r", seatId: "s", text: "same", version: "one" },
    () => "first",
  );
  expect(
    ownsRoomSend({ roomSend: attempt, roomVersion: "other" }, attempt.id, attempt.version),
  ).toBe(false);
  expect(retryAfterRoomMismatch(attempt, { code: "conflict" }, () => "next")).toBe(attempt);
  expect(retryAfterRoomMismatch(attempt, { deliveryFailed: true }, () => "next").id).toBe(
    "room_send:next",
  );
  expect(retryAfterRoomMismatch(attempt, { requestMismatch: true }, () => "next")).toEqual({
    ...attempt,
    id: "room_send:next",
  });
});

it("replays the original uploaded image after a refresh", () => {
  const image = {
    id: "original",
    type: "image" as const,
    name: "a.png",
    mimeType: "image/png",
    sizeBytes: 1,
  };
  const input = {
    roomId: "r",
    seatId: "s",
    version: "v1",
    text: "hello",
    attachments: ["local"],
    payload: [image],
  };
  const first = roomSendAttempt(undefined, input, () => "one");
  const retry = roomSendAttempt(
    JSON.parse(JSON.stringify(first)),
    { ...input, payload: [{ ...image, id: "reuploaded" }] },
    () => "two",
  );
  expect(retry).toEqual(first);
});

it("preserves the unread anchor through paging and live rollover and rejects stale reconnect pages", () => {
  const { room } = makeRoomSummary({ leadThreadId: ThreadId.make("lead"), seatThreadIds: [] });
  const snapshot = (first: number) => ({
    room,
    seats: [],
    pendingRequests: [],
    leadUnreadCount: 0,
    ownerUnreadCount: 1,
    ownerFirstUnreadSeq: 42,
    latestSeq: first + 99,
    entries: Array.from({ length: 100 }, (_, i) => makeEntry({ seq: first + i })),
  });
  const live = snapshot(101);
  const initial = initialRoomHistory(live);
  expect(roomHistoryView(initial)).toMatchObject({
    ready: false,
    missingHistory: true,
    first: 101,
  });
  const growing = syncRoomHistory(initial, snapshot(102), true);
  expect(growing.entries[0]?.id).toBe(initial.entries[0]?.id);
  const page = snapshot(1);
  expect(validRoomPage(page, ARCHIVED_ROOM_ID, 101)).toBe(false);
  expect(validRoomPage(page, ROOM_ID, 101)).toBe(true);
  const older = prependRoomPage(growing, page, 101, 0);
  expect(roomHistoryView(older)).toMatchObject({ ready: true, unread: 42, first: 1 });
  const updated = syncRoomHistory(older, { ...snapshot(103), ownerUnreadCount: 0 }, false);
  expect(roomHistoryView(updated).unread).toBe(42);
  expect(updated.entries.at(-1)?.seq).toBe(202);
  const reconnect = syncRoomHistory(updated, { ...snapshot(401), ownerFirstUnreadSeq: 410 }, false);
  expect(roomHistoryView(reconnect)).toMatchObject({ generation: 1, unread: 410 });
  expect(prependRoomPage(reconnect, page, 101, 0)).toBe(reconnect);
  const switched = syncRoomHistory(
    older,
    {
      ...live,
      room: { ...room, id: ARCHIVED_ROOM_ID },
      entries: live.entries.map((item) => ({ ...item, roomId: ARCHIVED_ROOM_ID })),
      ownerUnreadCount: 0,
    },
    false,
  );
  expect(roomHistoryView(switched)).toMatchObject({ first: 101, generation: 1, unread: undefined });
  expect(prependRoomPage(switched, page, 101, 1)).toBe(switched);
  expect(canMarkRoomRead(live, false, true)).toBe(false);
  expect(canMarkRoomRead(live, true, false)).toBe(false);
  expect(canMarkRoomRead(live, true, true)).toBe(true);
  expect(
    canMarkRoomRead({ ...live, room: { ...room, ownerLastReadSeq: live.latestSeq } }, true, true),
  ).toBe(false);
});

it("routes decisions to the exact environment and rejects repeated, offline and settled approvals", async () => {
  const { submit, retain } = createRoomApprovalGate();
  const request = {
    environmentId: ENV_ID,
    threadId: ThreadId.make("same"),
    seatId: RoomSeatId.make("s"),
    requestId: "req",
    kind: "approval" as const,
    name: "Editor",
    handle: RoomHandle.make("editor"),
    title: "Run?",
  };
  const remote = { ...request, environmentId: EnvironmentId.make("remote") };
  const id = RuntimeRequestId.make("req");
  const calls: string[] = [];
  const run = (
    target: typeof request,
    decision: "accept" | "decline",
    state: "live" | "resolved" | "offline" = "live",
  ) =>
    submit(
      target,
      id,
      decision,
      () => state,
      async (command) => {
        calls.push(
          [
            command.environmentId,
            command.input.threadId,
            command.input.requestId,
            command.input.decision,
          ].join("/"),
        );
        return { _tag: "Success" as const };
      },
    );
  const first = run(request, "accept");
  const duplicate = run(request, "decline");
  const other = run(remote, "decline");
  expect(await Promise.all([first, duplicate, other])).toEqual(["sent", "busy", "sent"]);
  retain([]);
  expect(await run(remote, "decline", "resolved")).toBe("resolved");
  expect(await run(request, "accept", "offline")).toBe("offline");
  expect(calls).toEqual(["env:local/same/req/accept", "remote/same/req/decline"]);
  expect(
    await submit(
      request,
      id,
      "decline",
      () => "live",
      async () => ({ _tag: "Failure" as const }),
    ),
  ).toBe("failed");
  let live = true;
  expect(
    await submit(
      remote,
      id,
      "accept",
      () => (live ? "live" : "resolved"),
      async () => {
        live = false;
        return { _tag: "Failure" as const };
      },
    ),
  ).toBe("resolved");
});

const approvalRef = {
  environmentId: ENV_ID,
  threadId: ThreadId.make("t"),
  seatId: RoomSeatId.make("s"),
  requestId: "req",
  kind: "approval" as const,
  name: "Editor",
  handle: RoomHandle.make("editor"),
  title: "Run?",
};
it("keeps the outcome while an approval row unmounts and ignores late replies after removal", async () => {
  const gate = createRoomApprovalGate();
  const key = roomRequestKey(approvalRef);
  const submit = () =>
    gate.submit(
      approvalRef,
      RuntimeRequestId.make("req"),
      "accept",
      () => "live",
      async () => ({ _tag: "Failure" as const }),
    );
  const pending = submit();
  expect(gate.snapshot().get(key)).toBe("sending");
  expect(await submit()).toBe("busy");
  await pending;
  expect(gate.snapshot().get(key)).toBe("failed");
  const retry = submit();
  gate.retain([]);
  await retry;
  expect(gate.snapshot().size).toBe(0);
});
it("keeps session and provider choices alongside primary room decisions", () => {
  const session = { decision: "acceptForSession" as const, label: "Session" };
  expect(roomApprovalOptions(undefined, "Deny", "Allow", "Session").map((o) => o.decision)).toEqual(
    ["decline", "accept", "acceptForSession"],
  );
  expect(roomApprovalOptions([session], "Deny", "Allow", "Session")).toEqual([session]);
});
it("points to hidden approvals and signals failed decisions without counting questions", () => {
  const other = { ...approvalRef, environmentId: EnvironmentId.make("remote") };
  const statuses = new Map([[roomRequestKey(other), "failed" as const]]);
  const requests = [{ ...approvalRef, kind: "user_input" as const }, approvalRef, other];
  expect(roomApprovalHint(requests, new Set(), statuses)).toMatchObject({
    count: 2,
    key: roomRequestKey(approvalRef),
    failed: true,
  });
  expect(
    roomApprovalHint(requests, new Set([roomRequestKey(approvalRef)]), statuses),
  ).toMatchObject({ count: 1, key: roomRequestKey(other), failed: true });
  expect(roomApprovalHint([other], new Set([roomRequestKey(other)]), statuses)).toBeNull();
});
it("leads to the request that came while the room was open before those it was opened with", () => {
  const came = {
    ...approvalRef,
    kind: "user_input" as const,
    environmentId: EnvironmentId.make("remote"),
  };
  const known = new Set([roomRequestKey(approvalRef)]);
  const hint = (visible: ReadonlySet<string>, states = new Map()) =>
    roomWaitingHint({ requests: [approvalRef, came], visible, known, states });
  expect(hint(new Set())).toMatchObject({
    key: roomRequestKey(came),
    kind: "user_input",
    isNew: true,
  });
  expect(hint(new Set([roomRequestKey(came)]))).toMatchObject({
    key: roomRequestKey(approvalRef),
    isNew: false,
  });
  expect(hint(known, new Map([[roomRequestKey(came), "sent"]]))).toBeNull();
});

const approvalId = RuntimeRequestId.make("req");
const waiting = { live: true, requests: [{ id: approvalId, status: "pending" as const }] };
const finished = { live: true, requests: [{ id: approvalId, status: "resolved" as const }] };
const behind = { live: true, requests: [] };
it("does not latch a missing approval when the room arrives before its thread", async () => {
  const gate = createRoomApprovalGate();
  await gate.submit(
    approvalRef,
    approvalId,
    "accept",
    () => "resolved",
    async () => ({ _tag: "Success" as const }),
  );
  expect(gate.snapshot().size).toBe(0);
  expect(roomApprovalHint([approvalRef], new Set(), gate.snapshot(), () => waiting)?.count).toBe(1);
  expect(roomApprovalStatus(approvalRef, gate.snapshot(), behind)).toBe("loading");
  expect(roomApprovalStatus(approvalRef, gate.snapshot(), waiting)).toBe("pending");
});
it("shows a thread-first approval only after its room request arrives", () => {
  const states = new Map();
  expect(roomApprovalHint([], new Set(), states, () => waiting)).toBeNull();
  expect(roomApprovalStatus(approvalRef, states, waiting)).toBe("pending");
  expect(roomApprovalHint([approvalRef], new Set(), states, () => waiting)?.count).toBe(1);
});
it("ignores stale details across disconnect and rechecks the current projection", () => {
  const states = new Map();
  for (const detail of [undefined, { ...finished, live: false }, behind]) {
    expect(roomApprovalStatus(approvalRef, states, detail)).toBe("loading");
    expect(roomApprovalHint([approvalRef], new Set(), states, () => detail)?.count).toBe(1);
  }
  expect(roomApprovalStatus(approvalRef, states, waiting)).toBe("pending");
});
it("hides a remotely resolved approval only with current evidence", () => {
  const states = new Map();
  expect(roomApprovalHint([approvalRef], new Set(), states, () => finished)).toBeNull();
  expect(roomApprovalStatus(approvalRef, states, finished)).toBe("resolved");
});
it("never reopens a locally accepted approval during snapshot lag", async () => {
  const gate = createRoomApprovalGate();
  await gate.submit(
    approvalRef,
    approvalId,
    "accept",
    () => "live",
    async () => ({ _tag: "Success" as const }),
  );
  expect(roomApprovalStatus(approvalRef, gate.snapshot(), waiting)).toBe("sent");
  expect(
    await gate.submit(
      approvalRef,
      approvalId,
      "accept",
      () => "live",
      async () => ({ _tag: "Failure" as const }),
    ),
  ).toBe("sent");
  expect(roomApprovalHint([approvalRef], new Set(), gate.snapshot(), () => waiting)).toBeNull();
});
it("distinguishes consecutive approvals on the same seat", () => {
  const next = { ...approvalRef, requestId: "next" };
  const detail = {
    live: true,
    requests: [
      ...finished.requests,
      { id: RuntimeRequestId.make("next"), status: "pending" as const },
    ],
  };
  expect(roomApprovalHint([approvalRef, next], new Set(), new Map(), () => detail)).toMatchObject({
    count: 1,
    key: roomRequestKey(next),
  });
  expect(roomApprovalStatus(next, new Map(), detail)).toBe("pending");
});

it("isolates room recipients, restores the previous selection and never redirects a stale reply", () => {
  const lead = { seatId: "lead", environmentId: "a", threadId: "1" };
  const writer = { seatId: "writer", environmentId: "b", threadId: "1" };
  const other = { ...writer, seatId: "other" };
  expect(new Set([roomChatKey("a", "1"), roomChatKey("b", "1"), roomChatKey("a", "2")]).size).toBe(
    3,
  );
  const seats = [lead, writer, other];
  expect(roomDestination(seats, lead, undefined)).toBe(lead);
  const selection = { recipient: other };
  expect(roomDestination(seats, lead, selection)).toBe(other);
  const reply = { ...selection, reply: writer };
  expect(roomDestination(seats, lead, reply)).toBe(writer);
  expect(roomDestination([lead, { ...writer, environmentId: "a" }], lead, reply)).toBeUndefined();
  expect(roomDestination(seats, lead, { ...reply, reply: undefined })).toBe(other);
});
it("excludes members by machine and thread and searches project and machine", () => {
  const row = {
    environmentId: "a",
    threadId: "1",
    title: "Plan",
    project: "Studio",
    machine: "Mac",
  };
  const remote = { ...row, environmentId: "b" };
  for (const q of ["mac", "STUDIO", "plan"])
    expect(
      roomCandidates(
        [
          row,
          remote,
          remote,
          { ...remote, threadId: "2", parentThreadId: "1" },
          { ...remote, threadId: "3", archivedAt: NOW },
        ],
        [row],
        q,
      ),
    ).toEqual([remote]);
});
it("hides an optimistic message only for a new owner echo to the same seat", () => {
  const entry = makeEntry({ seq: 3, kind: "owner_message", toHandles: ["writer"] });
  const sent = { after: 2, handle: "writer", text: entry.text };
  expect(roomEchoed([entry], sent)).toBe(true);
  expect(roomEchoed([entry], { ...sent, after: 3 })).toBe(false);
  expect(roomEchoed([entry], { ...sent, handle: "lead" })).toBe(false);
});
it("names failed and unconfirmed stops", () => {
  expect(
    roomStopFailures([
      { handle: "a", outcome: "idle" },
      { handle: "b", outcome: "failed" },
      { handle: "c", outcome: "unknown" },
    ]),
  ).toEqual(["@b", "@c"]);
});

it("keeps existing local and remote thread modes and excludes other active seats", () => {
  const root = {
    runtimeMode: "approval-required",
    interactionMode: "default",
    worktreePath: null,
  } as const;
  expect(roomSeatMode(root)).toBe("local");
  expect(roomSeatMode({ ...root, interactionMode: "plan" })).toBe("read_only");
  expect(roomSeatMode({ ...root, worktreePath: "/work" })).toBe("worktree");
  const remote = EnvironmentId.make("remote");
  const threadId = ThreadId.make("writer");
  const group = {
    ...makeRoomSummary({ leadThreadId: ThreadId.make("lead"), seatThreadIds: [threadId] }),
    seatThreadRefs: [{ environmentId: remote, threadId }],
  };
  const members = activeRoomMembers(new Map([[ENV_ID, [group]]]));
  expect(members).toContainEqual({ environmentId: remote, threadId });
  expect(members).not.toContainEqual({ environmentId: ENV_ID, threadId });
  expect(members).toContainEqual({ environmentId: ENV_ID, threadId: group.leadThreadId });
});
it("keeps the threads of an archived room with it unless another room has them now", () => {
  const remote = EnvironmentId.make("remote");
  const archived = makeRoomSummary({
    leadThreadId: ThreadId.make("lead"),
    seatThreadIds: [ThreadId.make("lead"), ThreadId.make("moved")],
    archivedAt: NOW,
  });
  const active = makeRoomSummary({
    leadThreadId: ThreadId.make("other-lead"),
    seatThreadIds: [ThreadId.make("other-lead"), ThreadId.make("moved")],
  });
  const away = {
    ...archived,
    seatThreadRefs: [{ environmentId: remote, threadId: ThreadId.make("away") }],
  };
  const keys = (rooms: ReadonlyArray<ProjectRoomSummary>) => [
    ...archivedRoomThreadKeys(new Map([[ENV_ID, rooms]])),
  ];
  expect(keys([active, archived])).toEqual([`${ENV_ID}:lead`]);
  expect(keys([active, away])).toEqual([`${ENV_ID}:lead`, "remote:away"]);
  expect(keys([active])).toEqual([]);
});
it("quotes what a message says, without its markdown", () => {
  const [bubble] = projectRoomTimeline([
    makeEntry({ seq: 1, text: "## Build\n\nThe **tests** pass." }),
  ]);
  const seat = { seatId: RoomSeatId.make("seat:writer"), handle: "writer", state: "idle" };
  expect(roomReplyFor(bubble as never, [seat] as never)?.quote).toBe("Build The tests pass.");
});
it("blocks read receipts while the recipient picker is open", () => {
  const page = (picker: boolean) =>
    roomChatPresentation(createRoomApprovalGate(), true, {
      preview: false,
      info: false,
      message: false,
      picker,
    });
  expect(page(true).feed.foreground).toBe(false);
  expect(page(false).feed.foreground).toBe(true);
});
it.each(["feed", "info"] as const)("shares approval locks from %s", async (first) => {
  const gate = createRoomApprovalGate();
  const page = (info: boolean) =>
    roomChatPresentation(gate, true, { preview: false, info, message: false, picker: false });
  const other = first === "feed" ? "info" : "feed";
  const submit = (surface: "feed" | "info") =>
    page(surface === "info")[surface].approvals.submit(
      approvalRef,
      RuntimeRequestId.make("req"),
      "accept",
      () => "live",
      async () => ({ _tag: "Success" as const }),
    );
  const sent = submit(first);
  expect(await submit(other)).toBe("busy");
  await sent;
  expect(await submit(other)).toBe("sent");
});

it("loads missing process history and stops when a run cannot be located", () => {
  const history = { hasMoreHistory: true, gaps: [{ runId: "run", seamItemId: "gap" }] };
  expect(roomProcessHistoryStep("run", history, 0)).toEqual(history.gaps[0]);
  expect(roomProcessHistoryStep(null, history, 0)).toBe("earlier");
  expect(roomProcessHistoryStep(null, history, 1)).toBe("missing");
  expect(roomProcessHistoryStep("run", { hasMoreHistory: false, gaps: [] }, 1)).toBe("missing");
});

it("checks room attachment limits before sending without dropping excess picks", () => {
  const image = { type: "image", sizeBytes: 10 * 1024 ** 2 };
  const file = { type: "file", sizeBytes: 50 * 1024 ** 2 };
  expect(roomAttachmentLimitExceeded([image, file], 6)).toBe(false);
  expect(roomAttachmentLimitExceeded([image, file], 7)).toBe(true);
  for (const item of [image, file])
    expect(roomAttachmentLimitExceeded([{ ...item, sizeBytes: item.sizeBytes + 1 }])).toBe(true);
});

it("shows all host tasks once and follows the closing thread when a task finishes", () => {
  const id = ThreadId.make("writer");
  const items = projectRoomTimeline(
    [1, 2].map((seq) =>
      makeEntry({ seq, sourceThreadId: id, sourceEnvironmentId: ENV_ID, text: "Update" }),
    ),
  );
  const task = {
    id: 1,
    title: "Preview",
    status: "doing" as const,
    currentThreadId: id,
    closedThreadId: "",
  };
  const done = { ...task, status: "done" as const, currentThreadId: "", closedThreadId: id };
  const project = (tasks: Parameters<typeof roomLinkCards>[4]) =>
    roomLinkCards(ENV_ID, items, [], [], tasks, String);
  expect(project([]).size).toBe(0);
  expect(project([{ ...done, closedThreadId: "other" }]).size).toBe(0);
  const cards = project([task, { ...task, id: 2 }]);
  expect([...cards.keys()]).toEqual([2]);
  expect(cards.get(2)?.map((c) => c.target)).toEqual([
    { environmentId: ENV_ID, taskId: 1 },
    { environmentId: ENV_ID, taskId: 2 },
  ]);
  expect(project([done]).get(2)?.[0]?.status).toBe("Done");
});

it("shows what waits in a room oldest first, and puts what comes later under it", () => {
  const ask = (seat: string, requestId = seat): ProjectRoomPendingRequestRef => ({
    environmentId: ENV_ID,
    threadId: ThreadId.make(seat),
    requestId,
    seatId: RoomSeatId.make(seat),
    handle: RoomHandle.make(seat),
    name: seat,
    kind: "approval",
    title: "",
  });
  const asked: Record<string, number> = { a: 30, b: 10, c: 20 };
  const order = (
    requests: ReadonlyArray<ProjectRoomPendingRequestRef>,
    shown: ReadonlyArray<ProjectRoomPendingRequestRef> = [],
  ) =>
    roomRequestsInOrder(
      requests,
      shown.map(roomRequestKey),
      ({ threadId }) => asked[threadId] ?? null,
    );
  const names = (requests: ReadonlyArray<ProjectRoomPendingRequestRef>) =>
    requests.map(({ requestId }) => requestId);
  const first = order([ask("a"), ask("far"), ask("b")]);
  expect(names(first)).toEqual(["b", "a", "far"]);
  // The room lists its members in one order, so a new one comes in anywhere.
  expect(names(order([ask("a"), ask("far"), ask("b", "b2"), ask("c")], first))).toEqual([
    "a",
    "far",
    "b2",
    "c",
  ]);
});

it("offers the members a typed @ may mean", () => {
  const seats = [
    { handle: "alpha", name: "Writer" },
    { handle: "beta", name: "Checker" },
  ];
  const found = (text: string) =>
    roomMentionChoices(text, text.length, seats)?.seats.map(({ handle }) => handle) ?? null;
  expect(found("ask @")).toEqual(["alpha", "beta"]);
  expect(found("ask @check")).toEqual(["beta"]);
  expect(found("ask @beta ")).toBeNull();
  expect(found("me@beta")).toBeNull();
});

it("deduplicates room entries by (roomId, id) and respects notification watermarks across reconnects", () => {
  const mkEntry = (roomId: RoomId, id: string, seq: number, text: string): ProjectRoomEntry => ({
    id: RoomEntryId.make(id),
    roomId,
    seq,
    kind: "agent_post",
    fromSeatId: RoomSeatId.make("seat-1"),
    fromHandle: RoomHandle.make("worker"),
    sourceEnvironmentId: ENV_ID,
    sourceThreadId: ThreadId.make("t-1"),
    sourceRunId: null,
    toHandles: [],
    wokenHandles: [],
    proposedWakeHandles: [],
    proposalApprovedAt: null,
    runStatus: null,
    visibility: "room",
    text,
    artifactRefs: [],
    createdAt: IsoDateTime.make("2026-12-20T00:00:00.000Z"),
  });
  const e1 = mkEntry(ROOM_ID, "e-1", 1, "first");
  const e2 = mkEntry(ROOM_ID, "e-2", 2, "old");
  const e2Updated = mkEntry(ROOM_ID, "e-2", 2, "updated");
  const e3 = mkEntry(ROOM_ID, "e-3", 3, "new");
  const otherRoomE1 = mkEntry(ARCHIVED_ROOM_ID, "e-1", 1, "other");

  expect(
    dedupeRoomEntriesById([e2, e1, e2Updated, otherRoomE1]).map(
      (e) => `${e.roomId}:${e.id}:${e.text}`,
    ),
  ).toEqual([`${ROOM_ID}:e-1:first`, `${ARCHIVED_ROOM_ID}:e-1:other`, `${ROOM_ID}:e-2:updated`]);

  const seen = new Set([roomEntryCompositeKey(ROOM_ID, "e-2")]);
  expect(
    filterNewRoomEntriesAfter([e1, e2, e3], { seq: 1, seenKeys: seen }).map((e) => e.id),
  ).toEqual(["e-3"]);
});

it("resolves cross-environment same-id task cards without collapsing or misattributing them", () => {
  const remoteEnv = EnvironmentId.make("env-remote");
  const tLocal = ThreadId.make("thread-local");
  const tRemote = ThreadId.make("thread-remote");
  const items = [
    {
      type: "member_bubble" as const,
      id: "m-1",
      seq: 1,
      fromSeatId: "s-local",
      fromHandle: "local",
      sourceEnvironmentId: ENV_ID,
      sourceThreadId: tLocal,
      text: "Working on #1",
      artifactRefs: [],
      isWorkflow: false,
      createdAt: "2026-12-20T00:00:00.000Z",
    },
    {
      type: "member_bubble" as const,
      id: "m-2",
      seq: 2,
      fromSeatId: "s-remote",
      fromHandle: "remote",
      sourceEnvironmentId: remoteEnv,
      sourceThreadId: tRemote,
      text: "Also working on #1",
      artifactRefs: [],
      isWorkflow: false,
      createdAt: "2026-12-20T00:01:00.000Z",
    },
  ] as unknown as Parameters<typeof roomLinkCards>[1];
  const cards = roomLinkCards(
    ENV_ID,
    items,
    [],
    [],
    [
      {
        id: 1,
        title: "Local task 1",
        status: "doing",
        currentThreadId: tLocal,
        closedThreadId: "",
        environmentId: ENV_ID,
      },
      {
        id: 1,
        title: "Remote task 1",
        status: "doing",
        currentThreadId: tRemote,
        closedThreadId: "",
        environmentId: remoteEnv,
        environmentLabel: "Linux box",
      },
    ],
    String,
  );
  expect(cards.get(1)?.[0]).toMatchObject({
    title: "Local task 1",
    environmentLabel: ENV_ID,
    target: { environmentId: ENV_ID, taskId: 1 },
  });
  expect(cards.get(2)?.[0]).toMatchObject({
    title: "Remote task 1",
    environmentLabel: "Linux box",
    target: { environmentId: remoteEnv, taskId: 1 },
  });
});
