// oxlint-disable t3code/no-mock-soup-in-tests -- the phone's storage and its machines need doubles; everything between them is real.
import {
  AVAILABLE_CONNECTION_STATE,
  EnvironmentSupervisor,
} from "@t3tools/client-runtime/connection";
import {
  homeRequestRef,
  projectHomeOverview,
  type HomeActiveRequest,
} from "@t3tools/client-runtime/home-overview";
import {
  dismissThreadUserInput,
  implementThreadPlan,
  markThreadUnread,
  respondToThreadApproval,
  respondToThreadUserInput,
  visitThread,
} from "@t3tools/client-runtime/operations";
import { RpcPermissionGuard, type RpcSession } from "@t3tools/client-runtime/rpc";
import { presentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  derivePendingThreadRequests,
  makeThreadRequestsResolvedAnnouncer,
  type ChildThreadApproval,
} from "@t3tools/client-runtime/state/thread-requests";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  ORCHESTRATION_V2_WS_METHODS,
  type OrchestrationV2Command,
  type OrchestrationV2ThreadProjection,
} from "@t3tools/contracts/orchestrationV2";
import { PROVIDER_SEND_TURN_MAX_ATTACHMENTS } from "@t3tools/contracts/chatAttachment";
import * as DateTime from "effect/DateTime";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as RpcClientError from "effect/rpc/RpcClientError";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as Atom from "effect/reactivity/Atom";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  v2Projection,
  v2ThreadShell,
} from "../../../../../../packages/client-runtime/src/state/orchestrationV2TestFixtures";

const MAC = EnvironmentId.make("mac");
const THREAD = `${MAC}:${v2ThreadShell.id}`;
const time = (minute: number) =>
  DateTime.makeUnsafe(`2026-06-20T00:${String(minute).padStart(2, "0")}:00.000Z`);

const START = {
  projection: v2Projection,
  finishedAt: 5,
  visitedAt: 5,
};
type Mode = "plan" | "default";
type Thread = typeof START;
/**
 * How the machine takes a command it would accept. `refused` changes nothing, `lost` breaks the
 * connection before the phone hears of it, `late` answers before the phone sees the change, and
 * `silent` answers without ever changing.
 */
type Reply = "ok" | "refused" | "lost" | "late" | "silent";

const world = vi.hoisted(() => ({
  disk: "{}",
  /** What the machine has, whatever the phone knows of it. */
  thread: null as unknown,
  connected: true,
  log: [] as string[],
  /** How the machine takes the next commands; "ok" once these are used up. */
  replies: [] as Array<string | Promise<string>>,
  /** Whether the phone hears that a request is gone before or after it sees so. */
  announcesLast: false,
  /** The pictures the user picks, once they are ready. */
  picked: Promise.resolve([] as unknown[]),
  /** The phone cannot store the messages it is to send. */
  diskIsFull: false,
  publish: () => {},
}));
const machine = () => world.thread as Thread;
const change = (apply: (thread: Thread) => Thread) => {
  world.thread = apply(machine());
  world.publish();
};

/** What the server does with a command, or null when it refuses it in the state it is in. */
function carriedOut(thread: Thread, command: OrchestrationV2Command): Thread | null {
  switch (command.type) {
    case "runtime-request.respond": {
      const asked = thread.projection.runtimeRequests.find((item) => item.id === command.requestId);
      const { answers, decision, feedback } = command;
      return asked?.status === "pending"
        ? resolved(thread, asked.id, answers ? { answers } : { decision, feedback })
        : null;
    }
    case "thread.user-input.dismiss":
      return resolved(thread, command.requestId, { decision: "cancel" });
    case "thread.visit": {
      const visitedAt = new Date(command.visitedAt).getUTCMinutes();
      return { ...thread, visitedAt: Math.max(thread.visitedAt, visitedAt) };
    }
    case "plan.implement":
      return planStatus(thread, command.planId) === "active"
        ? inMode(planned(thread, command.planId, "implemented"), "default")
        : null;
    case "thread.mark-unread":
      return { ...thread, visitedAt: thread.finishedAt - 1 };
    default:
      return null;
  }
}
function described(command: OrchestrationV2Command): string {
  if (command.type === "plan.implement") return `implement ${command.planId}`;
  if (command.type !== "runtime-request.respond") return command.type.replace("thread.", "");
  const { answers, decision, feedback, requestId } = command;
  return answers
    ? `answer ${requestId} ${Object.values(answers).join()}`
    : [decision, requestId, feedback].filter(Boolean).join(" ");
}

const lostSocket = new RpcClientError.RpcClientError({
  reason: new RpcClientError.RpcClientDefect({ message: "socket closed", cause: "closed" }),
});
/** A connection to the machine. What is on its way when it closes never arrives. */
function openSocket() {
  let close = () => {};
  const closed = new Promise<"closed">((resolve) => {
    close = () => resolve("closed");
  });
  const deliver = async (command: OrchestrationV2Command) => {
    const reply = (await Promise.race([world.replies.shift() ?? "ok", closed])) as Reply | "closed";
    if (reply === "closed") return "closed";
    const next = reply === "refused" ? null : carriedOut(machine(), command);
    world.log.push(`mac ${described(command)}${next === null ? " (refused)" : ""}`);
    if (next !== null && reply !== "silent") world.thread = next;
    if (reply === "lost") {
      connection(false);
      return "closed";
    }
    if (reply !== "late") world.publish();
    return next === null ? "refused" : "ok";
  };
  const client = {
    [ORCHESTRATION_V2_WS_METHODS.dispatchCommand]: (command: OrchestrationV2Command) =>
      Effect.promise(() => deliver(command)).pipe(
        Effect.flatMap((outcome) =>
          outcome === "ok"
            ? Effect.succeed({ sequence: 1 })
            : outcome === "closed"
              ? Effect.fail(lostSocket)
              : Effect.die("refused"),
        ),
      ),
  };
  return { session: { client } as unknown as RpcSession, close };
}
let socket = openSocket();
const reconnects = new Set<(session: RpcSession) => void>();
/** Drops the connection to the machine, or makes a new one. */
function connection(on: boolean) {
  world.connected = on;
  if (on) {
    socket = openSocket();
    for (const tell of reconnects) tell(socket.session);
  } else {
    socket.close();
  }
  world.publish();
}
/** Runs a client operation over whichever connection there is, and tells it of the next ones. */
const overConnection = <A, E>(
  operation: Effect.Effect<
    A,
    E,
    EnvironmentSupervisor.EnvironmentSupervisor | SecureRandom.SecureRandom
  >,
) =>
  Effect.gen(function* () {
    const session = yield* SubscriptionRef.make(
      world.connected ? Option.some(socket.session) : Option.none<RpcSession>(),
    );
    const state = yield* SubscriptionRef.make({ ...AVAILABLE_CONNECTION_STATE, phase: "backoff" });
    yield* Effect.callback<RpcSession>((resume) => {
      const tell = (next: RpcSession) => resume(Effect.succeed(next));
      reconnects.add(tell);
      return Effect.sync(() => reconnects.delete(tell));
    }).pipe(
      Effect.flatMap((next) => SubscriptionRef.set(session, Option.some(next))),
      Effect.forever,
      Effect.forkChild({ startImmediately: true }),
    );
    return yield* operation.pipe(
      Effect.provideService(EnvironmentSupervisor.EnvironmentSupervisor, {
        target: { environmentId: MAC, label: "Mac" },
        session,
        state,
      } as unknown as EnvironmentSupervisor.EnvironmentSupervisor["Service"]),
      Effect.provideService(RpcPermissionGuard, { authorize: () => Effect.void }),
      Effect.provideService(
        SecureRandom.SecureRandom,
        SecureRandom.make((size) => new Uint8Array(size)),
      ),
    );
  });

