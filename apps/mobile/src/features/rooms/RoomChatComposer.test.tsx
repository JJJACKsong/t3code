// oxlint-disable t3code/no-mock-soup-in-tests -- Node cannot load the native editor; drafts, attachments and the send lock run for real.
import { RegistryContext } from "@effect/atom-react";
import { projectRoomTimeline, roomChatKey } from "@t3tools/client-runtime/room-inbox";
import {
  EnvironmentId,
  IsoDateTime,
  ProjectId,
  RunId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { emptyTaskboardLinkSummary } from "@t3tools/contracts/taskboard";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  RoomEntryId,
  RoomHandle,
  RoomId,
  RoomSeatId,
  type ProjectRoomSeatView,
  type ProjectRoomSnapshot,
} from "@t3tools/contracts/room";
import { act, useEffect, useImperativeHandle, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import type { ComposerEditorProps } from "../../native/T3ComposerEditor.types";

const native = vi.hoisted(() => ({
  mounts: 0,
  props: null as ComposerEditorProps | null,
  flush: async () => true,
}));
const convertImages = vi.hoisted(() => vi.fn());
const createText = vi.hoisted(() => vi.fn());
const send = vi.hoisted(() => vi.fn());

vi.mock("../../native/T3ComposerEditor", () => ({
  ComposerEditor: (props: ComposerEditorProps) => {
    native.props = props;
    useState(() => (native.mounts += 1));
    useImperativeHandle(props.ref, () => ({
      focus: () => {},
      blur: () => {},
      setSelection: () => {},
      flushPendingInput: () => native.flush(),
    }));
    return null;
  },
}));
const slot = vi.hoisted(
  () =>
    ({ children }: { children?: ReactNode }) =>
      children,
);
vi.mock("react-native", () => ({
  Keyboard: { dismiss: () => {} },
  Pressable: ({ onPress, children }: { onPress?: () => void; children?: ReactNode }) => (
    <button data-pressable onClick={onPress}>
      {children}
    </button>
  ),
  ScrollView: slot,
  View: slot,
  Platform: { OS: "ios" },
}));
vi.mock("expo-clipboard", () => ({ setStringAsync: vi.fn() }));
vi.mock("expo-image-picker", () => ({ launchImageLibraryAsync: vi.fn() }));
vi.mock("expo-file-system", () => ({
  Directory: class {
    create() {}
  },
  File: class {
    static saved = JSON.stringify({ schemaVersion: 1, drafts: {} });
    exists = true;
    create() {}
    moveSync() {}
    async text() {
      return (this.constructor as unknown as { saved: string }).saved;
    }
    write(value: string) {
      (this.constructor as unknown as { saved: string }).saved = value;
    }
  },
  FileMode: {},
  Paths: { document: { uri: "file:///documents" } },
}));
vi.mock("@react-navigation/native", () => ({ useNavigation: () => ({ navigate: vi.fn() }) }));
const confirm = vi.hoisted(() => vi.fn());
vi.mock("../../components/ui/Dialog", () => ({ alert: vi.fn(), confirm }));
vi.mock("../../components/phone/PhoneRow", () => ({ ProgressWave: () => null }));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../threads/use-visible-second-clock", () => ({ useVisibleSecondClock: () => 0 }));
vi.mock("../../state/threads", async () => {
  const Atom = await import("effect/reactivity/Atom");
  const thread = Atom.make((get) => {
    stream.mounted++;
    get.addFinalizer(() => stream.mounted--);
    return {
      projection: {
        messages: [
          {
            threadId: "lead",
            runId: "run",
            role: "assistant",
            streaming: true,
            text: "In progress",
          },
        ],
      },
    };
  }).pipe(Atom.setIdleTTL(0));
  return { environmentThreadDetails: { threadAtom: () => thread } };
});
const stream = vi.hoisted(() => ({ mounted: 0 }));
vi.mock("../../components/ui/AppText", () => ({ AppText: slot }));
vi.mock("../../components/ui/Sheet", () => ({ Sheet: slot }));
vi.mock("../../components/ui/VideoPreviewModal", () => ({ VideoPreviewModal: () => null }));
vi.mock("../../components/ui/Button", () => ({
  Button: (props: { label: string; disabled?: boolean; onPress: () => void }) => (
    <button disabled={props.disabled} onClick={props.onPress}>
      {props.label}
    </button>
  ),
}));
vi.mock("../../components/ComposerAttachmentStrip", () => ({
  ComposerAttachmentStrip: () => null,
}));
vi.mock("../../components/ComposerSurface", () => ({
  useComposerTextStyle: (text: object) => text,
}));
vi.mock("../threads/ComposerAttachmentButton", () => ({ ComposerAttachmentButton: () => null }));
vi.mock("../settings/appearance/useScaledTextRole", () => ({
  useComposerTextRole: () => ({ fontSize: 16, lineHeight: 24 }),
}));
vi.mock("./RoomSeats", () => ({
  SeatIdentity: () => null,
  useAddSeat: (props: { close: () => void }) => {
    addSeatClose.current = props.close;
    return {
      query: "",
      search: () => {},
      rows: [],
      showMore: null,
      disabled: false,
      choose: () => {},
    };
  },
  useSeatWords: () => ({ status: () => "", place: () => "" }),
}));
const stopAll = vi.hoisted(() => vi.fn());
const handOff = vi.hoisted(() => vi.fn(async () => true));
const roomActionsMounts = vi.hoisted(() => ({ count: 0 }));
const addSeatClose = vi.hoisted(() => ({ current: undefined as undefined | (() => void) }));
const summaryCards = vi.hoisted((): Array<object> => []);
vi.mock("./useRoomActions", () => ({
  useRoomActions: () => {
    useState(() => (roomActionsMounts.count += 1));
    return { busy: false, isPaused: false, summaryCards, stopAll, handOff };
  },
}));
vi.mock("../../native/SelectableMarkdownText", () => ({
  SelectableMarkdownText: (props: { markdown: string }) => <article>{props.markdown}</article>,
}));
vi.mock("../files/FileMarkdownPreview", () => ({ useMarkdownPreviewStyles: () => ({}) }));
vi.mock("./RoomInboxSheet", () => ({ formatEntryKindLabel: () => "" }));
vi.mock("../../components/phone/BoxFooting", () => ({ MESSAGE_BOX_RADIUS: 30 }));
const sheetControl = vi.hoisted(() => ({
  onClosed: undefined as undefined | (() => void),
  onBack: undefined as undefined | (() => void),
  lastEntering: undefined as unknown,
  reduceMotion: false,
  immediateClose: false,
}));
vi.mock("react-native-reanimated", () => ({
  default: {
    View: (props: { entering?: unknown; children?: ReactNode }) => {
      sheetControl.lastEntering = props.entering;
      return props.children;
    },
  },
}));
vi.mock("../../components/phone/motion", () => ({
  slideIn: (direction: 1 | -1) => ({ direction }),
  useEntering: (entering?: unknown) => (sheetControl.reduceMotion ? undefined : entering),
}));
vi.mock("../../components/phone/PhoneSheetWindow", () => ({
  PhoneSheetWindow: (props: {
    open: boolean;
    children?: ReactNode;
    onClosed?: () => void;
    onBack?: () => void;
  }) => {
    sheetControl.onClosed = props.onClosed;
    sheetControl.onBack = props.onBack;
    // Matches PhoneSheet's passive useEffect closing synchronously under reduceMotion (via useEffectEvent).
    useEffect(() => {
      if (!props.open && sheetControl.immediateClose) {
        sheetControl.onClosed?.();
      }
    }, [props.open]);
    return props.children;
  },
}));
vi.mock("../../components/phone/PhoneButton", () => ({ PhoneButton: () => null }));
vi.mock("../../components/phone/PhoneText", () => ({ PhoneText: slot }));
vi.mock("../../components/phone/PhoneTextArea", () => ({
  PhoneTextArea: (props: { value: string; onChangeText: (text: string) => void }) => (
    <textarea value={props.value} onChange={(event) => props.onChangeText(event.target.value)} />
  ),
}));
vi.mock("../../components/phone/SheetAction", () => ({
  SheetAction: (props: { label: string; disabled?: boolean; onPress: () => void }) => (
    <button disabled={props.disabled} onClick={props.onPress}>
      {props.label}
    </button>
  ),
  SheetTitle: slot,
}));
vi.mock("../../components/ui/SearchField", () => ({ SearchField: () => null }));
vi.mock("../../components/phone/SheetList", () => ({
  SheetScroll: slot,
  SheetList: (props: {
    rows: ReadonlyArray<{ key: string; title: string; disabled?: boolean; onPress: () => void }>;
  }) =>
    props.rows.map((row) => (
      <button key={row.key} disabled={row.disabled} onClick={row.onPress}>
        {row.title}
      </button>
    )),
}));
vi.mock("./phone/RoomComposerParts", () => ({
  MessageSheet: () => null,
  RecipientSheet: () => null,
  RoomComposerLine: (props: { recipient: string }) => <output>{props.recipient}</output>,
  MentionChips: (props: {
    seats: ReadonlyArray<ProjectRoomSeatView>;
    onChoose: (seat: ProjectRoomSeatView) => void;
  }) =>
    props.seats.map((seat) => (
      <button key={seat.seatId} onClick={() => props.onChoose(seat)}>
        {`@${seat.name}`}
      </button>
    )),
  RoomReplyLine: () => null,
}));
vi.mock("../../components/phone/phoneTheme", () => ({ usePhoneColors: () => ({}) }));
vi.mock("../../components/phone/PhoneComposerAction", () => ({
  PhoneComposerAction: (props: {
    accessibilityLabel: string;
    disabled?: boolean;
    onPress: () => void;
  }) => (
    <button disabled={props.disabled} onClick={props.onPress}>
      {props.accessibilityLabel}
    </button>
  ),
}));
const fold = vi.hoisted(() => ({ phone: false }));
vi.mock("../layout/useAndroidPhone", () => ({ useAndroidPhone: () => fold.phone }));
vi.mock("../../lib/composerImages", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/composerImages")>()),
  convertPastedImagesToAttachments: convertImages,
  createPastedTextComposerAttachment: createText,
}));
vi.mock("../../lib/uuid", () => ({ uuidv4: () => "uuid" }));
vi.mock("../../lib/attachmentUpload", () => ({ releasePendingAttachmentUploads: vi.fn() }));
vi.mock("../sharing/incoming-share-storage", () => ({ loadIncomingShareDrafts: async () => [] }));
vi.mock("../../state/assets", () => ({ assetEnvironment: {} }));
vi.mock("../../state/attachments", () => ({ attachmentEnvironment: {} }));
vi.mock("../../state/session", () => ({ environmentSession: {} }));
vi.mock("../../state/preferences", async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    mobilePreferencesAtom: Atom.make({ _tag: "Initial" }),
    loadResizeImageAttachments: async () => false,
  };
});
vi.mock("../../state/server", async () => {
  const { Atom } = await import("effect/reactivity");
  const environment = { capabilities: { fileAttachments: { maxUploadBytes: 50_000_000 } } };
  return { environmentServerConfigsAtom: Atom.make(new Map([["env", { environment }]])) };
});
const taskboardSnapshots = vi.hoisted(() => new Map<string, unknown>());
vi.mock("../../state/taskboard", async () => {
  const { AsyncResult, Atom } = await import("effect/reactivity");
  return {
    taskboardEnvironment: {
      snapshot: (environmentId: string) =>
        Atom.make(taskboardSnapshots.get(environmentId) ?? AsyncResult.initial()),
    },
  };
});
vi.mock("../../state/rooms", async () => {
  const { Atom } = await import("effect/reactivity");
  const permissionAtom = () => Atom.make(true);
  return { roomsEnvironment: { sendSeat: {}, addSeat: { permissionAtom } } };
});
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => send }));
vi.mock("@t3tools/client-runtime/state/runtime", () => ({
  createEnvironmentRpcCommand: () => Symbol("rpc-command"),
  squashAtomCommandFailure: (result: { readonly error: unknown }) => result.error,
}));

