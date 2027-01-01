import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { buildThreadRouteParams } from "~/threadRoutes";
import { tabStorageKey } from "../threadTabs.logic";
import { RegistryContext } from "@effect/atom-react";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";

import { taskboardEnvironment } from "~/taskboard/taskboardAtoms";
import { saveRoomSend, useComposerDraftStore } from "~/composerDraftStore";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  RoomId,
  RoomSeatId,
  type ProjectRoomSeatView,
  type ProjectRoomSnapshot,
} from "@t3tools/contracts/room";
import * as Effect from "effect/Effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { ToastProvider } from "~/components/ui/toast";
import { act, render } from "../../../test/render";
import { roomsEnvironment } from "../../state/rooms";
import {
  environmentThreadDetails,
  environmentThreadShells,
  threadEnvironment,
} from "../../state/threads";
import { ConfirmDialogHost } from "../ConfirmDialogHost";
import { RoomGroupChatView } from "./RoomGroupChatView";
import { RoomHeaderButton } from "./RoomHeaderButton";
import { RoomInboxCard } from "./RoomInboxCard";
import { RoomRecipientSwitcher } from "./RoomRecipientSwitcher";
import { RoomSettingsDialog } from "./RoomSettingsDialog";
import { useRoomRecipient } from "./useRoomRecipient";

const environmentId = EnvironmentId.make("env:room-actions");
const leadThreadId = ThreadId.make("thread:lead");
const apiThreadId = ThreadId.make("thread:api");
const threadRef = { environmentId, threadId: leadThreadId };

const seat = (handle: string, fields: Partial<ProjectRoomSeatView> = {}) =>
  ({
    seatId: RoomSeatId.make(`seat:${handle}`),
    handle,
    name: handle,
    role: handle === "lead" ? "lead" : "seat",
    environmentId,
    threadId: ThreadId.make(`thread:${handle}`),
    projectTitle: "app",
    workspaceMode: "local",
    state: "idle",
    letCook: false,
    ...fields,
  }) as unknown as ProjectRoomSeatView;

const snapshot = (roomId: string, fields: Partial<ProjectRoomSnapshot> = {}) =>
  ({
    room: {
      id: RoomId.make(roomId),
      title: "Launch",
      leadSeatId: "seat:lead",
      leadThreadId,
      whiteboard: "",
      rules: "",
      wakePolicy: "bench_only",
      hopBudgetPerHumanTurn: 4,
      ownerLastReadSeq: 0,
      archivedAt: null,
      pausedAt: null,
    },
    seats: [seat("lead"), seat("api")],
    entries: [],
    pendingRequests: [],
    latestSeq: 0,
    ...fields,
  }) as unknown as ProjectRoomSnapshot;

const pausedRoom = (roomId: string) =>
  ({
    ...snapshot(roomId).room,
    pausedAt: "2026-12-23T06:00:00.000Z",
  }) as ProjectRoomSnapshot["room"];

const subscribeTo = (detail: ProjectRoomSnapshot | null) =>
  vi
    .spyOn(roomsEnvironment, "subscribe")
    .mockReturnValue(Atom.make(AsyncResult.success({ detail, archivedRoom: null })) as never);

const succeed = (value: unknown = {}) => Effect.succeed(value as never);

it("hands a seat off, starts it clean or removes it only after one Enter-confirmed question", async () => {
  using _room = subscribeTo(snapshot("room:confirm"));
  using _history = vi.spyOn(roomsEnvironment.history, "run").mockReturnValue(succeed());
  using handoff = vi
    .spyOn(roomsEnvironment.handoffSeat, "run")
    .mockReturnValue(succeed({ status: "started" }));
  using remove = vi.spyOn(roomsEnvironment.removeSeat, "run").mockReturnValue(succeed());
  await using screen = await render(
    <ToastProvider timeout={0}>
      <ConfirmDialogHost />
      <RoomInboxCard environmentId={environmentId} threadId={leadThreadId} />
    </ToastProvider>,
  );
  await userEvent.click(screen.getByRole("button", { name: /Seats \(2\)/ }));
  const dialog = page.getByRole("alertdialog");
  const choose = async (item: string) => {
    await userEvent.click(screen.getByRole("button", { name: "Seat actions for api" }));
    await userEvent.click(page.getByRole("menuitem", { name: item }));
    await expect.element(dialog).toBeVisible();
  };

  await choose("Clean start…");
  await expect.element(dialog.getByText("Start @api clean?")).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(dialog).not.toBeInTheDocument();
  expect(handoff).not.toHaveBeenCalled();

  await choose("Handoff with card…");
  await expect.element(dialog.getByText("Hand off @api with its card?")).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Confirm" })).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByText("Handoff started for @api")).toBeVisible();
  expect(handoff.mock.calls.map((call) => call[1])).toEqual([
    {
      environmentId,
      input: { roomId: "room:confirm", seatId: "seat:api", contextMode: "handoff" },
    },
  ]);

  await choose("Remove seat…");
  expect(remove).not.toHaveBeenCalled();
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => remove.mock.calls.length).toBe(1);

  await userEvent.click(screen.getByRole("button", { name: "Seat actions for api" }));
  await userEvent.click(page.getByRole("menuitem", { name: "Edit handoff card" }));
  await expect.element(page.getByRole("heading", { name: /handoff card/i })).toBeVisible();
  expect(handoff).toHaveBeenCalledOnce();
});