vi.mock("expo-file-system", () => ({
  Directory: class {
    create() {}
    list() {
      return [];
    }
  },
  File: class {
    exists = true;
    create() {}
    moveSync() {}
    text = async () => world.disk;
    write(value: string) {
      world.disk = value;
    }
  },
  Paths: { document: { uri: "file:///documents" } },
}));
vi.mock("expo-image-picker", () => ({}));
vi.mock("../../../components/ui/Dialog", () => ({ alert: vi.fn() }));
vi.mock("../../../lib/attachmentUpload", () => ({ releasePendingAttachmentUploads: vi.fn() }));
vi.mock("../../../lib/uuid", () => ({ uuidv4: () => "uuid" }));
vi.mock("../../sharing/incoming-share-storage", () => ({
  loadIncomingShareDrafts: async () => [],
}));
vi.mock("../../../state/assets", () => ({ assetEnvironment: {} }));
vi.mock("../../../state/attachments", () => ({ attachmentEnvironment: {} }));
vi.mock("../../../state/entities", () => ({ useEnvironmentServerConfig: () => null }));
vi.mock("../../../state/composer-attachment-uploads", async () => ({
  composerAttachmentUploadsAtom: (await import("effect/reactivity/Atom")).make({}),
  composerAttachmentsStillUploading: () => false,
  composerAttachmentUploadBlockReason: () => null,
}));
vi.mock("../../../lib/composerImages", () => ({
  pickComposerMedia: async () => ({ attachments: await world.picked, error: null }),
  removePersistedComposerAttachmentFile: async () => {},
}));
vi.mock("../../../state/preferences", () => ({ loadResizeImageAttachments: async () => false }));
vi.mock("../../../state/thread-outbox", () => ({
  threadOutboxManager: { load: async () => false },
  enqueueThreadOutboxMessage: async ({ text }: { text: string }) => {
    if (world.diskIsFull) throw new Error("disk is full");
    world.log.push(`message ${text}`);
  },
}));
vi.mock("../../../state/session", () => ({
  environmentSession: {},
  readEnvironmentScope: () => true,
}));
vi.mock("../../../state/server", () => ({
  serverEnvironment: { configValueAtom: () => serverConfigAtom },
}));
vi.mock("../../../state/use-atom-command", () => ({ useAtomCommand: () => vi.fn() }));
vi.mock("../../../state/use-thread-detail", () => ({}));
vi.mock("../../../state/use-thread-selection", () => ({}));
vi.mock("../../../state/presentation", () => ({
  environmentPresentations: {
    connectionPhaseAtom: () => Atom.map(connectedAtom, (on) => (on ? "connected" : "offline")),
  },
}));
vi.mock("../../../state/shell", () => ({
  environmentShell: { statusAtom: () => Atom.map(connectedAtom, (on) => (on ? "live" : "cached")) },
}));
vi.mock("../../../state/threads", () => {
  // The client's own operations, so what it does about a lost connection is what the app does.
  const command = <I, E>(
    label: string,
    operation: (
      input: I,
    ) => Effect.Effect<
      unknown,
      E,
      EnvironmentSupervisor.EnvironmentSupervisor | SecureRandom.SecureRandom
    >,
  ) => ({
    label,
    run: (_: unknown, { environmentId, input }: { environmentId: string; input: I }) => {
      expect(environmentId).toBe(MAC);
      expect(input).toMatchObject({ threadId: v2ThreadShell.id });
      return overConnection(operation(input));
    },
  });
  return {
    childThreadApprovalsAtom: () => childrenAtom,
    unconfirmedEnvironmentAtom: () => Atom.map(connectedAtom, (on) => !on),
    environmentThreadDetails: {
      statusAtom: () => Atom.map(connectedAtom, (on) => (on ? "live" : "cached")),
      stateAtom: () => detailAtom,
      pendingRequestsAtom: () => pendingAtom,
    },
    environmentThreadShells: { threadShellAtom: () => shellAtom },
    threadEnvironment: {
      respondToApproval: command("approval", respondToThreadApproval),
      respondToUserInput: command("answer", respondToThreadUserInput),
      dismissUserInput: command("dismiss", dismissThreadUserInput),
      implementPlan: command("plan", implementThreadPlan),
      visit: command("visit", visitThread),
      markUnread: command("unread", markThreadUnread),
    },
  };
});

const picture = (id: string) => ({
  id,
  type: "image" as const,
  name: `${id}.png`,
  mimeType: "image/png",
  sizeBytes: 100 + Number(id.replace(/\D/g, "")),
  fileUri: `file:///${id}.png`,
  previewUri: `file:///${id}.png`,
});

interface Asking {
  readonly questions?: ReadonlyArray<string>;
  /** Whether a refusal takes the user's words. */
  readonly takesWords?: boolean;
  readonly minute?: number;
  readonly prompt?: string;
}
function request(id: string, kind: "command" | "user_input", how: Asking) {
  return {
    id,
    kind,
    status: "pending",
    createdAt: time(how.minute ?? 5),
    responseCapability: { type: "live", supportsFeedback: how.takesWords ?? true },
  };
}
const question = (id: string) => ({ id, header: "Q", question: "Which branch?", options: [] });
const patch = (thread: Thread, projection: object): Thread => ({
  ...thread,
  projection: { ...thread.projection, ...projection } as OrchestrationV2ThreadProjection,
});
const asks = (thread: Thread, id: string, kind: "command" | "user_input", how: Asking = {}) =>
  patch(thread, {
    runtimeRequests: [...thread.projection.runtimeRequests, request(id, kind, how)],
    turnItems: [
      ...thread.projection.turnItems,
      kind === "command"
        ? { type: "approval_request", requestId: id, prompt: how.prompt ?? `run ${id}` }
        : {
            type: "user_input_request",
            requestId: id,
            questions: (how.questions ?? ["q"]).map(question),
          },
    ],
  });
/** Before the machine asks something else under the same number. */
const withdrawn = (thread: Thread, id: string) =>
  patch(thread, {
    runtimeRequests: thread.projection.runtimeRequests.filter((item) => item.id !== id),
    turnItems: thread.projection.turnItems.filter(
      (item) => !("requestId" in item && item.requestId === id),
    ),
  });
const resolved = (thread: Thread, id: string, how: object) =>
  patch(thread, {
    runtimeRequests: thread.projection.runtimeRequests.map((item) =>
      item.id === id ? { ...item, status: "resolved", ...how } : item,
    ),
  });
const inMode = (thread: Thread, interactionMode: Mode) =>
  patch(thread, { thread: { ...thread.projection.thread, interactionMode } });
const planStatus = (thread: Thread, id: string) =>
  thread.projection.plans.find((plan) => plan.id === id)?.status;
const planned = (thread: Thread, id: string, status: string) =>
  patch(thread, {
    plans: thread.projection.plans.map((plan) => (plan.id === id ? { ...plan, status } : plan)),
  });