import { appAtomRegistry } from "../../state/atom-registry";
import type { DraftComposerFileAttachment } from "../../lib/composerImages";
import {
  appendComposerDraftAttachments,
  clearComposerDraftContent,
  getComposerDraftSnapshot,
  setComposerDraftAttachmentUpload,
  setComposerDraftText,
  setRoomSelection,
  waitForComposerDraftsLoaded,
} from "../../state/use-composer-drafts";
import { RoomMoreSheet } from "./phone/RoomMoreSheet";
import { RoomLiveBar, RoomLiveFooter, RoomTimelineNode } from "./RoomLive";
import { roomActivity } from "./roomActivity";
import { RoomChatComposer } from "./RoomChatComposer";

const host = EnvironmentId.make("env");
const roomId = RoomId.make("room");
const now = IsoDateTime.make("2026-12-22T01:00:00.000Z");
const lead: ProjectRoomSeatView = {
  seatId: RoomSeatId.make("lead"),
  roomId,
  handle: RoomHandle.make("lead"),
  name: "lead",
  responsibility: "",
  role: "lead",
  targetProjectId: ProjectId.make("project"),
  environmentId: host,
  threadId: ThreadId.make("lead"),
  workspaceMode: "worktree",
  letCook: true,
  lastSeenSeq: 0,
  directoryVersionSeen: 1,
  createdAt: now,
  threadTitle: "Lead",
  projectTitle: "repo",
  modelSelection: null,
  state: "idle",
  activeRunSummary: null,
  unreadCount: 0,
  worktreePath: null,
  branch: "main",
  latestTurnSummary: null,
  pendingRequestCount: 0,
};
const detail: ProjectRoomSnapshot = {
  room: {
    id: roomId,
    projectId: ProjectId.make("project"),
    title: "Room",
    leadSeatId: lead.seatId,
    leadThreadId: lead.threadId,
    directoryVersion: 1,
    ownerLastReadSeq: 0,
    whiteboard: "",
    rules: "",
    wakePolicy: "bench_only",
    hopBudgetPerHumanTurn: 2,
    hopsUsedSinceHuman: 0,
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
  },
  seats: [lead],
  entries: [],
  pendingRequests: [],
  latestSeq: 0,
  ownerUnreadCount: 0,
  leadUnreadCount: 0,
};
const key = roomChatKey(host, roomId);

