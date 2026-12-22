import {
  EnvironmentId,
  IsoDateTime,
  ProjectId,
  RoomEntryId,
  RoomHandle,
  RoomId,
  RoomSeatId,
  RunId,
  ThreadId,
  type ProjectRoomEntry,
  type ProjectRoomSummary,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { projectRoomTimeline, projectSidebarRoomGrouping } from "./room-inbox.ts";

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
    };
    const grouped = projectSidebarRoomGrouping({
      roomsByEnvironment: new Map([[ENV_ID, [summary]]]),
      visibleThreadKeys: new Set([`${ENV_ID}:${lead}`, `${remoteEnv}:${remoteSeat}`]),
      expandedRoomIds: new Set(),
    });
    expect(grouped.hiddenMemberKeys.has(`${remoteEnv}:${remoteSeat}`)).toBe(true);
    expect(grouped.hiddenMemberKeys.has(`${ENV_ID}:${remoteSeat}`)).toBe(false);
  });
});

// Keep RoomHandle import referenced for strict contract sanity check.
void RoomHandle.make("lead");
