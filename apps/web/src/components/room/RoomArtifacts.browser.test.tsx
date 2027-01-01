import { RegistryProvider } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { taskboardEnvironment } from "~/taskboard/taskboardAtoms";
import { environmentThreadShells } from "~/state/threads";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ProjectRoomSnapshot } from "@t3tools/contracts/room";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "~/index.css";
import { render } from "../../../test/render";
import { ExpandedImageDialog } from "../chat/ExpandedImageDialog";
import { RoomGroupChatView, roomImagePreview } from "./RoomGroupChatView";

it("opens a private file in its seat and avoids local fallback after seat removal", async () => {
  const file = { path: "docs/note.md", type: "file" };
  const environmentId = EnvironmentId.make("local");
  const source = { environmentId: EnvironmentId.make("remote"), threadId: ThreadId.make("author") };
  const detail = {
    room: { id: "room", leadThreadId: "lead", whiteboard: "", ownerLastReadSeq: 1 },
    pendingRequests: [],
    seats: [{ ...source, seatId: "seat", name: "Writer" }],
    latestSeq: 1,
    entries: [
      {
        id: "entry",
        seq: 1,
        kind: "agent_post",
        visibility: "private",
        fromSeatId: "seat",
        fromHandle: "writer",
        toHandles: ["lead"],
        text: "",
        sourceThreadId: source.threadId,
        sourceRunId: null,
        createdAt: "2026-12-23T01:00:00Z",
        artifactRefs: [file],
      },
    ],
  } as unknown as ProjectRoomSnapshot;
  {
    await using status = await render(
      <RoomGroupChatView
        environmentId={environmentId}
        detail={{
          ...detail,
          entries: [
            {
              ...detail.entries[0]!,
              kind: "owner_message",
              fromHandle: "owner",
              artifactRefs: [],
              failedHandles: ["writer"],
              failures: [{ handle: "writer", message: "offline", names: ["draft.pdf"] }],
            },
            {
              ...detail.entries[0]!,
              id: "uncertain" as (typeof detail.entries)[number]["id"],
              seq: 2,
              kind: "owner_message",
              fromHandle: "owner",
              text: "later",
              artifactRefs: [],
              unconfirmedHandles: ["editor"],
            },
          ],
        }}
        canOperate={false}
        onOpenThread={vi.fn()}
        onOpenFile={vi.fn()}
      />,
    );
    await expect.element(status.getByText("draft.pdf")).toBeVisible();
    await expect.element(status.getByText(/writer · offline/)).toBeVisible();
    await expect
      .element(status.getByText(/Check the conversation before sending again/))
      .toBeVisible();
  }
  const open = vi.fn();
  await using screen = await render(
    <RoomGroupChatView
      environmentId={environmentId}
      detail={detail}
      canOperate={false}
      onOpenThread={vi.fn()}
      onOpenFile={open}
    />,
  );
  await expect.element(screen.getByText("Direct message")).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: file.path }));
  expect(open).toHaveBeenCalledWith(file, source);
  await screen.rerender(
    <RoomGroupChatView
      environmentId={environmentId}
      detail={{
        ...detail,
        entries: [
          {
            ...detail.entries[0]!,
            kind: "owner_message",
            fromSeatId: null,
            fromHandle: "owner",
            queuedHandles: ["writer"],
            failedHandles: ["editor"],
          },
        ],
      }}
      canOperate={false}
      onOpenThread={vi.fn()}
      onOpenFile={open}
    />,
  );
  await expect.element(screen.getByText("Queued · writer")).toBeVisible();
  await expect.element(screen.getByText("Failed · editor")).toBeVisible();
  await screen.rerender(
    <RoomGroupChatView
      environmentId={environmentId}
      detail={{ ...detail, seats: [] }}
      canOperate={false}
      onOpenThread={vi.fn()}
      onOpenFile={open}
    />,
  );
  await expect.element(screen.getByText(file.path)).toBeVisible();
  await expect.element(screen.getByRole("button", { name: file.path })).not.toBeInTheDocument();
  await expect
    .element(screen.getByRole("button", { name: "View process" }))
    .not.toBeInTheDocument();
});