it("confirms the selected Director with the observed room version and leaves workers alone", async () => {
  const detail = snapshot("room:director");
  const successor = ThreadId.make("thread:successor");
  const shell = {
    environmentId,
    id: successor,
    title: "Next",
    projectId: detail.room.projectId,
    lineage: { parentThreadId: null },
  };
  const registry = AtomRegistry.make({
    initialValues: [
      [
        environmentThreadShells.visibleThreadShellsAtom,
        [
          shell,
          { ...shell, id: apiThreadId, title: "Occupied" },
          { ...shell, projectId: "foreign", id: "foreign", title: "Other project" },
        ] as never,
      ],
    ],
  });
  const release = registry.mount(environmentThreadShells.visibleThreadShellsAtom);
  using _visible = { [Symbol.dispose]: release };
  using _board = vi.spyOn(taskboardEnvironment, "snapshot").mockReturnValue(
    Atom.make(
      AsyncResult.success({
        tasks: [{ id: 17, currentThreadId: leadThreadId, title: "Proof", status: "doing" }],
      }),
    ) as never,
  );
  using update = vi
    .spyOn(roomsEnvironment.updateSeat, "run")
    .mockReturnValue(succeed({ ...detail, room: { ...detail.room, leadThreadId: successor } }));
  const close = vi.fn();
  await using _screen = await render(
    <RegistryContext.Provider value={registry}>
      <ToastProvider timeout={0}>
        <RoomSettingsDialog
          open
          onOpenChange={close}
          environmentId={environmentId}
          detail={{ ...detail, room: { ...detail.room, directoryVersion: 6 } }}
        />
      </ToastProvider>
    </RegistryContext.Provider>,
  );
  const navigate = vi.spyOn(_screen.router!, "navigate").mockResolvedValue(undefined);
  const original = localStorage.getItem(tabStorageKey);
  using _restore = {
    [Symbol.dispose]() {
      if (original === null) localStorage.removeItem(tabStorageKey);
      else localStorage.setItem(tabStorageKey, original);
    },
  };
  localStorage.setItem(tabStorageKey, JSON.stringify([scopedThreadKey(threadRef), "other"]));
  await userEvent.click(page.getByRole("button", { name: "Change Director" }));
  await expect.element(page.getByText(/#17 Proof/)).toBeVisible();
  const confirm = page.getByRole("button", { name: "Confirm transfer" });
  await expect.element(confirm).toBeDisabled();
  await userEvent.click(page.getByRole("combobox", { name: "New Director" }));
  expect(page.getByRole("option").elements()).toHaveLength(1);
  await userEvent.click(page.getByRole("option", { name: /Next/ }));
  expect(update).not.toHaveBeenCalled();
  await userEvent.click(confirm);
  await expect.poll(() => update.mock.calls.length).toBe(1);
  expect(update.mock.calls[0]![1]).toEqual({
    environmentId,
    input: {
      roomId: detail.room.id,
      seatId: detail.room.leadSeatId,
      takeover: {
        expectedThreadId: leadThreadId,
        expectedDirectoryVersion: 6,
        threadId: successor,
      },
    },
  });
  expect(close).toHaveBeenCalledWith(false);
  expect(localStorage.getItem(tabStorageKey)).toBe(JSON.stringify(["other"]));
  expect(navigate).toHaveBeenCalledWith({
    to: "/$environmentId/$threadId",
    params: buildThreadRouteParams({ environmentId, threadId: successor }),
  });
});

it("keeps room settings to configuration, drawn with the app's own controls", async () => {
  using update = vi.spyOn(roomsEnvironment.updateRoom, "run").mockReturnValue(succeed());
  using _seat = vi.spyOn(roomsEnvironment.updateSeat, "run").mockReturnValue(succeed());
  await using _screen = await render(
    <ToastProvider timeout={0}>
      <RoomSettingsDialog
        open
        onOpenChange={() => {}}
        environmentId={environmentId}
        detail={snapshot("room:settings")}
      />
    </ToastProvider>,
  );
  const dialog = page.getByRole("dialog");
  await expect.element(dialog).toBeVisible();
  // Pausing and handing a seat off are actions; they live where the room is run.
  for (const action of ["Pause", "Resume", "Handoff with card…", "Clean start…"]) {
    expect(dialog.getByRole("button", { name: action, exact: true }).elements()).toHaveLength(0);
  }
  expect(dialog.element().querySelectorAll("select")).toHaveLength(0);
  expect(dialog.getByRole("combobox").elements()).toHaveLength(2);
  expect(dialog.element().textContent).not.toMatch(/letCook|hop limit|G1/);

  await userEvent.click(dialog.getByRole("combobox", { name: "New tasks start with" }));
  await userEvent.click(page.getByRole("option", { name: "A fresh context with a handoff card" }));
  await userEvent.click(
    dialog.getByRole("switch", { name: "Don’t interrupt the lead while it works" }),
  );
  await userEvent.click(dialog.getByRole("button", { name: "Save settings" }));
  await expect.poll(() => update.mock.calls.length).toBe(1);
  expect(update.mock.calls[0]![1]).toMatchObject({
    input: { contextPolicy: { defaultDispatchContext: "handoff" } },
  });
});

function LeadHeader(props: { readonly onOpenRoomChat?: (target: unknown) => void }) {
  const [mode, setMode] = useState<"chat" | "details">("chat");
  return (
    <ToastProvider timeout={0}>
      <ConfirmDialogHost />
      <output aria-label="view">{mode}</output>
      <RoomHeaderButton
        threadRef={threadRef}
        threadTitle="Launch plan"
        view={{ mode, onModeChange: setMode }}
        onOpenRoomChat={props.onOpenRoomChat}
      />
    </ToastProvider>
  );
}

it("switches the lead's view from the header and pauses the room in one click with Undo", async () => {
  using _room = subscribeTo(snapshot("room:header"));
  using pause = vi.spyOn(roomsEnvironment.pauseRoom, "run").mockReturnValue(succeed());
  using resume = vi.spyOn(roomsEnvironment.resumeRoom, "run").mockReturnValue(succeed());
  await using screen = await render(<LeadHeader />);

  await userEvent.click(screen.getByRole("button", { name: "Execution details" }));
  await expect.element(screen.getByLabelText("view")).toHaveTextContent("details");
  await userEvent.click(screen.getByRole("button", { name: "Group chat" }));
  await expect.element(screen.getByLabelText("view")).toHaveTextContent("chat");

  // Nothing is running, so no stop control asks for attention.
  expect(screen.getByTestId("room-stop-all-button").elements()).toHaveLength(0);
  expect(screen.getByRole("button", { name: "Back to room chat" }).elements()).toHaveLength(0);

  await userEvent.click(screen.getByRole("button", { name: /Room · 2/ }));
  const apiSeat = page.getByRole("menuitem", { name: /@api/ });
  await expect.element(apiSeat).toBeVisible();
  expect(apiSeat.element().textContent).toBe("@apiproject folder");
  await userEvent.click(page.getByRole("menuitem", { name: "Pause room" }));
  await expect.poll(() => pause.mock.calls.length).toBe(1);
  expect(pause.mock.calls[0]![1]).toEqual({ environmentId, input: { roomId: "room:header" } });
  await userEvent.click(page.getByRole("button", { name: "Undo" }));
  await expect.poll(() => resume.mock.calls.length).toBe(1);
});

it("offers stop in the header only while a seat is running, behind one confirmation", async () => {
  using _room = subscribeTo(
    snapshot("room:running", {
      seats: [seat("lead"), seat("api", { state: "working", workspaceMode: "read_only" })],
    }),
  );
  using stop = vi
    .spyOn(roomsEnvironment.stopRoom, "run")
    .mockReturnValue(succeed({ interruptedHandles: ["api"], allStopped: true }));
  await using screen = await render(<LeadHeader />);

  await userEvent.click(screen.getByRole("button", { name: "Stop all work in this room" }));
  expect(stop).not.toHaveBeenCalled();
  await userEvent.click(page.getByRole("button", { name: "Confirm", exact: true }));
  await expect.poll(() => stop.mock.calls.length).toBe(1);

  await userEvent.click(screen.getByRole("button", { name: /Room · 2/ }));
  const apiSeat = page.getByRole("menuitem", { name: /@api/ });
  await expect.element(apiSeat).toBeVisible();
  expect(apiSeat.element().textContent).toBe("@apiread-only");
});

it("takes a seat's thread back to the room chat from the header", async () => {
  using _room = subscribeTo(snapshot("room:seat", { room: pausedRoom("room:seat") }));
  const open = vi.fn();
  await using screen = await render(
    <RoomHeaderButton
      threadRef={{ environmentId, threadId: apiThreadId }}
      threadTitle="API"
      onOpenRoomChat={open}
    />,
  );
  await userEvent.click(screen.getByRole("button", { name: "Back to room chat" }));
  expect(open).toHaveBeenCalledExactlyOnceWith({ environmentId, threadId: leadThreadId });
  // A seat's thread has one view, and a paused room says so on its own control.
  expect(screen.getByRole("button", { name: "Group chat" }).elements()).toHaveLength(0);
  await userEvent.click(screen.getByRole("button", { name: /Room paused · 2/ }));
  await expect.element(page.getByRole("menuitem", { name: "Resume room" })).toBeVisible();
});

it("starts a room with its prefilled title and Enter, never on the first click", async () => {
  using _room = subscribeTo(null);
  using create = vi.spyOn(roomsEnvironment.createRoom, "run").mockReturnValue(succeed());
  await using screen = await render(
    <RoomHeaderButton threadRef={threadRef} threadTitle="Launch plan" />,
  );
  await userEvent.click(screen.getByRole("button", { name: "Start room" }));
  const title = page.getByRole("textbox", { name: "Room title" });
  await expect.element(title).toHaveFocus();
  await expect.element(title).toHaveValue("Launch plan");
  expect(create).not.toHaveBeenCalled();
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => create.mock.calls.length).toBe(1);
  expect(create.mock.calls[0]![1]).toMatchObject({ input: { title: "Launch plan" } });
  await expect.element(title).not.toBeInTheDocument();
});

it("archives a room in one click and restores it with Undo", async () => {
  using _room = subscribeTo(snapshot("room:archive"));
  using archive = vi.spyOn(roomsEnvironment.archiveRoom, "run").mockReturnValue(succeed());
  await using screen = await render(
    <ToastProvider timeout={0}>
      <RoomHeaderButton threadRef={threadRef} threadTitle="Launch plan" />
    </ToastProvider>,
  );
  await userEvent.click(screen.getByRole("button", { name: /Room/ }));
  await userEvent.click(page.getByRole("menuitem", { name: "Archive room" }));
  await userEvent.click(page.getByRole("button", { name: "Undo" }));
  await expect.poll(() => archive.mock.calls.length).toBe(2);
  expect(archive.mock.calls.map(([, { input }]) => input.archived)).toEqual([true, false]);
});

it("lists a seat the user stopped apart from the ones that failed", async () => {
  using _room = subscribeTo(
    snapshot("room:stopped", {
      seats: [seat("lead"), seat("api", { state: "paused" })],
    }),
  );
  await using screen = await render(
    <RoomInboxCard environmentId={environmentId} threadId={leadThreadId} />,
  );
  await expect.element(screen.getByText("Stopped").first()).toBeVisible();
  await expect.element(screen.getByText("Blocked or failed")).not.toBeInTheDocument();
});

it("shows who is running and approves a seat's request inside the group chat", async () => {
  const request = {
    environmentId,
    threadId: apiThreadId,
    requestId: "request:1",
    handle: "api",
    name: "api",
    title: "Run tests",
  };
  const detail = snapshot("room:live", {
    seats: [seat("lead"), seat("api", { state: "working" })],
    pendingRequests: [
      request,
      { ...request, threadId: leadThreadId, requestId: "lead:1" },
    ] as never,
  });
  using _pending = vi.spyOn(environmentThreadDetails, "pendingRequestsAtom").mockReturnValue(
    Atom.make({
      approvals: [
        {
          requestId: "request:1",
          requestKind: "command",
          detail: "pnpm test",
          responseCapability: "live",
        },
      ],
      userInputs: [],
    }) as never,
  );
  using respond = vi.spyOn(threadEnvironment.respondToApproval, "run").mockReturnValue(succeed());
  const openThread = vi.fn();
  const chat = (current: ProjectRoomSnapshot) => (
    <RoomGroupChatView
      environmentId={environmentId}
      detail={current}
      canOperate
      onOpenThread={openThread}
    />
  );
  await using screen = await render(chat(detail));

  // The composer asks for the lead's own approval.
  await expect.element(screen.getByText("pnpm test")).toBeVisible();
  expect(screen.getByRole("button", { name: "Approve" }).elements()).toHaveLength(1);
  await userEvent.click(screen.getByRole("button", { name: "Approve" }));
  await expect.poll(() => respond.mock.calls.length).toBe(1);
  expect(respond.mock.calls[0]![1]).toMatchObject({
    environmentId,
    input: { threadId: apiThreadId, requestId: "request:1", decision: "accept" },
  });

  await userEvent.click(screen.getByRole("button", { name: /@api is running/ }));
  expect(openThread).toHaveBeenCalledWith({ environmentId, threadId: apiThreadId });

  await screen.rerender(chat(snapshot("room:live")));
  await expect.element(screen.getByTestId("room-live-status")).not.toBeInTheDocument();
  await expect.element(screen.getByTestId("room-chat-pending-requests")).not.toBeInTheDocument();
});

it("opens the run behind a message and only shows the action with the pointer or focus", async () => {
  const detail = snapshot("room:run", {
    entries: [
      {
        id: "entry",
        seq: 1,
        kind: "turn_summary",
        visibility: "room",
        fromSeatId: "seat:api",
        fromHandle: "api",
        toHandles: [],
        text: "Endpoints are ready",
        sourceThreadId: apiThreadId,
        sourceRunId: "run:7",
        runStatus: "completed",
        createdAt: "2026-12-23T01:00:00Z",
      },
    ] as never,
  });
  const openThread = vi.fn();
  const reply = vi.fn(() => true);
  await using screen = await render(
    <RoomGroupChatView
      onReply={reply}
      environmentId={environmentId}
      detail={detail}
      canOperate={false}
      onOpenThread={openThread}
    />,
  );
  const view = screen.getByRole("button", { name: "View process" });
  const opacity = () => getComputedStyle(view.element()).opacity;
  expect(opacity()).toBe("0");
  await userEvent.hover(screen.getByText("Endpoints are ready"));
  await expect.poll(opacity).toBe("1");
  await userEvent.click(view);
  expect(openThread).toHaveBeenCalledWith({ environmentId, threadId: apiThreadId }, "run:7");
  await screen.getByRole("button", { name: "Reply" }).click();
  expect(reply).toHaveBeenCalledWith({
    seatId: "seat:api",
    name: "api",
    quote: "Endpoints are ready",
  });
});

function Composer(props: {
  readonly unavailable?: boolean;
  readonly roomId: string;
  readonly groupChat?: boolean;
}) {
  const [prompt, setPrompt] = useState("");
  const seats = [seat("lead"), seat("api"), ...(props.unavailable ? [] : [seat("db")])];
  const recipient = useRoomRecipient({
    environmentId,
    room: {
      roomId: RoomId.make(props.roomId),
      leadSeatId: seats[0]!.seatId,
      paused: false,
      seats,
    },
    activeThreadId: leadThreadId,
    groupChat: props.groupChat ?? true,
    draftKey: props.roomId,
    draftTarget: { environmentId, threadId: ThreadId.make(props.roomId) },
    prompt,
  });
  return (
    <>
      <button
        type="button"
        onClick={() =>
          recipient.startReply({ seatId: RoomSeatId.make("seat:db"), name: "db", quote: "hello" })
        }
      >
        Reply to db
      </button>
      <button type="button" onClick={recipient.cancelReply}>
        Cancel reply
      </button>
      <output>{recipient.target?.threadId ?? "unavailable"}</output>
      <input
        aria-label="Message"
        value={prompt}
        onChange={(event) => setPrompt(event.target.value)}
      />
      <button
        type="button"
        onClick={() => {
          setPrompt("@db check this");
          recipient.select(RoomSeatId.make("seat:db"), "db");
        }}
      >
        Mention db
      </button>
      <button
        type="button"
        onClick={() => {
          const choice = recipient.beginSend();
          setPrompt("");
          choice.settle();
        }}
      >
        Send
      </button>
      <RoomRecipientSwitcher
        environmentId={environmentId}
        activeThreadId={leadThreadId}
        seats={seats}
        leadSeatId={seats[0]!.seatId}
        groupChat={props.groupChat ?? true}
        needsConfirmation={recipient.needsRecipient(prompt)}
        selectedSeatId={recipient.selectedSeatId}
        onSelectSeatId={(seatId) => recipient.select(seatId)}
      />
    </>
  );
}

it("keeps a restored direct recipient through edits until explicitly replaced", async () => {
  const roomId = "room:restored";
  const target = { environmentId, threadId: ThreadId.make(roomId) };
  const store = useComposerDraftStore.getState();
  store.setPrompt(target, "failed");
  expect(
    saveRoomSend(target, {
      roomId,
      seatId: RoomSeatId.make("seat:db"),
      id: "failed",
      version: "v1",
      text: "failed",
      payload: [],
    }),
  ).toBe(true);
  await using screen = await render(<Composer roomId="other" groupChat={false} />);
  await screen.rerender(<Composer key="back" roomId={roomId} groupChat={false} />);
  store.setPrompt(target, "updated");
  await screen.rerender(<Composer key="edited" roomId={roomId} groupChat={false} />);
  expect(screen.container.querySelector("output")?.textContent).toBe("thread:db");
  await screen.rerender(<Composer key="edited" roomId={roomId} groupChat={false} unavailable />);
  expect(screen.container.querySelector("output")?.textContent).toBe("unavailable");
  await screen.getByTestId("room-recipient-switcher").click();
  await page.getByRole("menuitem", { name: /api/i }).click();
  expect(screen.container.querySelector("output")?.textContent).toBe("thread:api");
  expect(store.getComposerDraft(target)?.roomSend).toBeUndefined();
});

it("routes replies directly, blocks a removed seat and restores the previous recipient on cancel", async () => {
  await using screen = await render(<Composer roomId="reply" />);
  await screen.getByRole("button", { name: "Mention db" }).click();
  await screen.getByRole("button", { name: "Send" }).click();
  await screen.getByTestId("room-recipient-switcher").click();
  await page.getByRole("menuitem", { name: /api/i }).click();
  await screen.getByRole("button", { name: "Reply to db" }).click();
  expect(screen.container.querySelector("output")?.textContent).toBe("thread:db");
  await screen.rerender(<Composer key="other" roomId="other" />);
  expect(screen.container.querySelector("output")?.textContent).toBe("thread:lead");
  await screen.rerender(<Composer key="back" roomId="reply" groupChat={false} />);
  expect(screen.container.querySelector("output")?.textContent).toBe("thread:db");
  await screen.rerender(<Composer roomId="reply" unavailable />);
  expect(screen.container.querySelector("output")?.textContent).toBe("unavailable");
  await screen.getByRole("button", { name: "Cancel reply" }).click();
  expect(screen.container.querySelector("output")?.textContent).toBe("thread:api");
});

it("keeps the recipient after sending, from the menu or a mention, and across a remount", async () => {
  const room = "room:sticky";
  const shown = () => page.getByTestId("room-recipient-switcher");
  {
    await using screen = await render(<Composer roomId={room} />);
    await expect.element(shown()).toHaveTextContent("lead");
    await userEvent.click(shown());
    await userEvent.click(page.getByRole("menuitem", { name: /@api/ }));
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    await expect.element(shown()).toHaveTextContent("To @api");

    // Another seat's handle that was only typed is a question, not a redirect.
    await userEvent.fill(screen.getByRole("textbox"), "@db look here");
    await expect.element(shown()).toHaveTextContent("Choose a recipient");

    await userEvent.click(screen.getByRole("button", { name: "Mention db" }));
    await expect.element(shown()).toHaveTextContent("To @db");
    await userEvent.fill(screen.getByRole("textbox"), "never mind");
    await expect.element(shown()).toHaveTextContent("To @api");
    await userEvent.click(screen.getByRole("button", { name: "Mention db" }));
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    await expect.element(shown()).toHaveTextContent("To @db");
  }
  await using _screen = await render(<Composer roomId={room} />);
  await expect.element(shown()).toHaveTextContent("To @db");
});

it("does not carry the group chat's recipient into the lead's own thread view", async () => {
  const room = "room:lead-view";
  {
    await using _screen = await render(<Composer roomId={room} />);
    await userEvent.click(page.getByTestId("room-recipient-switcher"));
    await userEvent.click(page.getByRole("menuitem", { name: /@api/ }));
  }
  await using _screen = await render(<Composer roomId={room} groupChat={false} />);
  await expect.element(page.getByTestId("room-recipient-switcher")).toHaveTextContent("lead");
});

it("opens the host board task for a running peer and keeps ten completed turns folded", async () => {
  const peer = EnvironmentId.make("env:linux");
  using _room = subscribeTo(
    snapshot("room:focus", {
      seats: [
        seat("lead"),
        seat("api", {
          state: "working",
          environmentId: peer,
          environmentLabel: "Linux",
          isRemote: true,
        }),
      ],
      entries: Array.from({ length: 10 }, (_, i) => ({
        id: "entry:" + i,
        seq: i + 1,
        kind: "turn_summary",
        visibility: "room",
        fromSeatId: "seat:api",
        fromHandle: "api",
        toHandles: [],
        text: "Delivery " + i,
        sourceThreadId: apiThreadId,
        sourceEnvironmentId: peer,
        sourceRunId: "run:" + i,
        runStatus: "completed",
        createdAt: "2026-12-23T01:00:00Z",
      })) as never,
    }),
  );
  const registry = AtomRegistry.make();
  const tasks = [
    {
      id: 96,
      title: "Check alpha",
      currentThreadId: apiThreadId,
      status: "doing",
      nextStep: "Send for review",
    },
    { id: 97, title: "Wrong project", currentThreadId: "other", status: "doing" },
  ];
  const board = Atom.make(AsyncResult.success({ tasks }));
  using _board = vi.spyOn(taskboardEnvironment, "snapshot").mockReturnValue(board as never);
  using read = vi.spyOn(roomsEnvironment.markOwnerRead, "run").mockReturnValue(succeed());
  await using screen = await render(
    <RegistryContext.Provider value={registry}>
      <div style={{ width: 285 }}>
        <RoomInboxCard environmentId={environmentId} threadId={leadThreadId} />
      </div>
    </RegistryContext.Provider>,
  );
  const navigate = vi.spyOn(screen.router!, "navigate").mockResolvedValue(undefined);
  const task = screen.getByRole("button", { name: /#96.*Check alpha/ });
  await expect.element(task).toBeVisible();
  await expect.element(screen.getByText(/Send for review/)).toBeVisible();
  await expect.element(screen.getByText(/Wrong project/)).not.toBeInTheDocument();
  await expect.element(screen.getByText(/Delivery 9/)).not.toBeInTheDocument();
  const panel = screen.getByRole("region", { name: "Project room inbox" }).element();
  expect(panel.scrollWidth).toBeLessThanOrEqual(panel.clientWidth);

  await userEvent.click(task);
  expect(navigate).toHaveBeenCalledWith(
    expect.objectContaining({ to: "/board", search: { env: environmentId, taskId: 96 } }),
  );
  await userEvent.click(screen.getByRole("button", { name: /Recent activity/ }));
  await expect.element(screen.getByText("Delivery 9")).toBeVisible();
  expect(screen.getByText(/Delivery /).elements()).toHaveLength(10);
  expect(read).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "Mark room summaries read" }));
  await expect.poll(() => read.mock.calls.length).toBe(1);
  expect(read.mock.calls[0]![1].input.seq).toBe(10);
  await act(() =>
    registry.set(
      board,
      AsyncResult.success({ tasks: tasks.map((t) => ({ ...t, status: "done" })) }),
    ),
  );
  await expect.element(task).not.toBeInTheDocument();
  await expect.element(screen.getByText(/Send for review/)).not.toBeInTheDocument();
});

