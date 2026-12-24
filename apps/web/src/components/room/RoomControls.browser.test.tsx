import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { RoomId } from "@t3tools/contracts/room";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { ConfirmDialogHost } from "../ConfirmDialogHost";
import { RoomWorkflowLinks } from "./RoomInboxCard";
import { useConfirmRoomStop } from "./useRoomStop";

const environmentId = EnvironmentId.make("env:secondary");
const roomId = RoomId.make("room:controls");

function StopButton({ onStop }: { onStop: Parameters<typeof useConfirmRoomStop>[3] }) {
  const { requestStop } = useConfirmRoomStop(
    environmentId,
    { room: { id: roomId, title: "Peer room" }, seats: { length: 2 } },
    false,
    onStop,
  );
  return (
    <button type="button" onClick={() => void requestStop()}>
      Stop
    </button>
  );
}

it("defaults to cancellation and dispatches only one confirmed stop across both triggers", async () => {
  const stop = vi.fn(() => Promise.resolve());
  await using screen = await render(
    <>
      <ConfirmDialogHost />
      <StopButton onStop={stop} />
      <StopButton onStop={stop} />
    </>,
  );
  const buttons = screen.getByRole("button", { name: "Stop", exact: true });
  await userEvent.click(buttons.first());
  const dialog = page.getByRole("alertdialog");
  await expect.element(dialog).toBeVisible();
  expect(dialog.element().textContent).toContain("Peer room");
  expect(dialog.element().textContent).toContain("2 seats");
  await expect.element(page.getByRole("button", { name: "Cancel" })).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByRole("alertdialog")).not.toBeInTheDocument();
  expect(stop).not.toHaveBeenCalled();
  const [first, second] = screen.container.querySelectorAll("button");
  first!.click();
  second!.click();
  await userEvent.click(page.getByRole("button", { name: "Confirm", exact: true }));
  await expect.element(page.getByRole("alertdialog")).not.toBeInTheDocument();
  expect(stop).toHaveBeenCalledExactlyOnceWith({ environmentId, input: { roomId } });
});

it("links a workflow to its original environment and exact run", async () => {
  await using screen = await render(
    <RoomWorkflowLinks
      environmentId={environmentId}
      workflows={[
        {
          workflowRunId: "run:22",
          workflowName: "Review",
          status: "running",
          pausedAt: null,
          detail: null,
          pauseReason: null,
        },
      ]}
    />,
  );
  const link = screen.getByRole("link", { name: /Review/ }).element() as HTMLAnchorElement;
  const url = new URL(link.href);
  expect(url.pathname).toBe("/workflows");
  expect(url.searchParams.get("env")).toBe(environmentId);
  expect(url.searchParams.get("run")).toBe("run:22");
  expect(url.searchParams.get("detail")).toBe("run");
});