/** Writes a plan. The machine lists plans by id, whichever was written last. */
const plans = (thread: Thread, id: string) => {
  const plan = { id, kind: "proposed_plan", status: "active", markdown: `# ${id}` };
  const item = { type: "proposed_plan", planId: id, markdown: `# ${id}` };
  return patch(inMode(thread, "plan"), {
    plans: [plan, ...thread.projection.plans],
    visibleTurnItems: [...thread.projection.visibleTurnItems, { item }],
  });
};

const serverConfigAtom = Atom.make({
  environment: { capabilities: { planImplement: true } },
}).pipe(Atom.keepAlive);
// A started app knows nothing until its machine has answered.
const connectedAtom = Atom.make(false).pipe(Atom.keepAlive);
const phoneAtom = Atom.make<Thread>(START).pipe(Atom.keepAlive);
/** What the subagents of the thread ask. */
const childrenAtom = Atom.make<ReadonlyArray<ChildThreadApproval>>([]).pipe(Atom.keepAlive);
const detailAtom = Atom.map(phoneAtom, ({ projection }) => ({ data: Option.some(projection) }));
const pendingAtom = Atom.map(phoneAtom, ({ projection }) =>
  derivePendingThreadRequests(projection),
);
const shellAtom = Atom.map(phoneAtom, (thread) => {
  const { projection } = thread;
  const pending = projection.runtimeRequests.find((item) => item.status === "pending");
  return presentThreadShell(MAC, {
    ...v2ThreadShell,
    interactionMode: projection.thread.interactionMode,
    latestRunId: "run" as never,
    activeRunId: null,
    status: "completed",
    pendingRuntimeRequest: pending ?? null,
    hasActionableProposedPlan: projection.plans.some(({ status }) => status === "active"),
    latestRunCompletedAt: time(thread.finishedAt),
    updatedAt: time(thread.finishedAt),
    lastVisitedAt: time(thread.visitedAt),
  });
});

/** Starts the app on whatever the phone saved. */
async function boot() {
  vi.resetModules();
  const [
    { appAtomRegistry: registry },
    sends,
    replies,
    results,
    settlement,
    drafts,
    answers,
    target,
    returned,
    { useComposerAttachmentActions },
  ] = await Promise.all([
    import("../../../state/atom-registry"),
    import("./homeRequests"),
    import("./homeReplies"),
    import("./homeResults"),
    import("./homeReplySettlement"),
    import("../../../state/use-composer-drafts"),
    import("../../../state/use-selected-thread-requests"),
    import("../../threads/phone/messageTarget"),
    import("../../../state/returned-files"),
    import("../../../state/use-composer-attachment-actions"),
  ]);
  const requests = await import("@t3tools/client-runtime/state/thread-requests");
  const announce = requests.makeThreadRequestsResolvedAnnouncer(
    MAC,
    v2ThreadShell.id,
  ) satisfies ReturnType<typeof makeThreadRequestsResolvedAnnouncer>;
  world.publish = () => {
    if (world.connected) {
      if (!world.announcesLast) announce(machine().projection.runtimeRequests);
      registry.set(phoneAtom, machine());
      announce(machine().projection.runtimeRequests);
    }
    registry.set(connectedAtom, world.connected);
  };
  const stop = settlement.watchHomeReplies();
  await drafts.waitForComposerDraftsLoaded();
  world.publish();

  const overview = () =>
    projectHomeOverview({
      threads: [registry.get(shellAtom)],
      rooms: [],
      environments: [{ environmentId: MAC, link: world.connected ? "live" : "offline" }],
      environmentId: null,
      now: "2026-06-20T01:00:00.000Z",
    });
  const card = () => {
    const entry = overview().waiting[0];
    if (!entry) return null;
    const [first] = registry.get(sends.homeRequestsOf([entry])).get(entry.key)!.requests;
    const asked =
      registry.get(sends.homeSendingAtom).get(entry.key) ?? (first as HomeActiveRequest);
    return { entry, asked };
  };
  const shown = card();
  const uncover = shown
    ? registry.subscribe(sends.homeRequestsOf([shown.entry]), () => {})
    : () => {};
  const offline = () => (world.connected ? "" : ", offline");
  const ref = { environmentId: MAC, threadId: v2ThreadShell.id };
  const box = target.messageTargetAtom(ref);
  let leaveChat = registry.mount(box);
  const openRequests = () =>
    registry.get(sends.homeRequestsOf([{ ...ref, request: "approval" }])).get(THREAD)!.requests;
  const chat = {
    /** The other requests that still wait, and what the box speaks to. */
    waits: () => openRequests().map((asked) => homeRequestRef(asked).id),
    speaksTo() {
      const { ask } = registry.get(box);
      return ask
        ? [homeRequestRef(ask.request).id, ask.question?.id].filter(Boolean).join(" ")
        : "chat";
    },
    wordsOnly: () => registry.get(box).ask?.wordsOnly,
    /** Presses "say something" on the card of a request. */
    say(id: string, questionId: string | null = null) {
      const asked = openRequests().find((item) => homeRequestRef(item).id === id)!;
      target.aimAtRequest(ref, asked as never, questionId);
    },
    close: () => target.aimAtConversation(ref),
    text: () => drafts.getComposerDraftSnapshot(registry.get(box).ask?.draftKey ?? THREAD).text,
    message: () => drafts.getComposerDraftSnapshot(THREAD).text,
    files: (key = registry.get(box).ask?.draftKey ?? THREAD) =>
      drafts.getComposerDraftSnapshot(key).attachments.map(({ id }) => id),
    /** Files with the message, as many as it takes but for `free`. */
    fill: (free: number) =>
      drafts.replaceComposerDraftAttachments(
        THREAD,
        Array.from({ length: PROVIDER_SEND_TURN_MAX_ATTACHMENTS - free }, (_, at) =>
          picture(`m${at}`),
        ),
      ),
    attach: (key: string, file: ReturnType<typeof picture>) =>
      drafts.appendComposerDraftAttachments(key, [file]),
    place: () => returned.placeWaitingFiles(THREAD),
    waitingFiles: () => registry.get(returned.waitingFileCountAtom(THREAD)),
    /** Picks pictures for whatever the box speaks to now. */
    async pick(...ids: string[]) {
      world.picked = Promise.resolve(ids.map(picture));
      let pick = async (_: "library") => {};
      const Box = () => {
        const { ask } = registry.get(box);
        pick = useComposerAttachmentActions({
          draftKey: ask?.draftKey ?? THREAD,
          serverConfig: null,
          plainText: ask !== null,
        }).onPickDraftMedia;
        return null;
      };
      renderToStaticMarkup(createElement(Box));
      await pick("library");
    },
    shows: () => registry.get(box),
    notice: (written: boolean) => target.targetNotice(registry.get(box), written),
    /** Types into the box as it was shown, which may be older than what waits by now. */
    write(text: string, { ask } = registry.get(box)) {
      target.holdTarget(ref, ask);
      drafts.setComposerDraftText(ask?.draftKey ?? THREAD, text);
    },
    /** Sends to what the box spoke to when it was pressed. */
    press() {
      const { ask } = registry.get(box);
      const entry = card()?.entry;
      if (ask === null || !entry) throw new Error("the box speaks to the conversation");
      return () =>
        sends.sendTypedReply(entry, ask.request, ask.question?.id ?? null).then((outcome) => {
          if (outcome === "sent") target.releaseTarget(ref, ask.request.key);
          return outcome;
        });
    },
    back: (id: string, step: number) =>
      registry.set(
        sends.questionStepAtom(openRequests().find((item) => homeRequestRef(item).id === id)!.key),
        step,
      ),
    toldOfReturn: () => registry.get(returned.returnedRepliesAtom).has(THREAD),
    leave: () => leaveChat(),
    enter: () => {
      leaveChat = registry.mount(box);
    },
  };
  return {
    registry,
    sends,
    results,
    chat,
    card,
    result: () => overview().finished[0]!,
    /** What the page shows of the thread. */
    page() {
      const shown = card();
      if (shown) {
        const state = sends.homeSends.snapshot().get(shown.asked.key);
        const label = state === "sending" || state === "failed" ? state : "asks";
        return `${homeRequestRef(shown.asked).id} ${label}${offline()}`;
      }
      const finished = overview().finished[0];
      if (!finished) return "nothing";
      const leaving = registry.get(results.homeResultsLeavingAtom).has(finished.key);
      return `result ${leaving ? "sending" : "there"}${offline()}`;
    },
    /** Where what the user typed is. */
    text() {
      const kept = registry.get(replies.homeRepliesAtom).map((reply) => `reply: ${reply.text}`);
      const draft = drafts.getComposerDraftSnapshot(`${MAC}:${v2ThreadShell.id}`).text;
      return [...kept, ...(draft ? [`chat: ${draft}`] : [])].join(" + ") || "nowhere";
    },
    type(asked: HomeActiveRequest, text: string) {
      sends.showHomeReply(asked);
      sends.typedHomeReply(asked, asked.kind === "question" ? "q" : null).store(text);
    },
    typeInConversation: (text: string) =>
      answers.setUserInputDraftCustomAnswer(
        sends.answerDraftKey({
          kind: "question",
          thread: { environmentId: MAC, threadId: v2ThreadShell.id },
          id: "q1",
        }),
        { id: "q", header: "Q", question: "Which branch?", options: [], multiSelect: false },
        text,
      ),
    typeMessage: (text: string) => drafts.setComposerDraftText(`${MAC}:${v2ThreadShell.id}`, text),
    closeSheet: () => sends.showHomeReply(null),
    /** Another screen over Home, which then follows no thread for its cards. */
    cover: () => uncover(),
    async kill() {
      await drafts.flushComposerDrafts();
      stop();
      leaveChat();
      uncover();
      registry.dispose();
    },
  };
}
type App = Awaited<ReturnType<typeof boot>>;
type Card = NonNullable<ReturnType<App["card"]>>;

