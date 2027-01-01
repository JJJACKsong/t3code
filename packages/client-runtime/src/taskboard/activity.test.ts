import { EnvironmentId, NodeId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { OrchestrationV2Subagent } from "@t3tools/contracts/orchestrationV2";
import type { TaskboardActivityItem } from "@t3tools/contracts/taskboard";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import {
  buildSidebarTodayTimeline,
  groupTaskboardActivityByDay,
  summarizeActivityItem,
} from "./activity.ts";

function makeActivity(
  overrides: Partial<TaskboardActivityItem> & { id: number; taskId: number },
): TaskboardActivityItem {
  return {
    id: overrides.id,
    taskId: overrides.taskId,
    taskTitle: overrides.taskTitle ?? `Task ${overrides.taskId}`,
    taskStatus: overrides.taskStatus ?? "doing",
    kind: overrides.kind ?? "created",
    actor: overrides.actor ?? "agent",
    threadId: "",
    threadTitle: "",
    envId: "",
    repo: "",
    commitSha: "",
    prUrl: "",
    message: overrides.message ?? "",
    signal: overrides.signal ?? null,
    createdAt: overrides.createdAt ?? "2026-12-25T08:00:00.000Z",
  };
}

function makeRemoteSubagent(
  overrides: Partial<OrchestrationV2Subagent> & { id: string },
): OrchestrationV2Subagent {
  const envId = EnvironmentId.make("env:studio");
  return {
    id: NodeId.make(overrides.id),
    threadId: ThreadId.make("thread:home"),
    runId: RunId.make("run:1"),
    parentNodeId: NodeId.make("node:parent"),
    origin: "app_owned",
    createdBy: "agent",
    driver: ProviderDriverKind.make("codex"),
    providerInstanceId: ProviderInstanceId.make("codex"),
    providerThreadId: null,
    childThreadId: null,
    remoteChild: overrides.remoteChild ?? {
      environmentId: envId,
      threadId: ThreadId.make("thread:remote-1"),
      label: "Studio",
      title: "远端构建验收",
    },
    nativeTaskRef: null,
    prompt: overrides.prompt ?? "Run remote check",
    title: overrides.title ?? null,
    model: null,
    status: overrides.status ?? "completed",
    result: null,
    startedAt: overrides.startedAt ?? DateTime.makeUnsafe("2026-12-25T07:00:00.000Z"),
    completedAt: overrides.completedAt ?? DateTime.makeUnsafe("2026-12-25T08:30:00.000Z"),
    updatedAt: overrides.updatedAt ?? DateTime.makeUnsafe("2026-12-25T08:30:00.000Z"),
  };
}

describe("taskboard activity helpers", () => {
  it("groups by day newest-first, filters ordinary notes, and collapses consecutive same-task events", () => {
    const sections = groupTaskboardActivityByDay([
      makeActivity({
        id: 1,
        taskId: 10,
        kind: "created",
        createdAt: "2026-12-24T05:00:00.000Z",
        message: "建卡",
      }),
      makeActivity({
        id: 2,
        taskId: 20,
        kind: "note",
        signal: null,
        createdAt: "2026-12-25T05:00:00.000Z",
        message: "忽略",
      }),
      makeActivity({
        id: 3,
        taskId: 21,
        kind: "commit",
        signal: null,
        createdAt: "2026-12-25T05:30:00.000Z",
        message: "忽略commit",
      }),
      makeActivity({
        id: 4,
        taskId: 10,
        kind: "reopen",
        createdAt: "2026-12-25T06:00:00.000Z",
        message: "重开",
      }),
      makeActivity({
        id: 5,
        taskId: 10,
        kind: "note",
        signal: "shipped",
        createdAt: "2026-12-25T07:00:00.000Z",
        message: "上线",
      }),
      makeActivity({
        id: 6,
        taskId: 30,
        kind: "park",
        createdAt: "2026-12-25T08:00:00.000Z",
        message: "搁置",
      }),
    ]);

    expect(sections.map((s) => s.dayKey)).toEqual(["2026-12-25", "2026-12-24"]);
    expect(
      sections[0]!.groups.map((g) => ({
        taskId: g.taskId,
        count: g.items.length,
        summary: g.summary,
      })),
    ).toEqual([
      { taskId: 30, count: 1, summary: "搁置" },
      { taskId: 10, count: 2, summary: "上线" },
    ]);
  });

  it("merges local taskboard highlights with local remote subagent records for today", () => {
    const timeline = buildSidebarTodayTimeline({
      nowMs: Date.parse("2026-12-25T09:00:00.000Z"),
      activities: [
        makeActivity({
          id: 1,
          taskId: 5,
          kind: "close",
          createdAt: "2026-12-25T08:00:00.000Z",
          taskTitle: "修复列表",
          message: "已修复",
        }),
        makeActivity({
          id: 2,
          taskId: 6,
          kind: "close",
          createdAt: "2026-12-24T08:00:00.000Z",
          taskTitle: "昨天任务",
        }),
      ],
      remoteSubagents: [
        makeRemoteSubagent({
          id: NodeId.make("sub:1"),
          remoteChild: {
            environmentId: EnvironmentId.make("env:studio"),
            threadId: ThreadId.make("thread:r1"),
            label: "Studio",
          },
          title: "兼容旧记录标题",
          completedAt: DateTime.makeUnsafe("2026-12-25T08:40:00.000Z"),
        }),
      ],
    });

    expect(
      timeline.map((e) => ({ source: e.source, title: e.title, isRemote: e.isRemote })),
    ).toEqual([
      { source: "remote_subagent", title: "兼容旧记录标题", isRemote: true },
      { source: "taskboard", title: "修复列表", isRemote: false },
    ]);
  });

  it("uses the provided translator for fallback activity labels when message is empty", () => {
    const fakeTranslate = (source: unknown) => {
      const text = String(source);
      if (text === "Shipped") return "已上线";
      if (text === "Task created") return "建卡";
      return text;
    };
    expect(
      summarizeActivityItem(
        { kind: "note", signal: "shipped", message: "", taskTitle: "t" },
        fakeTranslate as never,
      ),
    ).toBe("已上线");
    const sections = groupTaskboardActivityByDay(
      [makeActivity({ id: 1, taskId: 1, kind: "created", message: "" })],
      { highlightsOnly: true, translate: fakeTranslate as never },
    );
    expect(sections[0]?.groups[0]?.summary).toBe("建卡");
  });
});
