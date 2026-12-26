// oxlint-disable t3code/no-mock-soup-in-tests -- Node cannot load the native editor; drafts, attachments and the send lock run for real.
import { RegistryContext } from "@effect/atom-react";
import { roomChatKey } from "@t3tools/client-runtime/room-inbox";
import { EnvironmentId, IsoDateTime, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  RoomHandle,
  RoomId,
  RoomSeatId,
  type ProjectRoomSeatView,
  type ProjectRoomSnapshot,
} from "@t3tools/contracts/room";
import { act, useImperativeHandle, useState, type ReactNode } from "react";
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
  Pressable: slot,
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
vi.mock("../../components/ui/Dialog", () => ({ alert: vi.fn() }));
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
vi.mock("./RoomSeats", () => ({ SeatIdentity: () => null }));
vi.mock("./phone/RoomComposerParts", () => ({
  MessageSheet: () => null,
  RecipientSheet: () => null,
  RoomComposerLine: slot,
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
vi.mock("../../state/rooms", () => ({ roomsEnvironment: { sendSeat: {} } }));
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
  waitForComposerDraftsLoaded,
} from "../../state/use-composer-drafts";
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

async function renderComposer() {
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
            detail={detail}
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
    sendButton: () => container.querySelector("button")!,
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