let app: App;
afterEach(async () => {
  vi.useRealTimers();
  await app.kill();
});

async function open(start: (thread: Thread) => Thread) {
  world.disk = JSON.stringify({ schemaVersion: 1, drafts: {} });
  world.thread = start(START);
  world.log = [];
  world.replies = [];
  world.announcesLast = false;
  world.diskIsFull = false;
  world.publish = () => {};
  connection(true);
  app = await boot();
}

interface Action {
  readonly start: (thread: Thread) => Thread;
  /** Typed into the reply sheet before it is sent. */
  readonly text?: string;
  readonly press: (shown: Card) => Promise<unknown> | null;
  /** Another client deals with it, and the thread asks for the next thing. */
  readonly elsewhere: (thread: Thread) => Thread;
  readonly next: (thread: Thread) => Thread;
  /** The command that goes out when all is well. */
  readonly sends: string;
}

type Asked<K extends HomeActiveRequest["kind"]> = Extract<HomeActiveRequest, { kind: K }>;

const ACTIONS = {
  approve: {
    start: (thread) => asks(thread, "a1", "command"),
    press: ({ entry, asked }) =>
      app.sends.decideHomeRequest(entry, asked as Asked<"approval">, "accept"),
    elsewhere: (thread) => resolved(thread, "a1", { decision: "decline" }),
    next: (thread) => asks(thread, "a2", "command"),
    sends: "mac accept a1",
  },
  decline: {
    start: (thread) => asks(thread, "a1", "command"),
    text: "words",
    press: ({ entry, asked }) =>
      app.sends.decideHomeRequest(entry, asked as Asked<"approval">, "decline", "words"),
    elsewhere: (thread) => resolved(thread, "a1", { decision: "accept" }),
    next: (thread) => asks(thread, "a2", "command"),
    sends: "mac decline a1 words",
  },
  answer: {
    start: (thread) => asks(thread, "q1", "user_input"),
    text: "words",
    press: ({ entry, asked }) => app.sends.answerHomeQuestions(entry, asked as Asked<"question">),
    elsewhere: (thread) => resolved(thread, "q1", { answers: { q: "other words" } }),
    next: (thread) => asks(thread, "q2", "user_input"),
    sends: "mac answer q1 words",
  },
  "confirm plan": {
    start: (thread) => plans(thread, "p1"),
    press: ({ entry, asked }) => app.sends.confirmHomePlan(entry, asked as Asked<"plan">),
    elsewhere: (thread) => inMode(planned(thread, "p1", "implemented"), "default"),
    next: (thread) => plans(thread, "p2"),
    sends: "mac implement p1",
  },
  "put result away": {
    start: (thread) => ({ ...thread, visitedAt: 4 }),
    press: ({ entry }) => app.results.putHomeResultAway(entry as never),
    elsewhere: (thread) => ({ ...thread, visitedAt: 5 }),
    next: (thread) => ({ ...thread, finishedAt: 9 }),
    sends: "mac visit",
  },
} satisfies Record<string, Action>;
type ActionName = keyof typeof ACTIONS;

const cells = Object.entries(ACTIONS) as Array<[ActionName, Action]>;

/** What reached the machine, what the page shows, and where the typed text is. */
type Cell = readonly [sent: ReadonlyArray<string>, page: string, text: string];