async function renderComposer(room = detail) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  await waitForComposerDraftsLoaded();
  native.flush = async () => true;
  send.mockReset();
  const container = document.createElement("div");
  const root = createRoot(container);
  const draw = () =>
    act(async () =>
      root.render(
        <RegistryContext.Provider value={appAtomRegistry}>
          <RoomChatComposer
            preview={() => {}}
            host={host}
            detail={room}
            enabled
            picker={false}
            setPicker={() => {}}
            item={null}
            dismiss={() => {}}
            process={() => {}}
            outgoing={() => {}}
          />
        </RegistryContext.Provider>,
      ),
    );
  await draw();
  return {
    draw,
    sendButton: () => container.querySelector<HTMLButtonElement>("button:not([data-pressable])")!,
    button: (label: string) =>
      [...container.querySelectorAll("button")].find((item) => item.textContent === label),
    recipient: () => container.querySelector("output")!.textContent,
    [Symbol.asyncDispose]: async () => act(() => root.unmount()),
  };
}

it("attaches pasted images and long text, and takes no paste while sending", async () => {
  await using screen = await renderComposer();
  const image = {
    type: "image",
    id: "image",
    name: "photo.png",
    mimeType: "image/png",
    sizeBytes: 3,
    fileUri: "file:///photo.png",
    previewUri: "file:///photo.png",
  };
  const text = {
    type: "file",
    id: "text",
    name: "pasted-text.txt",
    mimeType: "text/plain",
    sizeBytes: 40_000,
    fileUri: "file:///pasted-text.txt",
  };
  const imported = Promise.withResolvers<object>();
  convertImages.mockReturnValueOnce(imported.promise);
  createText.mockResolvedValueOnce(text);

  await act(async () => native.props!.onChangeText("look"));
  await act(async () => native.props!.onPasteImages!(["file:///clipboard.png"]));
  expect(screen.sendButton().disabled).toBe(true);
  // A hardware Return is not stopped by the disabled button.
  await act(async () => native.props!.onSubmit!(false));
  await act(async () => imported.resolve({ attachments: [image], error: null }));
  await act(async () =>
    native.props!.onPasteText!({
      value: "look",
      text: "x".repeat(40_000),
      eventCount: 1,
      selection: { start: 4, end: 4 },
    }),
  );
  expect(getComposerDraftSnapshot(key)).toMatchObject({
    text: "look",
    attachments: [{ id: "image" }, { id: "text" }],
  });
  expect(send).not.toHaveBeenCalled();

  await act(async () => {
    for (const attachment of getComposerDraftSnapshot(key).attachments)
      setComposerDraftAttachmentUpload(key, {
        ...attachment,
        uploadedAttachmentId: `uploaded-${attachment.id}`,
        uploadEnvironmentId: host,
      });
  });
  const delivery = Promise.withResolvers<object>();
  send.mockReturnValueOnce(delivery.promise);
  await act(async () => screen.sendButton().click());
  expect(send.mock.calls[0]![0].input).toMatchObject({
    text: "look",
    attachments: [{ id: "uploaded-image" }, { id: "uploaded-text" }],
  });
  expect(native.props!.readOnly).toBe(true);
  await act(async () => {
    native.props!.onPasteImages!(["file:///late.png"]);
    native.props!.onPasteText!({
      value: "look",
      text: "late",
      eventCount: 2,
      selection: { start: 4, end: 4 },
    });
    native.props!.onChangeText("look late");
  });
  expect(convertImages).toHaveBeenCalledOnce();
  expect(createText).toHaveBeenCalledOnce();
  expect(getComposerDraftSnapshot(key).text).toBe("look");

  // iOS drops late edits of the sent text, and an unfinished composition, by this generation.
  const generation = native.props!.readResetGeneration!();
  await act(async () => delivery.resolve({ _tag: "Success", value: { delivered: true } }));
  expect(getComposerDraftSnapshot(key)).toMatchObject({ text: "", attachments: [] });
  expect(native.props!.readResetGeneration!()).toBeGreaterThan(generation);
  expect(native.props!.readOnly).toBe(false);
});