it("uses a running step only for its reporting turn outside a room", async () => {
  using _room = subscribeTo(null);
  using shell = vi
    .spyOn(environmentThreadShells, "quietThreadShellAtom")
    .mockReturnValue(Atom.make({ runtime: { activeRunId: "run:2" } }) as never);
  using _outline = vi.spyOn(environmentThreadDetails, "threadOutlineAtom").mockReturnValue(
    Atom.make({
      projection: {
        runs: [{ id: "run:2", ordinal: 2, status: "running" }],
        subagents: [
          {
            taskboardTaskId: 96,
            taskboardEnvironmentId: environmentId,
            remoteChild: { label: "Linux", waitingForInput: true },
            status: "running",
            result: null,
            progress: "Verify alpha",
          },
          {
            taskboardTaskId: 96,
            taskboardEnvironmentId: "other",
            remoteChild: { label: "Other" },
            status: "running",
            result: null,
            progress: "Wrong board",
          },
        ],
        plans: [
          {
            kind: "todo_list",
            runId: "run:1",
            reportedByRunId: "run:2",
            status: "active",
            steps: [
              { text: "Prepare", status: "completed" },
              { text: "Inspect frames", status: "running" },
            ],
          },
        ],
      },
    }) as never,
  );
  const view = () => (
    <RoomInboxCard
      environmentId={environmentId}
      threadId={leadThreadId}
      sessionTasks={
        [{ id: 96, title: "Check PNG", status: "doing", currentThreadId: leadThreadId }] as never
      }
    />
  );
  await using screen = await render(view());
  await expect.element(screen.getByText("2/2")).toBeVisible();
  await expect.element(screen.getByText(/Linux.*Waiting for input.*Verify alpha/)).toBeVisible();
  await expect.element(screen.getByText(/Wrong board/)).not.toBeInTheDocument();
  await expect.element(screen.getByText(/Inspect frames/)).toBeVisible();
  shell.mockReturnValue(Atom.make({ runtime: { activeRunId: "run:3" } }) as never);
  await screen.rerender(view());
  await expect.element(screen.getByText(/Inspect frames/)).not.toBeInTheDocument();
});