it("pages through available images in message order, skipping an unavailable thumbnail", async () => {
  const src = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==";
  const images = new Map([
    [2, { src: src + "#last", name: "last.png" }],
    [0, { src: src + "#first", name: "first.png" }],
  ]);
  expect(roomImagePreview(images, 1)).toBeNull();
  const preview = roomImagePreview(images, 2)!;
  await using _screen = await render(<ExpandedImageDialog preview={preview} onClose={() => {}} />);
  const dialog = page.getByRole("dialog");
  await expect.element(dialog).toBeVisible();
  await expect.poll(() => dialog.element().textContent).toContain("last.png");
  await userEvent.click(page.getByRole("button", { name: "Previous media" }));
  await expect.poll(() => dialog.element().textContent).toContain("first.png");
  await userEvent.keyboard("{Escape}");
});

it("opens the room task and the remote PR from the latest member message", async () => {
  const host = EnvironmentId.make("room-host");
  const remote = EnvironmentId.make("remote");
  const threadId = ThreadId.make("author");
  const detail = {
    room: { id: "cards", leadThreadId: "lead", whiteboard: "", ownerLastReadSeq: 2 },
    seats: [{ seatId: "seat", name: "Mira", environmentId: remote, threadId }],
    pendingRequests: [],
    latestSeq: 2,
    entries: ["I found the issue in the file preview.", "The fix is ready for review."].map(
      (text, index) => ({
        id: String(index),
        seq: index + 1,
        kind: "agent_post",
        visibility: "room",
        fromSeatId: "seat",
        fromHandle: "mira",
        toHandles: [],
        text,
        sourceThreadId: threadId,
        sourceRunId: null,
        createdAt: "2026-12-23T01:00:00Z",
      }),
    ),
  } as unknown as ProjectRoomSnapshot;
  const link = {
    number: 42,
    repository: "studio/editor",
    host: "github.com",
    source: "agent",
    stack: null,
    snapshot: {
      title: "Keep file previews within the chat window",
      state: "open",
      checksState: "passing",
    },
  };
  const task = {
    id: 7,
    currentThreadId: threadId,
    status: "doing",
    title: "Fix file previews on narrow screens",
  };
  using _threads = vi
    .spyOn(environmentThreadShells.roomLinkThreadsAtom([threadId]), "read")
    .mockReturnValue([
      { id: threadId, environmentId: remote, projectId: "editor", pullRequests: [link] },
    ] as never);
  await using screen = await render(
    <RegistryProvider
      initialValues={[
        [
          taskboardEnvironment.snapshot(host),
          AsyncResult.success({ tasks: [task] }),
          { skipInitialRun: true },
        ],
      ]}
    >
      <div className="h-screen bg-background p-4">
        <RoomGroupChatView
          environmentId={host}
          detail={detail}
          canOperate={false}
          onOpenThread={vi.fn()}
        />
      </div>
    </RegistryProvider>,
  );
  const board = screen.getByRole("button", { name: /Linked task.*In progress/ });
  const pr = screen.getByRole("button", { name: /Current PR.*Checks passing/ });
  await expect.element(board).toBeVisible();
  await expect.element(pr).toBeVisible();
  for (const card of [board, pr])
    expect(card.element().closest("[data-room-seq]")?.getAttribute("data-room-seq")).toBe("2");
  for (const width of [900, 390]) {
    await page.viewport(width, 440);
    for (const card of [board, pr])
      expect(card.element().getBoundingClientRect().right).toBeLessThanOrEqual(width);
  }
  const navigate = vi.spyOn(screen.router!, "navigate").mockResolvedValue(undefined);
  await userEvent.click(board);
  expect(navigate).toHaveBeenCalledWith(
    expect.objectContaining({ to: "/board", search: { env: host, taskId: 7 } }),
  );
  await userEvent.click(pr);
  expect(navigate).toHaveBeenCalledWith(
    expect.objectContaining({
      to: "/pull-requests",
      search: expect.objectContaining({
        selectedEnvironmentId: remote,
        selectedProjectId: "editor",
        selectedHost: link.host,
        repository: link.repository,
        number: 42,
      }),
    }),
  );
});