it("sends the text an input method commits as Send is tapped", async () => {
  await using screen = await renderComposer();
  await act(async () => setComposerDraftText(key, "ni"));
  native.flush = async () => {
    native.props!.onChangeText("你好");
    return true;
  };
  send.mockResolvedValueOnce({ _tag: "Success", value: { delivered: true } });
  await act(async () => screen.sendButton().click());
  expect(send.mock.calls[0]![0].input.text).toBe("你好");
  expect(getComposerDraftSnapshot(key).text).toBe("");
});

it("keeps the message box when the phone unfolds, and sends from either side", async () => {
  fold.phone = true;
  await using screen = await renderComposer();
  const { mounts } = native;
  await act(async () => native.props!.onChangeText("half a message"));
  fold.phone = false;
  await screen.draw();
  expect(native.mounts).toBe(mounts);
  fold.phone = true;
  await screen.draw();
  send.mockResolvedValueOnce({ _tag: "Success", value: { delivered: true } });
  await act(async () => screen.sendButton().click());
  fold.phone = false;
  expect(native.mounts).toBe(mounts);
  expect(send.mock.calls[0]![0].input.text).toBe("half a message");
});

const uploaded = (id: string): DraftComposerFileAttachment => ({
  type: "file",
  id,
  name: `${id}.txt`,
  mimeType: "text/plain",
  sizeBytes: 3,
  fileUri: `file:///${id}.txt`,
  uploadedAttachmentId: `uploaded-${id}`,
  uploadEnvironmentId: host,
});