it("surfaces waitingOnChildren and activeSubagents in header and collapsible live workspace", async () => {
  const leadWaiting = seat("lead", {
    state: "idle",
    waitingOnChildren: true,
    activeSubagentCount: 2,
    activeStepSummary: "Synthesizing results",
    activeStartedAt: "2026-12-23T06:00:00.000Z" as never,
    activeSubagents: [
      {
        id: "sub:1",
        parentId: null,
        title: "API Auditor",
        role: "app_owned",
        status: "running",
        stepSummary: "Reading routes",
        startedAt: "2026-12-23T06:00:05.000Z" as never,
        threadId: ThreadId.make("thread:sub-1"),
        environmentId,
        waitingForOwner: false,
        isRemote: true,
      },
      {
        id: "sub:2",
        parentId: "sub:1",
        title: "Schema Checker",
        role: "provider_native",
        status: "waiting",
        stepSummary: "Approval needed",
        startedAt: "2026-12-23T06:00:10.000Z" as never,
        threadId: null,
        environmentId,
        waitingForOwner: true,
        requestKind: "approval",
        isRemote: false,
      },
    ],
  });
  const detail = snapshot("room:tree", {
    seats: [leadWaiting, seat("api")],
  });
  using _room = subscribeTo(detail);
  const openThread = vi.fn();

  await using screen = await render(
    <>
      <RoomHeaderButton threadRef={threadRef} threadTitle="Launch plan" />
      <RoomGroupChatView
        environmentId={environmentId}
        detail={detail}
        canOperate
        onOpenThread={openThread}
      />
    </>,
  );

  // Header shows stop button and subagent count even when lead state is idle.
  await expect.element(screen.getByTestId("room-stop-all-button")).toBeVisible();
  await expect.element(screen.getByTestId("room-header-subagent-count")).toHaveTextContent("2");

  // Collapsible live workspace displays seat step, nested subagents, remote badge, and waiting state.
  const live = screen.getByTestId("room-live-status");
  await expect.element(live).toBeVisible();
  await expect.element(screen.getByText(/Synthesizing results/)).toBeVisible();
  await expect.element(screen.getByText("API Auditor")).toBeVisible();
  await expect.element(screen.getByText("Schema Checker")).toBeVisible();
  await expect.element(screen.getByText("Remote")).toBeVisible();
  await expect.element(screen.getByText("Needs approval")).toBeVisible();

  await userEvent.click(screen.getByText("API Auditor"));
  expect(openThread).toHaveBeenCalledWith({
    environmentId,
    threadId: ThreadId.make("thread:sub-1"),
  });

  await userEvent.click(screen.getByText("Schema Checker"));
  expect(openThread).toHaveBeenCalledWith({ environmentId, threadId: leadThreadId });

  // Collapses and expands cleanly.
  await userEvent.click(screen.getByTestId("room-live-status-toggle"));
  await expect.element(screen.getByText("API Auditor")).not.toBeInTheDocument();
  await userEvent.click(screen.getByTestId("room-live-status-toggle"));
  await expect.element(screen.getByText("API Auditor")).toBeVisible();

  // Auto-hides once all work finishes.
  await screen.rerender(
    <>
      <RoomHeaderButton threadRef={threadRef} threadTitle="Launch plan" />
      <RoomGroupChatView
        environmentId={environmentId}
        detail={snapshot("room:tree")}
        canOperate
        onOpenThread={openThread}
      />
    </>,
  );
  await expect.element(screen.getByTestId("room-live-status")).not.toBeInTheDocument();
});