const TABLE = {
  "goes through": {
    approve: [["mac accept a1"], "nothing", "nowhere"],
    decline: [["mac decline a1 words"], "nothing", "nowhere"],
    answer: [["mac answer q1 words"], "nothing", "nowhere"],
    "confirm plan": [["mac implement p1"], "nothing", "nowhere"],
    "put result away": [["mac visit"], "nothing", "nowhere"],
  },
  "is accepted before the phone sees it": {
    approve: [["mac accept a1"], "nothing", "nowhere"],
    decline: [["mac decline a1 words"], "nothing", "nowhere"],
    answer: [["mac answer q1 words"], "nothing", "nowhere"],
    "confirm plan": [["mac implement p1"], "nothing", "nowhere"],
    // Nothing holds a second visit back; it changes nothing.
    "put result away": [["mac visit", "mac visit"], "nothing", "nowhere"],
  },
  "was not connected when it was pressed": {
    approve: [[], "a1 asks", "nowhere"],
    decline: [[], "a1 asks", "reply: words"],
    answer: [[], "q1 asks", "reply: words"],
    "confirm plan": [[], "p1 asks", "nowhere"],
    "put result away": [[], "result there", "nowhere"],
  },
  "is refused by the machine": {
    approve: [["mac accept a1 (refused)"], "a1 failed", "nowhere"],
    decline: [["mac decline a1 words (refused)"], "a1 failed", "reply: words"],
    answer: [["mac answer q1 words (refused)"], "q1 failed", "reply: words"],
    "confirm plan": [["mac implement p1 (refused)"], "p1 failed", "nowhere"],
    "put result away": [["mac visit (refused)"], "result there", "nowhere"],
  },
  "was dealt with elsewhere before": {
    approve: [[], "nothing", "nowhere"],
    decline: [[], "nothing", "chat: words"],
    answer: [[], "nothing", "chat: words"],
    "confirm plan": [[], "nothing", "nowhere"],
    "put result away": [["mac visit"], "nothing", "nowhere"],
  },
  "is dealt with elsewhere on its way": {
    approve: [["mac accept a1 (refused)"], "nothing", "nowhere"],
    decline: [["mac decline a1 words (refused)"], "nothing", "chat: words"],
    answer: [["mac answer q1 words (refused)"], "nothing", "chat: words"],
    "confirm plan": [["mac implement p1 (refused)"], "nothing", "nowhere"],
    "put result away": [["mac visit"], "nothing", "nowhere"],
  },
  "is refused before the phone sees that it was dealt with elsewhere": {
    approve: [["mac accept a1 (refused)"], "nothing", "nowhere"],
    decline: [["mac decline a1 words (refused)"], "nothing", "chat: words"],
    answer: [["mac answer q1 words (refused)"], "nothing", "chat: words"],
    "confirm plan": [["mac implement p1 (refused)"], "nothing", "nowhere"],
    "put result away": [["mac visit"], "nothing", "nowhere"],
  },
  "belongs to a request the next one replaced": {
    approve: [[], "a2 asks", "nowhere"],
    decline: [[], "a2 asks", "chat: words"],
    answer: [[], "q2 asks", "chat: words"],
    "confirm plan": [[], "p2 asks", "nowhere"],
    "put result away": [["mac visit"], "result there", "nowhere"],
  },
  "comes after another client switched the mode": {
    approve: [["mac accept a1"], "nothing", "nowhere"],
    decline: [["mac decline a1 words"], "nothing", "nowhere"],
    answer: [["mac answer q1 words"], "nothing", "nowhere"],
    "confirm plan": [["mac implement p1"], "nothing", "nowhere"],
    "put result away": [["mac visit"], "nothing", "nowhere"],
  },
  "loses the connection before it arrives": {
    approve: [[], "a1 failed", "nowhere"],
    decline: [[], "a1 failed", "reply: words"],
    answer: [[], "q1 failed", "reply: words"],
    "confirm plan": [[], "p1 failed", "nowhere"],
    "put result away": [[], "result there", "nowhere"],
  },
  "arrives, but the connection is lost before the phone knows": {
    approve: [["mac accept a1"], "nothing", "nowhere"],
    decline: [["mac decline a1 words"], "nothing", "nowhere"],
    answer: [["mac answer q1 words"], "nothing", "nowhere"],
    "confirm plan": [["mac implement p1"], "nothing", "nowhere"],
    "put result away": [["mac visit"], "nothing", "nowhere"],
  },
  "goes out while the sheet gets more text and closes": {
    approve: [["mac accept a1"], "nothing", "nowhere"],
    decline: [["mac decline a1 words"], "nothing", "chat: and more"],
    answer: [["mac answer q1 words"], "nothing", "chat: and more"],
    "confirm plan": [["mac implement p1"], "nothing", "nowhere"],
    "put result away": [["mac visit"], "nothing", "nowhere"],
  },
  "fails while another screen covers Home": {
    approve: [["mac accept a1 (refused)"], "a1 failed", "nowhere"],
    decline: [["mac decline a1 words (refused)"], "a1 failed", "reply: words"],
    answer: [["mac answer q1 words (refused)"], "q1 failed", "reply: words"],
    "confirm plan": [["mac implement p1 (refused)"], "p1 failed", "nowhere"],
    "put result away": [["mac visit (refused)"], "result there", "nowhere"],
  },
  "is on its way when the system ends the app in the background": {
    approve: [[], "a1 asks", "nowhere"],
    decline: [[], "a1 asks", "reply: words"],
    answer: [[], "q1 asks", "reply: words"],
    "confirm plan": [[], "p1 asks", "nowhere"],
    "put result away": [[], "result there", "nowhere"],
  },
} satisfies Record<string, Record<ActionName, Cell>>;

const observe = (): Cell => [world.log, app.page(), app.text()];
const becomes = (cell: Cell) => vi.waitFor(() => expect(observe()).toEqual(cell));

const begin = async (action: Action) => {
  await open(action.start);
  const shown = app.card() ?? { entry: app.result() };
  if (action.text && "asked" in shown) app.type(shown.asked, action.text);
  return shown as Card;
};
/** Presses, and holds the command on its way until told how the machine takes it. */
const pressAndHold = async (action: Action, shown: Card) => {
  let land = (_reply: Reply) => {};
  const held = new Promise<string>((resolve) => {
    land = resolve;
  });
  world.replies = [held];
  const done = Promise.resolve(action.press(shown));
  await vi.waitFor(() => {
    expect(world.replies).toEqual([]);
    expect(app.page()).toMatch(/^\w+ sending$/);
  });
  return { land, done };
};

const SITUATIONS: Record<keyof typeof TABLE, (action: Action) => Promise<void>> = {
  "goes through": async (action) => {
    const shown = await begin(action);
    const { land, done } = await pressAndHold(action, shown);
    // A second tap while it is on its way.
    await action.press(shown);
    land("ok");
    await done;
  },
  "is accepted before the phone sees it": async (action) => {
    const shown = await begin(action);
    world.replies = ["late"];
    await action.press(shown);
    expect(app.page()).toMatch(/ (sending|there)$/);
    await action.press(shown);
    app.closeSheet();
    world.publish();
  },
  "was not connected when it was pressed": async (action) => {
    const shown = await begin(action);
    connection(false);
    await action.press(shown);
    expect(app.page()).toMatch(/ (asks|there), offline$/);
    app.closeSheet();
    connection(true);
  },
  "is refused by the machine": async (action) => {
    const shown = await begin(action);
    const { land, done } = await pressAndHold(action, shown);
    land("refused");
    await done;
  },
  "was dealt with elsewhere before": async (action) => {
    const shown = await begin(action);
    change(action.elsewhere);
    // The open sheet keeps what was typed in it.
    expect(app.text()).toMatch(action.text ? /^reply: words/ : /^nowhere$/);
    await action.press(shown);
    app.closeSheet();
  },
  "is dealt with elsewhere on its way": async (action) => {
    const shown = await begin(action);
    const { land, done } = await pressAndHold(action, shown);
    change(action.elsewhere);
    land("ok");
    await done;
    app.closeSheet();
  },
  "is refused before the phone sees that it was dealt with elsewhere": async (action) => {
    const shown = await begin(action);
    world.thread = action.elsewhere(machine());
    world.replies = ["late"];
    await action.press(shown);
    expect(app.page()).toMatch(/ (failed|there)$/);
    app.closeSheet();
    world.publish();
  },
  "belongs to a request the next one replaced": async (action) => {
    const shown = await begin(action);
    change((thread) => action.next(action.elsewhere(thread)));
    await action.press(shown);
    app.closeSheet();
  },
  "comes after another client switched the mode": async (action) => {
    const shown = await begin(action);
    const { interactionMode } = machine().projection.thread;
    change((thread) => inMode(thread, interactionMode === "plan" ? "default" : "plan"));
    await action.press(shown);
    app.closeSheet();
  },
  "loses the connection before it arrives": async (action) => {
    const shown = await begin(action);
    const { done } = await pressAndHold(action, shown);
    connection(false);
    await done;
    expect(app.page()).toMatch(/ (failed|there), offline$/);
    connection(true);
  },
  "arrives, but the connection is lost before the phone knows": async (action) => {
    const shown = await begin(action);
    const { land, done } = await pressAndHold(action, shown);
    app.closeSheet();
    land("lost");
    await done;
    expect(app.page()).toMatch(/ (failed|there), offline$/);
    connection(true);
  },
  "goes out while the sheet gets more text and closes": async (action) => {
    const shown = await begin(action);
    const { land, done } = await pressAndHold(action, shown);
    if (action.text) app.type(shown.asked, "words and more");
    app.closeSheet();
    land("ok");
    await done;
  },
  "fails while another screen covers Home": async (action) => {
    const shown = await begin(action);
    const { land, done } = await pressAndHold(action, shown);
    app.cover();
    land("refused");
    await done;
  },
  "is on its way when the system ends the app in the background": async (action) => {
    const shown = await begin(action);
    await pressAndHold(action, shown);
    await app.kill();
    app = await boot();
  },
};