it.each(["image", "text"])(
  "keeps the draft unsent when Return is pressed during an over-limit %s paste",
  async (kind) => {
    await using _screen = await renderComposer();
    const full = Array.from({ length: 8 }, (_, index) => uploaded(`file-${index}`));
    await act(async () => {
      setComposerDraftText(key, "look");
      appendComposerDraftAttachments(key, full);
    });
    const imported = Promise.withResolvers<void>();
    convertImages.mockImplementationOnce(async () => {
      await imported.promise;
      return { attachments: [uploaded("extra")], error: null };
    });
    createText.mockImplementationOnce(async () => {
      await imported.promise;
      return uploaded("extra");
    });
    await act(async () => {
      if (kind === "image") native.props!.onPasteImages!(["file:///clipboard.png"]);
      else
        native.props!.onPasteText!({
          value: "look",
          text: "x".repeat(40_000),
          eventCount: 1,
          selection: { start: 4, end: 4 },
        });
    });
    await act(async () => native.props!.onSubmit!(false));
    await act(async () => imported.resolve());
    expect(send).not.toHaveBeenCalled();
    expect(getComposerDraftSnapshot(key)).toMatchObject({ text: "look", attachments: full });
    await act(async () => clearComposerDraftContent(key));
    convertImages.mockReset();
    createText.mockReset();
  },
);

it("sends once with the pasted attachment when Return is pressed during a paste", async () => {
  await using _screen = await renderComposer();
  await act(async () => setComposerDraftText(key, "look"));
  const imported = Promise.withResolvers<object>();
  convertImages.mockReturnValueOnce(imported.promise);
  send.mockResolvedValueOnce({ _tag: "Success", value: { delivered: true } });
  await act(async () => native.props!.onPasteImages!(["file:///clipboard.png"]));
  await act(async () => native.props!.onSubmit!(false));
  expect(send).not.toHaveBeenCalled();
  await act(async () => imported.resolve({ attachments: [uploaded("pasted")], error: null }));
  expect(send).toHaveBeenCalledOnce();
  expect(send.mock.calls[0]![0].input).toMatchObject({
    text: "look",
    attachments: [{ id: "uploaded-pasted" }],
  });
});

const beta: ProjectRoomSeatView = {
  ...lead,
  seatId: RoomSeatId.make("beta"),
  handle: RoomHandle.make("beta"),
  name: "Beta",
  role: "seat",
  threadId: ThreadId.make("beta"),
};

it("says who gets the message whatever happens, and lets a picked name change that", async () => {
  fold.phone = true;
  await using screen = await renderComposer({
    ...detail,
    seats: [lead, { ...beta, state: "working" }],
  });
  const type = (text: string) =>
    act(async () => {
      native.props!.onChangeText(text);
      native.props!.onSelectionChange!({ start: text.length, end: text.length });
    });
  expect(screen.recipient()).toBe("Group lead");
  await type("@be");
  expect(screen.recipient()).toBe("Group lead");
  await act(async () => screen.button("@Beta")!.click());
  expect(screen.recipient()).toBe("Beta");
  expect(getComposerDraftSnapshot(key).text).toBe("@beta ");
  await type("@beta tell @lead ");
  expect(screen.recipient()).toBe("Beta");
  send.mockResolvedValueOnce({ _tag: "Success", value: { delivered: true } });
  await act(async () => screen.button("Send")!.click());
  fold.phone = false;
  expect(send.mock.calls[0]![0].input).toMatchObject({ seatId: "beta", text: "@beta tell @lead" });
});

it("takes the quoted message along to a member picked by name", async () => {
  fold.phone = true;
  await using screen = await renderComposer({ ...detail, seats: [lead, beta] });
  const at = { environmentId: host, threadId: lead.threadId, seatId: lead.seatId };
  await act(async () =>
    setRoomSelection(key, { reply: { ...at, name: "lead", quote: "The build is red" } }),
  );
  await act(async () => {
    native.props!.onChangeText("@be");
    native.props!.onSelectionChange!({ start: 3, end: 3 });
  });
  await act(async () => screen.button("@Beta")!.click());
  expect(screen.recipient()).toBe("Beta");
  send.mockResolvedValueOnce({ _tag: "Success", value: { delivered: true } });
  await act(async () => screen.button("Send")!.click());
  fold.phone = false;
  expect(send.mock.calls[0]![0].input).toMatchObject({
    seatId: "beta",
    text: "> lead: The build is red\n\n@beta",
  });
});

