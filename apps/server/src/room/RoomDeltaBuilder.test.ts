import type { OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";
import { IsoDateTime, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  ROOM_DELTA_MAX_CHARS,
  ROOM_DELTA_MAX_ITEMS,
  RoomEntryId,
  RoomHandle,
  RoomId,
  RoomSeatId,
  type ProjectRoomEntry,
} from "@t3tools/contracts/room";
import { describe, expect, it } from "vite-plus/test";

import {
  buildCompactRoomDelta,
  formatMarkdownSummary,
  formatTurnCompleteSummary,
} from "./RoomDeltaBuilder.ts";

const assistant = (text: string) =>
  ({ type: "assistant_message", text }) as unknown as OrchestrationV2TurnItem;

const fileChange = (path: string) =>
  ({
    type: "file_change",
    fileName: path,
    changes: [{ path }],
  }) as unknown as OrchestrationV2TurnItem;

const roomError = (message: string) =>
  ({ type: "error", failure: { message } }) as unknown as OrchestrationV2TurnItem;

describe("formatMarkdownSummary", () => {
  it("normalizes CRLF, strips trailing spaces, and collapses excessive blank lines", () => {
    const input = "第一段   \r\n\r\n\r\n\r\n第二段\t\r\n- 项目一  \r\n- 项目二";
    expect(formatMarkdownSummary(input, 4000)).toBe("第一段\n\n第二段\n- 项目一\n- 项目二");
  });

  it("closes an unclosed fenced code block cleanly when truncated", () => {
    const longCode = [
      "说明如下：",
      "",
      "```ts",
      ...Array.from({ length: 40 }, (_, i) => `const line${i} = ${i};`),
      "```",
    ].join("\n");

    const result = formatMarkdownSummary(longCode, 180);
    expect(result.length).toBeLessThanOrEqual(180);
    expect(result).toContain("```ts");
    const fences = result.match(/^```/gm) ?? [];
    expect(fences.length % 2).toBe(0);
    expect(result.endsWith("\n```\n…")).toBe(true);
  });

  it("closes an unclosed inline backtick span when forced to cut mid-line", () => {
    const input = `已修复 \`${"very_long_identifier_name_".repeat(10)}\` 问题`;
    const result = formatMarkdownSummary(input, 80);
    expect(result.length).toBeLessThanOrEqual(80);
    const ticks = result.match(/`/g) ?? [];
    expect(ticks.length % 2).toBe(0);
    expect(result.endsWith("`…")).toBe(true);
  });

  it("prefers paragraph, newline, or sentence boundaries over mid-word cuts", () => {
    const input = [
      "第一段完整结论在这里。",
      "",
      "第二段补充细节在这里，包含更多上下文说明。",
      "",
      "第三段非常长".repeat(20),
    ].join("\n");

    const result = formatMarkdownSummary(input, 60);
    expect(result.length).toBeLessThanOrEqual(60);
    expect(result).toBe("第一段完整结论在这里。\n\n第二段补充细节在这里，包含更多上下文说明。…");
  });

  it("never splits a surrogate pair at the truncation boundary", () => {
    const input = "😀".repeat(50);
    const result = formatMarkdownSummary(input, 20);
    expect(result.length).toBeLessThanOrEqual(20);
    const body = result.slice(0, -1);
    expect(() => encodeURIComponent(body)).not.toThrow();
  });
});

describe("formatTurnCompleteSummary", () => {
  it("preserves Markdown paragraphs, lists, headings, links, and code blocks with newline after prefix", () => {
    const markdown = [
      "- **修复** 群聊摘要被压成一行",
      "- 更新 [RoomDeltaBuilder.ts](file:///repo/RoomDeltaBuilder.ts)",
      "",
      "1. 保留段落",
      "2. 保留代码围栏：",
      "",
      "```ts",
      "export const ok = true;",
      "```",
    ].join("\n");

    const summary = formatTurnCompleteSummary({
      status: "completed",
      turnItems: [assistant(markdown), fileChange("apps/server/src/room/RoomDeltaBuilder.ts")],
    });

    expect(summary).toBe(
      `本轮完成：\n${markdown}\n\n改动：apps/server/src/room/RoomDeltaBuilder.ts`,
    );
  });

  it("keeps a short single-line sentence inline and separates edited files into their own paragraph", () => {
    const summary = formatTurnCompleteSummary({
      status: "completed",
      turnItems: [assistant("已核验全部边界条件。"), fileChange("a.ts"), fileChange("b.ts")],
    });
    expect(summary).toBe("本轮完成：已核验全部边界条件。\n\n改动：a.ts, b.ts");
  });

  it("uses relaxed caps for completed (4000), failed (1500), and interrupted (1200)", () => {
    const completedLong = "完".repeat(2500);
    const completed = formatTurnCompleteSummary({
      status: "completed",
      turnItems: [assistant(completedLong)],
    });
    expect(completed).toBe(`本轮完成：${completedLong}`);

    const completedOver = "完".repeat(4500);
    const completedTrunc = formatTurnCompleteSummary({
      status: "completed",
      turnItems: [assistant(completedOver)],
    });
    expect(completedTrunc.length).toBeLessThanOrEqual("本轮完成：".length + 4000);
    expect(completedTrunc.endsWith("…")).toBe(true);

    const failedOver = "错".repeat(2000);
    const failed = formatTurnCompleteSummary({
      status: "failed",
      turnItems: [roomError(failedOver)],
    });
    expect(failed.length).toBeLessThanOrEqual("本轮失败：".length + 1500);
    expect(failed.endsWith("…")).toBe(true);

    const interruptedOver = "停".repeat(1600);
    const interrupted = formatTurnCompleteSummary({
      status: "interrupted",
      turnItems: [assistant(interruptedOver)],
    });
    expect(interrupted.length).toBeLessThanOrEqual("本轮已中断：".length + 1200);
    expect(interrupted.endsWith("…")).toBe(true);
  });
});

describe("buildCompactRoomDelta", () => {
  it("still compresses multi-line Markdown entries into a strict 1-line compact delta budget", () => {
    const roomId = RoomId.make("room-1");
    const now = IsoDateTime.make("2027-01-01T00:00:00.000Z");
    const entries: ProjectRoomEntry[] = Array.from({ length: 12 }, (_, index) => ({
      id: RoomEntryId.make(`entry-${index}`),
      roomId,
      seq: index + 1,
      kind: "turn_summary",
      fromSeatId: RoomSeatId.make("seat-worker"),
      fromHandle: RoomHandle.make("worker"),
      toHandles: [],
      wokenHandles: [],
      proposedWakeHandles: [],
      proposalApprovedAt: null,
      visibility: "room",
      text: `本轮完成：\n- 第 ${index + 1} 项改动\n\n${"细节描述".repeat(120)}`,
      artifactRefs: [],
      sourceThreadId: ThreadId.make("thread-worker"),
      sourceRunId: null,
      runStatus: "completed",
      createdAt: now,
    }));

    const delta = buildCompactRoomDelta({
      room: { id: roomId, title: "Test Room", directoryVersion: 1 },
      seat: {
        handle: RoomHandle.make("lead"),
        name: "Lead",
        role: "lead",
        responsibility: "coordinate",
        lastSeenSeq: 0,
        directoryVersionSeen: 1,
      },
      seats: [
        {
          handle: RoomHandle.make("lead"),
          name: "Lead",
          role: "lead",
          workspaceMode: "worktree",
          letCook: true,
        },
      ],
      unreadEntries: entries,
      totalVisibleUnreadCount: entries.length,
    });

    expect(delta).not.toBeNull();
    expect(delta!.length).toBeLessThanOrEqual(ROOM_DELTA_MAX_CHARS);
    const entryLines = delta!.split("\n").filter((line) => line.startsWith("#"));
    expect(entryLines.length).toBeGreaterThan(0);
    expect(entryLines.length).toBeLessThanOrEqual(ROOM_DELTA_MAX_ITEMS);
    for (const line of entryLines) {
      expect(line).not.toContain("\n");
      expect(line).toContain("[完成]");
    }
    expect(ProjectId.make("project-1")).toBe("project-1");
  });
});