describe.each(Object.keys(SITUATIONS) as Array<keyof typeof TABLE>)(
  "an answer that %s",
  (situation) => {
    it.each(cells)("%s", async (name, action) => {
      const cell: Cell = TABLE[situation][name];
      await SITUATIONS[situation](action);
      await becomes(cell);
      const [sent, page] = cell;
      if (page === "nothing" || situation.includes("the next one")) return;
      // What still asks can be answered again.
      const shown = app.card() ?? { entry: app.result() };
      await action.press(shown as Card);
      await becomes([[...sent, action.sends], "nothing", "nowhere"]);
    });
  },
);

it("confirms the plan written last, although an older one still waits", async () => {
  await open((thread) => plans(plans(thread, "p2"), "p1"));
  expect(app.page()).toBe("p1 asks");
});

it("leaves a plan to its conversation when the machine cannot start it at once", async () => {
  const shown = await begin(ACTIONS["confirm plan"]);
  app.registry.set(serverConfigAtom, { environment: { capabilities: { planImplement: false } } });
  await ACTIONS["confirm plan"].press(shown);
  expect(observe()).toEqual([[], "p1 asks", "nowhere"]);
  app.registry.set(serverConfigAtom, { environment: { capabilities: { planImplement: true } } });
});

it("puts away a question whose agent has stopped, but answers it no more", async () => {
  await open((thread) => {
    const asked = asks(thread, "q1", "user_input");
    const { runtimeRequests } = asked.projection;
    return patch(asked, {
      runtimeRequests: runtimeRequests.map((item) => ({
        ...item,
        responseCapability: { type: "not_resumable", reason: "stopped" },
      })),
    });
  });
  const shown = app.card()!;
  app.type(shown.asked, "words");
  await ACTIONS.answer.press(shown);
  connection(false);
  await app.sends.dismissHomeQuestions(shown.entry, shown.asked as Asked<"question">);
  expect(world.log).toEqual([]);
  connection(true);
  await app.sends.dismissHomeQuestions(shown.entry, shown.asked as Asked<"question">);
  expect(world.log).toEqual(["mac user-input.dismiss"]);
});

it("asks again when an accepted answer never shows on its machine", async () => {
  const shown = await begin(ACTIONS.approve);
  vi.useFakeTimers();
  world.replies = ["silent"];
  await ACTIONS.approve.press(shown);
  expect(app.page()).toBe("a1 sending");
  await vi.advanceTimersByTimeAsync(15_000);
  expect(app.page()).toBe("a1 failed");
});

it("shows a result again once it is unread, here or anywhere", async () => {
  await begin(ACTIONS["put result away"]);
  const entry = app.result();
  await app.results.putHomeResultAway(entry);
  await becomes([["mac visit"], "nothing", "nowhere"]);
  expect(await app.results.bringHomeResultBack(entry)).toBe(true);
  await becomes([["mac visit", "mac mark-unread"], "result there", "nowhere"]);
});

it("keeps what is typed when the answer is changed or replaced in the conversation", async () => {
  await begin(ACTIONS.answer);
  app.closeSheet();
  app.typeInConversation("better words");
  expect(app.text()).toBe("reply: better words");
  change(ACTIONS.answer.elsewhere);
  expect(app.text()).toBe("chat: better words");
});

const ORDERS = [
  ["the phone sees it", true],
  ["the conversation moved it", false],
] as const;
describe.each(ORDERS)("typed text of a question the agent stopped asking, once %s", (_, last) => {
  it("moves to the conversation once", async () => {
    await begin(ACTIONS.answer);
    world.announcesLast = last;
    app.closeSheet();
    change((thread) => resolved(thread, "q1", {}));
    expect(app.text()).toBe("chat: words");
  });

  it("moves only what is added in the open sheet afterwards", async () => {
    const { asked } = await begin(ACTIONS.answer);
    world.announcesLast = last;
    change((thread) => resolved(thread, "q1", {}));
    app.type(asked, "words and more");
    app.closeSheet();
    expect(app.text()).toBe("chat: words\n\nand more");
  });
});

it("moves typed text to the conversation although its message box has the same words", async () => {
  await begin(ACTIONS.answer);
  app.closeSheet();
  app.typeMessage("no words yet");
  change(ACTIONS.answer.elsewhere);
  expect(app.text()).toBe("chat: no words yet\n\nwords");
});

it.each(["decline", "answer"] as const)(
  "moves only what is added to a %s that arrived without the phone knowing",
  async (name) => {
    const shown = await begin(ACTIONS[name]);
    world.replies = ["lost"];
    await ACTIONS[name].press(shown);
    app.type(shown.asked, "words and more");
    app.closeSheet();
    connection(true);
    await becomes([[ACTIONS[name].sends], "nothing", "chat: and more"]);
  },
);

describe.each(ORDERS)("an answer sent from the conversation, once %s", (_, last) => {
  const send = async () => {
    await open(ACTIONS.answer.start);
    world.announcesLast = last;
    let land = (_reply: Reply) => {};
    world.replies = [new Promise<string>((resolve) => (land = resolve))];
    app.typeInConversation("words");
    const outcome = ACTIONS.answer.press(app.card()!);
    await vi.waitFor(() => expect(world.replies).toEqual([]));
    return { land, outcome };
  };

  it.each([
    ["words", "nowhere"],
    ["words and more", "chat: and more"],
    ["something else", "chat: something else"],
  ])("arrived without the phone knowing, then became %j", async (text, left) => {
    const { land, outcome } = await send();
    land("lost");
    expect(await outcome).toBe("failed");
    app.typeInConversation(text);
    connection(true);
    await becomes([[ACTIONS.answer.sends], "nothing", left]);
  });

  it("keeps what is written while it is on its way, and after it was accepted", async () => {
    const { land, outcome } = await send();
    app.typeInConversation("words and more");
    land("late");
    expect(await outcome).toBe("sent");
    expect(app.text()).toBe("chat: and more");
    app.typeInConversation("one more thing");
    world.publish();
    await becomes([[ACTIONS.answer.sends], "nothing", "chat: and more\n\none more thing"]);
  });
});