/** Everything a room offers, with a way to press its rows. */
async function openRoomMore(
  seats: ReadonlyArray<ProjectRoomSeatView>,
  options?: {
    readonly pendingRequests?: ProjectRoomSnapshot["pendingRequests"];
    readonly handoff?: {
      seat: ProjectRoomSeatView;
      mode: "handoff" | "clean";
      note: string;
    } | null;
    readonly onHandoff?: (
      draft: { seat: ProjectRoomSeatView; mode: "handoff" | "clean"; note: string } | null,
    ) => void;
    readonly onClose?: () => void;
    readonly onOpenThread?: (thread: { environmentId: EnvironmentId; threadId: ThreadId }) => void;
    readonly onShowWaiting?: () => void;
  },
) {
  sheetControl.onClosed = undefined;
  sheetControl.onBack = undefined;
  sheetControl.lastEntering = undefined;
  const container = document.createElement("div");
  const root = createRoot(container);
  let state = {
    open: true,
    focused: true,
    handoff: options?.handoff ?? null,
  };
  const draw = () =>
    act(async () =>
      root.render(
        <RegistryContext.Provider value={appAtomRegistry}>
          <RoomMoreSheet
            open={state.open}
            focused={state.focused}
            handoff={state.handoff}
            onHandoff={(draft) => {
              state = { ...state, handoff: draft };
              options?.onHandoff?.(draft);
            }}
            environmentId={host}
            detail={{ ...detail, seats, pendingRequests: options?.pendingRequests ?? [] }}
            archivedRoom={null}
            blocked={false}
            onClose={() => {
              state = { ...state, open: false };
              options?.onClose?.();
            }}
            onOpenThread={options?.onOpenThread ?? (() => {})}
            onShowWaiting={options?.onShowWaiting ?? (() => {})}
          />
        </RegistryContext.Provider>,
      ),
    );
  await draw();
  return {
    container,
    draw,
    setOpen: async (open: boolean) => {
      state = { ...state, open };
      await draw();
    },
    setFocused: async (focused: boolean) => {
      state = { ...state, focused };
      await draw();
    },
    finishClose: () => act(async () => sheetControl.onClosed?.()),
    pressBack: () => act(async () => sheetControl.onBack?.()),
    press: (title: string) =>
      act(async () =>
        [...container.querySelectorAll("button")]
          .find((item) => item.textContent === title)!
          .click(),
      ),
    close: () => act(async () => root.unmount()),
  };
}

it("can stop a room where everyone waits for the user, and says what that does", async () => {
  const more = await openRoomMore([
    { ...lead, state: "waiting_owner" as const, pendingRequestCount: 1 },
  ]);
  await more.press("Stop all work");
  expect(stopAll).not.toHaveBeenCalled();
  const [asked] = confirm.mock.lastCall!;
  expect(asked.message).toMatch(/queued for them is dropped.*takes a break/);
  asked.onConfirm();
  expect(stopAll).toHaveBeenCalledOnce();
  await more.close();
});

it("lists what members said without its markdown, and formats the whole of it", async () => {
  const text = "## Build\n\nThe **tests** pass. More below.";
  summaryCards.push({ id: "said", seq: 1, kind: "turn_summary", fromHandle: "lead", text });
  const more = await openRoomMore([lead]);
  await more.press("Updates & alerts");
  await more.press("The tests pass");
  expect(more.container.querySelector("article")?.textContent).toBe(text);
  await more.close();
  summaryCards.length = 0;
});

it("defers waiting jump and thread open until onClosed, and drops stale callbacks on reopen or blur", async () => {
  const onClose = vi.fn();
  const onOpenThread = vi.fn();
  const onShowWaiting = vi.fn();
  const waiting = [
    {
      ...lead,
      kind: "approval" as const,
      requestId: "req-1",
      title: "Run tests?",
    },
  ];
  const more = await openRoomMore([lead], {
    pendingRequests: waiting,
    onClose,
    onOpenThread,
    onShowWaiting,
  });

  // Waiting jump waits for onClosed.
  await more.press("Waiting for me");
  await more.draw();
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(onShowWaiting).not.toHaveBeenCalled();
  await more.finishClose();
  expect(onShowWaiting).toHaveBeenCalledTimes(1);

  // Interrupted reopen cancels a pending thread open.
  await more.setOpen(true);
  await more.press("The lead's own chat");
  await more.draw();
  expect(onOpenThread).not.toHaveBeenCalled();
  await more.setOpen(true);
  await more.finishClose();
  expect(onOpenThread).not.toHaveBeenCalled();

  // Losing focus cancels a pending thread open.
  await more.press("The lead's own chat");
  await more.draw();
  await more.setFocused(false);
  await more.finishClose();
  expect(onOpenThread).not.toHaveBeenCalled();

  // Normal close while focused fires onOpenThread once onClosed runs.
  await more.setOpen(true);
  await more.setFocused(true);
  await more.press("The lead's own chat");
  await more.draw();
  expect(onOpenThread).not.toHaveBeenCalled();
  await more.finishClose();
  expect(onOpenThread).toHaveBeenCalledExactlyOnceWith(lead);
  await more.close();
});

