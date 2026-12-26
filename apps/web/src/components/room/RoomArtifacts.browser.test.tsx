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