/** What a conversation can wait for at once, and every place in it that takes words. */
const WAITING = {
  "one approval": [(thread: Thread) => asks(thread, "a1", "command"), ["a1"]],
  "three approvals": [
    (thread: Thread) =>
      ["a1", "a2", "a3"].reduce((asking, id) => asks(asking, id, "command"), thread),
    ["a1", "a2", "a3"],
  ],
  "two approvals that take no words": [
    (thread: Thread) =>
      ["a1", "a2"].reduce(
        (asking, id) => asks(asking, id, "command", { takesWords: false }),
        thread,
      ),
    ["a1", "a2"],
  ],
  "two questions": [
    (thread: Thread) => asks(asks(thread, "q1", "user_input"), "q2", "user_input"),
    ["q1", "q2"],
  ],
  "two approvals and two questions": [
    (thread: Thread) =>
      asks(
        asks(asks(asks(thread, "q1", "user_input"), "a1", "command"), "q2", "user_input"),
        "a2",
        "command",
      ),
    ["a1", "a2", "q1", "q2"],
  ],
} as const;
type Waiting = keyof typeof WAITING;

const HAPPENINGS = [
  "all is well",
  "the box spoke to another one before",
  "the page is left and opened again",
  "the app is started again",
  "there is no connection at first",
  "the machine refuses it at first",
  "the connection is lost after it arrived",
  "another client dealt with it",
  "another client dealt with it on its way",
] as const;

const aims = (Object.keys(WAITING) as Waiting[]).flatMap((waiting) =>
  WAITING[waiting][1].flatMap((id) =>
    ["", "a message begun before"].flatMap((message) =>
      HAPPENINGS.map((happening) => ({ waiting, id, message, happening })),
    ),
  ),
);

describe("words for one of several requests", () => {
  const say = (id: string) => app.chat.say(id, id.startsWith("q") ? "q" : null);
  const WORDS = "words for it";

  it.each(aims)(
    'go to $id of $waiting, over a message of "$message", when $happening',
    async ({ waiting, id, message, happening }) => {
      const [start, ids] = WAITING[waiting];
      const takesWords = waiting !== "two approvals that take no words";
      await open((thread) => thread);
      app.chat.write(message);
      change(start);
      const answer = id.startsWith("q")
        ? [`mac answer ${id} ${WORDS}`]
        : takesWords
          ? [`mac decline ${id} ${WORDS}`]
          : [`mac decline ${id}`, `message ${WORDS}`];
      const refused = `${id.startsWith("q") || takesWords ? answer[0] : `mac decline ${id}`} (refused)`;
      const others = ids.filter((other) => other !== id);
      const elsewhere = (thread: Thread) =>
        resolved(
          thread,
          id,
          id.startsWith("q") ? { answers: { q: "no" } } : { decision: "accept" },
        );

      const other = others[0];
      if (happening === "the box spoke to another one before" && other) {
        say(other);
        app.chat.write("words for the other");
      }
      say(id);
      app.chat.write(WORDS);
      expect(app.chat.speaksTo()).toMatch(new RegExp(`^${id}`));
      expect(app.chat.wordsOnly()).toBe(!id.startsWith("q") && takesWords);
      expect(app.chat.message()).toBe(message);
      if (happening === "the page is left and opened again") {
        app.chat.leave();
        app.chat.enter();
        say(id);
      }
      if (happening === "the app is started again") {
        await app.kill();
        app = await boot();
        say(id);
      }
      expect(app.chat.text()).toBe(WORDS);

      const press = app.chat.press();
      let sent = answer;
      let left = message;
      const back = [message, WORDS].filter(Boolean).join("\n\n");
      switch (happening) {
        case "there is no connection at first":
          connection(false);
          expect(await press()).toBe("offline");
          expect([world.log, app.chat.text(), app.chat.message()]).toEqual([[], WORDS, message]);
          connection(true);
          expect(await press()).toBe("sent");
          break;
        case "the machine refuses it at first":
          world.replies = ["refused"];
          expect(await press()).toBe("failed");
          expect([app.chat.text(), app.chat.message()]).toEqual([WORDS, message]);
          expect(await press()).toBe("sent");
          sent = [refused, ...answer];
          break;
        case "the connection is lost after it arrived":
          world.replies = ["lost"];
          expect(await press()).toBe("failed");
          connection(true);
          expect(await press()).toBe("resolved");
          // A refusal that takes no words left them here.
          sent = answer.slice(0, 1);
          if (answer.length > 1) left = back;
          break;
        case "another client dealt with it":
          change(elsewhere);
          expect(await press()).toBe("resolved");
          sent = [];
          left = back;
          break;
        case "another client dealt with it on its way": {
          let land = (_reply: Reply) => {};
          world.replies = [new Promise<string>((resolve) => (land = resolve))];
          const outcome = press();
          await vi.waitFor(() => expect(world.replies).toEqual([]));
          change(elsewhere);
          land("ok");
          expect(await outcome).toBe("resolved");
          sent = [refused];
          left = back;
          break;
        }
        default:
          expect(await press()).toBe("sent");
      }
      await vi.waitFor(() =>
        expect([world.log, app.chat.waits(), app.chat.message()]).toEqual([sent, others, left]),
      );
      expect(app.chat.toldOfReturn()).toBe(left !== message);
      // Nothing of it waits anywhere to go out once more.
      expect(app.text()).not.toContain(`reply: ${WORDS}`);
      if (happening === "the box spoke to another one before" && other) {
        say(other);
        expect(app.chat.text()).toBe("words for the other");
      }
    },
  );

  it("each stay with their own question, going on and back", async () => {
    await open((thread) => asks(thread, "q1", "user_input", { questions: ["q", "r", "s"] }));
    app.chat.close();
    app.chat.write("a message");
    app.chat.say("q1", "q");
    app.chat.write("first");
    expect(await app.chat.press()()).toBe("next");
    expect([app.chat.speaksTo(), app.chat.text()]).toEqual(["q1 r", ""]);
    app.chat.write("second, not sent");
    app.chat.back("q1", 0);
    expect([app.chat.speaksTo(), app.chat.text()]).toEqual(["q1 q", "first"]);
    app.chat.write("first, better");
    await app.chat.press()();
    expect(app.chat.text()).toBe("second, not sent");
    await app.chat.press()();
    app.chat.write("third");
    expect(app.chat.message()).toBe("a message");
    expect(await app.chat.press()()).toBe("sent");
    expect(world.log).toEqual(["mac answer q1 first, better,second, not sent,third"]);
    expect([app.chat.speaksTo(), app.chat.message()]).toEqual(["chat", "a message"]);
  });

  it("say why they do not go out while a picture for an earlier question is on its way", async () => {
    await open((thread) => asks(thread, "q1", "user_input", { questions: ["q", "r"] }));
    const first = app.chat.shows().ask!.draftKey;
    app.chat.write("first");
    expect(await app.chat.press()()).toBe("next");
    app.chat.write("second");
    app.chat.attach(first, picture("p1"));
    expect(await app.chat.press()()).toBe("still uploading");
    expect([app.chat.speaksTo(), world.log]).toEqual(["q1 q", []]);
  });

  it("come back as a message when a refusal went through but the phone could not store it", async () => {
    await open((thread) => asks(thread, "a1", "command", { takesWords: false }));
    app.chat.write(WORDS);
    world.diskIsFull = true;
    expect(await app.chat.press()()).toBe("sent");
    await vi.waitFor(() => expect(app.chat.message()).toBe(WORDS));
    expect(world.log).toEqual(["mac decline a1"]);
  });
});