it("keeps handoff draft until onClosed, preserves useRoomActions, and ignores stale completion after re-entering the same seat", async () => {
  const onHandoff = vi.fn();
  const onClose = vi.fn();
  let resolveHandOff = (_ok: boolean) => {};
  handOff.mockReset();
  handOff.mockImplementationOnce(() => new Promise((resolve) => (resolveHandOff = resolve)));
  roomActionsMounts.count = 0;

  const more = await openRoomMore([lead], {
    handoff: { seat: lead, mode: "clean", note: "Keep this note" },
    onHandoff,
    onClose,
  });
  expect(roomActionsMounts.count).toBe(1);
  await more.press("Confirm handoff");
  // Back out and re-enter the same member's handoff page before the first call completes.
  await more.pressBack();
  await more.press("Hand off to a fresh context");
  expect(roomActionsMounts.count).toBe(1);
  onHandoff.mockClear();
  await act(async () => resolveHandOff(true));
  expect(onClose).not.toHaveBeenCalled();

  // Normal completion closes without clearing draft early, then clears in onClosed.
  handOff.mockResolvedValueOnce(true);
  onHandoff.mockClear();
  await more.press("Confirm handoff");
  await more.draw();
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(onHandoff).not.toHaveBeenCalled();
  await more.finishClose();
  expect(onHandoff).toHaveBeenLastCalledWith(null);
  await more.close();
});

it("fires deferred jump and thread navigation when reduceMotion closes synchronously inside child useEffect", async () => {
  sheetControl.reduceMotion = true;
  sheetControl.immediateClose = true;
  const onShowWaiting = vi.fn();
  const onOpenThread = vi.fn();
  const waiting = [{ ...lead, kind: "approval" as const, requestId: "req-rm", title: "Run?" }];
  const more = await openRoomMore([lead], {
    pendingRequests: waiting,
    onShowWaiting,
    onOpenThread,
  });

  await more.press("Waiting for me");
  await more.draw();
  expect(onShowWaiting).toHaveBeenCalledTimes(1);

  await more.setOpen(true);
  await more.press("The lead's own chat");
  await more.draw();
  expect(onOpenThread).toHaveBeenCalledExactlyOnceWith(lead);
  await more.close();
  sheetControl.reduceMotion = false;
  sheetControl.immediateClose = false;
});

it("ignores stale AddMember close callbacks after navigating to another sub-page", async () => {
  const more = await openRoomMore([lead]);
  await more.press("Add a member");
  const staleClose = addSeatClose.current!;
  await more.pressBack();
  await more.press("Whiteboard");
  expect(more.container.textContent).toContain("Whiteboard");
  act(() => staleClose());
  expect(more.container.textContent).toContain("Whiteboard");
  expect(more.container.textContent).not.toContain("Group lead");
  await more.close();
});

it("slides sub-pages directionally and disables slide when reduceMotion is enabled", async () => {
  sheetControl.reduceMotion = false;
  const more = await openRoomMore([lead]);
  expect(sheetControl.lastEntering).toBeUndefined();
  await more.press("Members");
  expect(sheetControl.lastEntering).toEqual({ direction: 1 });
  await more.pressBack();
  expect(sheetControl.lastEntering).toEqual({ direction: -1 });
  await more.close();

  sheetControl.reduceMotion = true;
  const reduced = await openRoomMore([lead]);
  await reduced.press("Members");
  expect(sheetControl.lastEntering).toBeUndefined();
  await reduced.close();
  sheetControl.reduceMotion = false;
});

it("shows in-flight tasks and degrades gracefully when a board RPC is unsupported", async () => {
  taskboardSnapshots.set(
    host,
    AsyncResult.success({
      tasks: [
        {
          id: 42,
          title: "Ship P8 UI",
          description: "",
          status: "doing",
          repo: "t3code",
          projectId: "",
          canvasId: null,
          parkReason: "",
          nextStep: "",
          currentThreadId: lead.threadId,
          currentThreadTitle: "Lead",
          closeSummary: "",
          prUrl: "",
          closeCommit: "",
          closedThreadId: "",
          sortOrder: 0,
          createdAt: now,
          updatedAt: now,
          closedAt: null,
          relayCount: 0,
          commitCount: 0,
          linkSummary: emptyTaskboardLinkSummary(),
        },
      ],
      revision: 1,
      counts: { todo: 0, doing: 1, parked: 0, done: 0, active: 1, all: 1 },
      repos: ["t3code"],
    }),
  );
  const remoteEnv = EnvironmentId.make("env-old");
  taskboardSnapshots.set(
    remoteEnv,
    AsyncResult.fail(new Error("Unknown request tag: taskboard.list")),
  );
  const onOpenTask = vi.fn();
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      <RegistryContext.Provider value={appAtomRegistry}>
        <RoomMoreSheet
          open
          focused
          handoff={null}
          onHandoff={() => {}}
          environmentId={host}
          detail={{
            ...detail,
            seats: [
              lead,
              {
                ...lead,
                seatId: RoomSeatId.make("old"),
                handle: RoomHandle.make("old"),
                environmentId: remoteEnv,
                threadId: ThreadId.make("t-old"),
              },
            ],
            pendingRequests: [],
          }}
          archivedRoom={null}
          blocked={false}
          onClose={() => {}}
          onOpenThread={() => {}}
          onOpenTask={onOpenTask}
          onShowWaiting={() => {}}
        />
      </RegistryContext.Provider>,
    );
  });
  expect(container.textContent).toContain("In-flight tasks (1)");
  expect(container.textContent).toContain("#42 Ship P8 UI");
  expect(container.textContent).toContain("Group chat continues normally.");
  await act(async () => root.unmount());
  container.remove();
  taskboardSnapshots.clear();
});