it("streams lead reply live without duplication when finalized and renders milestones lightly", async () => {
  const lead = seat("lead", {
    state: "working",
    activeRunId: "run:live" as never,
    activeMessageId: "msg:live" as never,
  });
  const milestone = {
    seq: 1,
    id: "room-milestone:dispatch-1",
    roomId: RoomId.make("room:stream"),
    kind: "system",
    fromSeatId: lead.seatId,
    fromHandle: "lead",
    toHandles: [],
    wokenHandles: [],
    proposedWakeHandles: [],
    proposalApprovedAt: null,
    visibility: "room",
    sourceThreadId: leadThreadId,
    sourceRunId: "run:live",
    runStatus: null,
    text: "Dispatched @api to verify endpoints",
    createdAt: "2026-12-23T06:00:00.000Z",
  };
  const streamingMessage = {
    id: "msg:live" as never,
    threadId: leadThreadId,
    runId: "run:live" as never,
    role: "assistant" as const,
    streaming: true,
    text: "Drafting **progress update**",
  };
  const chat = (detail: ProjectRoomSnapshot, messages: ReadonlyArray<typeof streamingMessage>) => (
    <RoomGroupChatView
      environmentId={environmentId}
      detail={detail}
      messages={messages}
      canOperate
      onOpenThread={() => {}}
    />
  );

  await using screen = await render(
    chat(snapshot("room:stream", { seats: [lead], entries: [milestone] as never, latestSeq: 1 }), [
      streamingMessage,
    ]),
  );

  // Milestone renders as a compact capsule without reply button.
  const milestoneEl = screen.getByTestId("room-chat-milestone");
  await expect.element(milestoneEl).toBeVisible();
  expect(milestoneEl.element().textContent).toContain("Dispatched @api to verify endpoints");
  expect(milestoneEl.element().querySelector('button[aria-label="Reply"]')).toBeNull();

  // Streaming bubble shows live markdown while in flight.
  const streamEl = screen.getByTestId("room-chat-streaming-reply");
  await expect.element(streamEl).toBeVisible();
  expect(streamEl.element().textContent).toContain("progress update");

  // Once the formal turn_summary lands, the streaming bubble disappears with zero duplicate.
  const summaryEntry = {
    ...milestone,
    seq: 2,
    id: "entry:final-1",
    kind: "turn_summary",
    runStatus: "completed",
    text: "Progress update complete.",
  };
  await screen.rerender(
    chat(
      snapshot("room:stream", {
        seats: [seat("lead", { state: "idle" })],
        entries: [milestone, summaryEntry] as never,
        latestSeq: 2,
      }),
      [{ ...streamingMessage, streaming: false }],
    ),
  );
  await expect.element(screen.getByTestId("room-chat-streaming-reply")).not.toBeInTheDocument();
  expect(screen.getByTestId("room-chat-member-bubble").elements()).toHaveLength(1);
});

it("highlights the seat matching leadSeatId in RoomRecipientSwitcher even if role is seat", async () => {
  const customLeadId = RoomSeatId.make("seat:api");
  const customSeats = [
    seat("lead", { role: "seat" }),
    seat("api", { role: "seat", seatId: customLeadId }),
  ];
  await using _screen = await render(
    <RoomRecipientSwitcher
      environmentId={environmentId}
      activeThreadId={leadThreadId}
      seats={customSeats}
      leadSeatId={customLeadId}
      groupChat
      selectedSeatId={null}
      onSelectSeatId={() => {}}
    />,
  );
  await userEvent.click(page.getByTestId("room-recipient-switcher"));
  const apiItem = page.getByRole("menuitem", { name: /@api/ });
  await expect.element(apiItem.getByTestId("room-lead-badge")).toBeVisible();
});