describe("the message box", () => {
  it("answers the request that waits longest, once the user begins to write", async () => {
    await open((thread) =>
      asks(asks(thread, "a1", "command", { minute: 9 }), "q1", "user_input", { minute: 7 }),
    );
    expect(app.chat.speaksTo()).toBe("q1 q");
    app.chat.write("w");
    change((thread) => asks(thread, "q0", "user_input", { minute: 6 }));
    expect([app.chat.speaksTo(), app.chat.text()]).toEqual(["q1 q", "w"]);
  });

  it("explains in full only what the user pressed on a card", async () => {
    const notice = (written: boolean) => app.chat.notice(written);
    await open((thread) => asks(thread, "a1", "command"));
    expect([app.chat.speaksTo(), notice(false), notice(true)]).toEqual(["a1", "none", "line"]);
    app.chat.write("w");
    expect(notice(true)).toBe("line");
    app.chat.say("a1");
    expect(notice(false)).toBe("full");
    app.chat.write("words");
    expect(notice(true)).toBe("full");
    app.chat.close();
    expect(notice(false)).toBe("none");
  });

  it("knows when more than one request waits for its turn", async () => {
    await open((thread) => asks(thread, "a1", "command"));
    expect(app.chat.shows().several).toBe(false);
    change((thread) => asks(thread, "a2", "command", { minute: 9 }));
    expect(app.chat.shows().several).toBe(true);
  });

  it("holds the first letter to what the user saw it go to, whatever waits by then", async () => {
    await open((thread) => thread);
    let shown = app.chat.shows();
    change((thread) => asks(thread, "a1", "command"));
    app.chat.write("w", shown);
    expect([app.chat.speaksTo(), app.chat.message()]).toEqual(["chat", "w"]);

    await app.kill();
    await open((thread) => asks(thread, "q1", "user_input"));
    shown = app.chat.shows();
    change((thread) => asks(resolved(thread, "q1", {}), "a1", "command", { minute: 6 }));
    app.chat.write("w", shown);
    expect([app.chat.speaksTo(), app.chat.message()]).toEqual(["chat", "w"]);
  });

  it("speaks to the card that comes first, and to no other while that is a subagent's", async () => {
    await open((thread) => asks(thread, "a1", "command", { minute: 6 }));
    const theirs = derivePendingThreadRequests(
      asks(START, "c1", "command", { minute: 5 }).projection,
    ).approvals[0]!;
    const thread = { environmentId: MAC, threadId: "sub" as never };
    app.registry.set(childrenAtom, [{ thread, title: "Subagent", approval: theirs }]);
    expect([app.chat.waits(), app.chat.speaksTo()]).toEqual([["c1", "a1"], "chat"]);
    app.registry.set(childrenAtom, []);
    expect([app.chat.waits(), app.chat.speaksTo()]).toEqual([["a1"], "a1"]);
  });

  it("keeps a message begun before anything waited, although it is written anew", async () => {
    await open((thread) => thread);
    app.chat.write("a message");
    change((thread) => asks(thread, "a1", "command"));
    expect(app.chat.speaksTo()).toBe("chat");
    app.chat.write("");
    expect(app.chat.speaksTo()).toBe("chat");
    app.chat.write("another message");
    expect([app.chat.speaksTo(), app.chat.message()]).toEqual(["chat", "another message"]);
  });

  it("goes back to an ordinary message, and to what begins to wait after that", async () => {
    await open((thread) => asks(asks(thread, "a1", "command"), "a2", "command"));
    app.chat.write("for a1");
    app.chat.close();
    expect([app.chat.speaksTo(), app.chat.text()]).toEqual(["chat", ""]);
    change((thread) => asks(thread, "a3", "command", { minute: 9 }));
    expect(app.chat.speaksTo()).toBe("a3");
    app.chat.say("a1");
    expect(app.chat.text()).toBe("for a1");
  });

  it("are kept when it asks something else by the time they are sent", async () => {
    await open((thread) => asks(thread, "a1", "command"));
    const { entry, asked } = app.card()!;
    app.type(asked, "words");
    change((thread) => asks(withdrawn(thread, "a1"), "a1", "command", { prompt: "delete it" }));
    const press = () => app.sends.sendTypedReply(entry, app.card()!.asked as never, null);
    expect(await app.sends.sendTypedReply(entry, asked as never, null)).toBe("changed");
    expect([world.log, app.text()]).toEqual([[], "reply: words"]);
    expect(await press()).toBe("sent");
    expect(world.log).toEqual(["mac decline a1 words"]);
  });
});

/** A question takes files; so does an approval whose refusal takes no words. */
describe.each([
  ["q1", (thread: Thread) => asks(thread, "q1", "user_input")],
  ["a1", (thread: Thread) => asks(thread, "a1", "command", { takesWords: false })],
] as const)("the files for %s, once it is dealt with elsewhere", (id, start) => {
  const elsewhere = () =>
    change((thread) =>
      resolved(thread, id, id === "q1" ? { answers: { q: "no" } } : { decision: "accept" }),
    );

  it.each(["", "words for it"])('go to the message with "%s"', async (words) => {
    await open(start);
    if (words) app.chat.write(words);
    await app.chat.pick("p1", "p2");
    expect(app.chat.files()).toEqual(["p1", "p2"]);
    elsewhere();
    expect([app.chat.speaksTo(), app.chat.files()]).toEqual(["chat", ["p1", "p2"]]);
    expect(app.chat.message()).toContain(words);
    expect(app.chat.message().split("words for it")).toHaveLength(words ? 2 : 1);
    expect(app.chat.toldOfReturn()).toBe(true);
  });

  it.each(["", "words for it"])(
    'go there also when they are ready later, with "%s"',
    async (words) => {
      await open(start);
      if (words) app.chat.write(words);
      let ready = (_files: unknown[]) => {};
      const picking = app.chat.pick();
      world.picked = new Promise((resolve) => (ready = resolve));
      elsewhere();
      ready([picture("p1")]);
      await picking;
      await vi.waitFor(() => expect(app.chat.files()).toEqual(["p1"]));
      expect(app.chat.message().split("words for it")).toHaveLength(words ? 2 : 1);
    },
  );

  it("wait where they are until the user puts them into the message", async () => {
    await open(start);
    const key = app.chat.shows().ask!.draftKey;
    await app.chat.pick("p1", "p2");
    app.chat.fill(1);
    elsewhere();
    expect([app.chat.files(key), app.chat.waitingFiles()]).toEqual([["p1", "p2"], 2]);
    await app.kill();
    app = await boot();
    expect([app.chat.files(key), app.chat.waitingFiles()]).toEqual([["p1", "p2"], 2]);
    expect(app.chat.place()).toBe(false);
    // Room alone does not add them to a message that is ready to go.
    app.chat.fill(2);
    const written = app.chat.files();
    expect(written).not.toContain("p1");
    await app.kill();
    app = await boot();
    expect([app.chat.files(), app.chat.waitingFiles()]).toEqual([written, 2]);
    expect(app.chat.place()).toBe(true);
    expect(app.chat.files().slice(-2)).toEqual(["p1", "p2"]);
    expect([app.chat.files(key), app.chat.waitingFiles()]).toEqual([[], 0]);
  });
});