it("releases the lead reader on blur and replaces a stream with its posted reply", async () => {
  const run = RunId.make("run");
  const seat = {
    ...lead,
    state: "cooking" as const,
    activeRunId: run,
    activeStepSummary: "Compiling",
  };
  const posted = {
    id: RoomEntryId.make("done"),
    roomId,
    seq: 1,
    kind: "agent_post" as const,
    fromSeatId: lead.seatId,
    fromHandle: lead.handle,
    toHandles: [],
    wokenHandles: [],
    proposedWakeHandles: [],
    proposalApprovedAt: null,
    visibility: "room" as const,
    sourceThreadId: lead.threadId,
    sourceRunId: run,
    runStatus: null,
    text: "Ready",
    createdAt: now,
  };
  const container = document.createElement("div");
  const root = createRoot(container);
  const draw = (
    foreground: boolean,
    entries: ProjectRoomSnapshot["entries"],
    seats: ProjectRoomSnapshot["seats"] = [seat],
  ) =>
    act(async () =>
      root.render(
        <RegistryContext.Provider value={appAtomRegistry}>
          {projectRoomTimeline(entries).map((item) => (
            <RoomTimelineNode key={item.id} item={item} time="12:00">
              {item.text}
            </RoomTimelineNode>
          ))}
          <RoomLiveFooter
            activity={roomActivity({ seats, pendingRequests: [] })}
            host={host}
            leadThreadId={lead.threadId}
            openThread={vi.fn()}
            foreground={foreground}
            entries={entries}
          />
        </RegistryContext.Provider>,
      ),
    );
  await draw(true, []);
  expect(container.textContent).toContain("Compiling");
  expect(container.textContent).toContain("In progress");
  expect(stream.mounted).toBe(1);
  await draw(false, []);
  expect(stream.mounted).toBe(0);
  await draw(true, [{ ...posted, sourceEnvironmentId: EnvironmentId.make("remote") }]);
  expect(container.textContent).toContain("In progress");
  const summary = {
    ...posted,
    kind: "turn_summary" as const,
    seq: 2,
    id: RoomEntryId.make("summary"),
    text: "Summary",
  };
  await draw(true, [summary]);
  expect(container.textContent).toBe("Summary");
  await draw(true, [posted, summary]);
  expect(container.textContent).toBe("Ready");
  await draw(true, [{ ...posted, kind: "lead_feed" }, summary]);
  expect(container.textContent).toBe("Ready");
  expect(stream.mounted).toBe(0);
  await draw(true, [], [lead]);
  expect(container.textContent).toBe("");
  await act(async () => root.unmount());
});

it("expands delegated work, opens its own machine and keeps milestones free of message actions", async () => {
  const child = {
    id: "peer",
    parentId: null,
    title: "Review",
    role: "app_owned" as const,
    status: "running",
    stepSummary: "Checking",
    startedAt: null,
    environmentId: EnvironmentId.make("remote"),
    threadId: ThreadId.make("child"),
    isRemote: true,
    waitingForOwner: true,
    requestKind: "approval" as const,
  };
  const activity = roomActivity({
    seats: [{ ...lead, waitingOnChildren: true, activeSubagentCount: 1, activeSubagents: [child] }],
    pendingRequests: [],
  });
  const open = vi.fn();
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () =>
    root.render(
      <>
        <RoomLiveBar activity={activity} openThread={open} />
        <RoomTimelineNode
          time="12:00"
          item={{
            type: "system_line",
            seq: 1,
            kind: "system",
            fromHandle: "system",
            sourceThreadId: null,
            id: RoomEntryId.make("room-milestone:1"),
            text: "Delegated",
            createdAt: now,
          }}
        >
          <button>Reply</button>
        </RoomTimelineNode>
      </>,
    ),
  );
  expect(container.textContent).toContain("Awaiting approval");
  expect(container.textContent).toContain("Delegated");
  expect(container.textContent).not.toContain("Reply");
  expect(container.textContent).not.toContain("Review");
  await act(async () => container.querySelector("button")!.click());
  await act(async () =>
    [...container.querySelectorAll("button")]
      .find((b) => b.textContent?.includes("Review"))!
      .click(),
  );
  expect(open).toHaveBeenCalledWith({
    environmentId: child.environmentId,
    threadId: child.threadId,
  });
  await act(async () => root.unmount());
});
