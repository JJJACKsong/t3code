// oxlint-disable t3code/no-mock-soup-in-tests -- the phone's storage and its machines need doubles; everything between them is real.
import {
  homeRequestRef,
  projectHomeOverview,
  type HomeActiveRequest,
} from "@t3tools/client-runtime/home-overview";
import { presentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  derivePendingThreadRequests,
  makeThreadRequestsResolvedAnnouncer,
} from "@t3tools/client-runtime/state/thread-requests";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  v2Projection,
  v2ThreadShell,
} from "../../../../../../packages/client-runtime/src/state/orchestrationV2TestFixtures";

const MAC = EnvironmentId.make("mac");
const time = (minute: number) =>
  DateTime.makeUnsafe(`2026-06-20T00:${String(minute).padStart(2, "0")}:00.000Z`);

const START = {
  projection: v2Projection,
  running: false,
  settled: false,
  finishedAt: 5,
  visitedAt: 5,
};
type Mode = "plan" | "default";
type Thread = typeof START & {
  /** The mode the list still shows while it lags behind the thread. */
  readonly listedMode?: Mode | undefined;
};
/**
 * `refused` reaches the machine and changes nothing, `dropped` never gets there, `lost` gets there
 * without the phone hearing of it, and `silent` is accepted without ever showing.
 */
type Reply = "ok" | "refused" | "dropped" | "lost" | "silent";

const world = vi.hoisted(() => ({
  disk: "{}",
  /** What the machine has, whatever the phone knows of it. */
  thread: null as unknown,
  connected: true,
  log: [] as string[],
  /** How the machine takes the next commands; "ok" once these are used up. */
  replies: [] as Array<string | Promise<string>>,
  publish: () => {},
  send: (_line: string, _apply: (thread: never) => unknown) => Promise.resolve(true),
}));
const machine = () => world.thread as Thread;
const change = (apply: (thread: Thread) => Thread) => {
  world.thread = apply(machine());
  world.publish();
};

world.send = async (line, apply) => {
  if (!world.connected) return false;
  const reply = (await (world.replies.shift() ?? "ok")) as Reply;
  if (reply === "dropped") return false;
  world.log.push(reply === "refused" ? `${line} (refused)` : line);
  if (reply === "ok" || reply === "lost") world.thread = apply(machine() as never);
  if (reply === "lost") world.connected = false;
  world.publish();
  return reply === "ok" || reply === "silent";
};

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
vi.mock("../../../state/composer-attachment-uploads", () => ({}));
vi.mock("../../../state/question-attachment-preparation", () => ({
  appendUnsentQuestionAttachments: () => {},
  moveQuestionAttachmentsToThread: () => true,
  resolveQuestionImagePreparations: () => {},
}));
vi.mock("../../../state/session", () => ({
  environmentSession: {},
  readEnvironmentScope: () => true,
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
  const none = Atom.make([]);
  const command = <I>(
    label: string,
    describeInput: (input: I) => string,
    apply: (thread: Thread, input: I) => Thread,
  ) => ({
    label,
    run: (_: unknown, { environmentId, input }: { environmentId: string; input: I }) =>
      Effect.promise(() =>
        world.send(`${environmentId} ${describeInput(input)}`, ((thread: Thread) =>
          apply(thread, input)) as never),
      ).pipe(Effect.flatMap((ok) => (ok ? Effect.void : Effect.fail("not sent" as const)))),
  });
  return {
    childThreadApprovalsAtom: () => none,
    unconfirmedEnvironmentAtom: () => Atom.map(connectedAtom, (on) => !on),
    environmentThreadDetails: {
      statusAtom: () => Atom.map(connectedAtom, (on) => (on ? "live" : "cached")),
      stateAtom: () => detailAtom,
      pendingRequestsAtom: () => pendingAtom,
    },
    environmentThreadShells: { threadShellAtom: () => shellAtom },
    threadEnvironment: {
      respondToApproval: command<{ requestId: string; decision: string; feedback?: string }>(
        "approval",
        (input) => [input.decision, input.requestId, input.feedback].filter(Boolean).join(" "),
        (thread, { requestId, decision, feedback }) =>
          resolved(thread, requestId, { decision, feedback }),
      ),
      respondToUserInput: command<{ requestId: string; answers: Record<string, unknown> }>(
        "answer",
        (input) => `answer ${input.requestId} ${Object.values(input.answers).join()}`,
        (thread, { requestId, answers }) => resolved(thread, requestId, { answers }),
      ),
      setInteractionMode: command<{ interactionMode: "plan" | "default" }>(
        "mode",
        (input) => `mode ${input.interactionMode}`,
        (thread, { interactionMode }) => inMode(thread, interactionMode),
      ),
      startTurn: command<{
        message: { text: string };
        sourceProposedPlan?: { planId: string };
      }>(
        "turn",
        (input) =>
          input.sourceProposedPlan
            ? `carry out ${input.sourceProposedPlan.planId}`
            : `say ${input.message.text}`,
        (thread, input) => said(thread, input.message.text, input.sourceProposedPlan?.planId),
      ),
      settle: command(
        "settle",
        () => "settle",
        (thread) => ({ ...thread, settled: true }),
      ),
      visit: command<{ visitedAt: string }>(
        "visit",
        () => "visit",
        (thread, input) => ({
          ...thread,
          visitedAt: new Date(input.visitedAt).getUTCMinutes(),
        }),
      ),
      markUnread: command(
        "unread",
        () => "mark unread",
        (thread) => ({
          ...thread,
          visitedAt: thread.finishedAt - 1,
        }),
      ),
    },
  };
});

function request(id: string, kind: "command" | "user_input") {
  return {
    id,
    kind,
    status: "pending",
    createdAt: time(5),
    responseCapability: { type: "live", supportsFeedback: true },
  };
}
const patch = (thread: Thread, projection: object): Thread => ({
  ...thread,
  projection: { ...thread.projection, ...projection } as OrchestrationV2ThreadProjection,
});
const asks = (thread: Thread, id: string, kind: "command" | "user_input") =>
  patch(thread, {
    runtimeRequests: [...thread.projection.runtimeRequests, request(id, kind)],
    turnItems: [
      ...thread.projection.turnItems,
      kind === "command"
        ? { type: "approval_request", requestId: id, prompt: `run ${id}` }
        : {
            type: "user_input_request",
            requestId: id,
            questions: [{ id: "q", header: "Q", question: "Which branch?", options: [] }],
          },
    ],
  });
const resolved = (thread: Thread, id: string, how: object) =>
  patch(thread, {
    runtimeRequests: thread.projection.runtimeRequests.map((item) =>
      item.id === id ? { ...item, status: "resolved", ...how } : item,
    ),
  });
const inMode = (thread: Thread, interactionMode: Mode) =>
  patch(thread, { thread: { ...thread.projection.thread, interactionMode } });
const plans = (thread: Thread, id: string) => ({
  ...patch(inMode(thread, "plan"), {
    plans: [
      ...thread.projection.plans.map((plan) => ({ ...plan, status: "superseded" })),
      { id, kind: "proposed_plan", status: "active", runId: `run ${id}`, markdown: `# ${id}` },
    ],
    messages: [
      ...thread.projection.messages,
      { id: `written ${id}`, role: "assistant", runId: `run ${id}`, text: id },
    ],
  }),
  running: false,
});
const said = (thread: Thread, text: string, planId?: string) => ({
  ...patch(thread, {
    plans: thread.projection.plans.map((plan) =>
      plan.id === planId ? { ...plan, status: "completed" } : plan,
    ),
    messages: [
      ...thread.projection.messages,
      { id: `said ${text}`, role: "user", runId: "later", text },
    ],
  }),
  running: true,
});

// A started app knows nothing until its machine has answered.
const connectedAtom = Atom.make(false).pipe(Atom.keepAlive);
const phoneAtom = Atom.make<Thread>(START).pipe(Atom.keepAlive);
const detailAtom = Atom.map(phoneAtom, ({ projection }) => ({ data: Option.some(projection) }));
const pendingAtom = Atom.map(phoneAtom, ({ projection }) =>
  derivePendingThreadRequests(projection),
);
const shellAtom = Atom.map(phoneAtom, (thread) => {
  const { projection } = thread;
  const pending = projection.runtimeRequests.find((item) => item.status === "pending");
  return presentThreadShell(MAC, {
    ...v2ThreadShell,
    interactionMode: thread.listedMode ?? projection.thread.interactionMode,
    latestRunId: "run" as never,
    activeRunId: thread.running ? ("run" as never) : null,
    status: thread.running ? "running" : "completed",
    pendingRuntimeRequest: pending ?? null,
    hasActionableProposedPlan: projection.plans.some((plan) => plan.status === "active"),
    settledOverride: thread.settled ? "settled" : null,
    latestRunCompletedAt: thread.running ? null : time(thread.finishedAt),
    updatedAt: time(thread.finishedAt),
    lastVisitedAt: time(thread.visitedAt),
  });
});

/** Starts the app on whatever the phone saved. */
async function boot() {
  vi.resetModules();
  const [{ appAtomRegistry: registry }, sends, replies, results, settlement, drafts, answers] =
    await Promise.all([
      import("../../../state/atom-registry"),
      import("./homeRequests"),
      import("./homeReplies"),
      import("./homeResults"),
      import("./homeReplySettlement"),
      import("../../../state/use-composer-drafts"),
      import("../../../state/use-selected-thread-requests"),
    ]);
  const requests = await import("@t3tools/client-runtime/state/thread-requests");
  const announce = requests.makeThreadRequestsResolvedAnnouncer(
    MAC,
    v2ThreadShell.id,
  ) satisfies ReturnType<typeof makeThreadRequestsResolvedAnnouncer>;
  world.publish = () => {
    if (world.connected) {
      announce(machine().projection.runtimeRequests);
      registry.set(phoneAtom, machine());
    }
    registry.set(connectedAtom, world.connected);
  };
  const stop = settlement.watchHomeReplies();
  await drafts.waitForComposerDraftsLoaded();
  world.publish();

  const overview = () =>
    projectHomeOverview({
      threads: replies.withUnfinishedApprovals(
        [registry.get(shellAtom)],
        registry.get(replies.homeUnfinishedApprovalsAtom),
      ),
      rooms: [],
      environments: [{ environmentId: MAC, link: world.connected ? "live" : "offline" }],
      environmentId: null,
      now: "2026-06-20T01:00:00.000Z",
    });
  const card = () => {
    const entry = overview().waiting[0];
    if (!entry) return null;
    const asked =
      registry.get(sends.homeSendingAtom).get(entry.key) ??
      registry.get(sends.homeRequestsOf([entry])).get(entry.key)!.requests[0]!;
    return { entry, asked };
  };
  const shown = card();
  const uncover = shown
    ? registry.subscribe(sends.homeRequestsOf([shown.entry]), () => {})
    : () => {};
  const offline = () => (world.connected ? "" : ", offline");
  return {
    registry,
    sends,
    results,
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
      const kept = registry
        .get(replies.homeRepliesAtom)
        .flatMap((reply) => (reply.approval ? [] : [`reply: ${reply.text}`]));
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
    closeSheet: () => sends.showHomeReply(null),
    /** Another screen over Home, which then follows no thread for its cards. */
    cover: () => uncover(),
    async kill() {
      await drafts.flushComposerDrafts();
      stop();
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
  world.connected = true;
  world.log = [];
  world.replies = [];
  app = await boot();
}

const connection = (on: boolean) => {
  world.connected = on;
  world.publish();
};

interface Action {
  readonly start: (thread: Thread) => Thread;
  /** Typed into the reply sheet before it is sent. */
  readonly text?: string;
  readonly press: (shown: Card) => Promise<unknown> | null;
  /** Another client deals with it, and the thread asks for the next thing. */
  readonly elsewhere: (thread: Thread) => Thread;
  readonly next: (thread: Thread) => Thread;
  /** Commands that go out when all is well. */
  readonly sends: ReadonlyArray<string>;
}

type Asked<K extends HomeActiveRequest["kind"]> = Extract<HomeActiveRequest, { kind: K }>;

const ACTIONS = {
  approve: {
    start: (thread) => asks(thread, "a1", "command"),
    press: ({ entry, asked }) =>
      app.sends.decideHomeRequest(entry, asked as Asked<"approval">, "accept"),
    elsewhere: (thread) => resolved(thread, "a1", { decision: "decline" }),
    next: (thread) => asks(thread, "a2", "command"),
    sends: ["mac accept a1"],
  },
  decline: {
    start: (thread) => asks(thread, "a1", "command"),
    text: "words",
    press: ({ entry, asked }) =>
      app.sends.decideHomeRequest(entry, asked as Asked<"approval">, "decline", "words"),
    elsewhere: (thread) => resolved(thread, "a1", { decision: "accept" }),
    next: (thread) => asks(thread, "a2", "command"),
    sends: ["mac decline a1 words"],
  },
  answer: {
    start: (thread) => asks(thread, "q1", "user_input"),
    text: "words",
    press: ({ entry, asked }) => app.sends.answerHomeQuestions(entry, asked as Asked<"question">),
    elsewhere: (thread) => resolved(thread, "q1", { answers: { q: "other words" } }),
    next: (thread) => asks(thread, "q2", "user_input"),
    sends: ["mac answer q1 words"],
  },
  "approve plan": {
    start: (thread) => plans(thread, "p1"),
    press: ({ entry, asked }) => app.sends.approveHomePlan(entry, asked as Asked<"plan">),
    elsewhere: (thread) => said(inMode(thread, "default"), "go", "p1"),
    next: (thread) => plans(thread, "p2"),
    sends: ["mac mode default", "mac carry out p1"],
  },
  "reply to plan": {
    start: (thread) => plans(thread, "p1"),
    text: "words",
    press: ({ entry, asked }) => app.sends.replyToHomePlan(entry, asked as Asked<"plan">, "words"),
    elsewhere: (thread) => said(inMode(thread, "default"), "go", "p1"),
    next: (thread) => plans(thread, "p2"),
    sends: ["mac say words"],
  },
  "put plan away": {
    start: (thread) => plans(thread, "p1"),
    press: ({ entry, asked }) =>
      app.sends.putHomePlanAway(entry, asked as Asked<"plan">, async ({ environmentId, id }) => {
        const { threadEnvironment } = await import("../../../state/threads");
        const result = await app.sends.run(threadEnvironment.settle, {
          environmentId,
          input: { threadId: id },
        });
        return result._tag === "Success";
      }),
    elsewhere: (thread) => said(inMode(thread, "default"), "go", "p1"),
    next: (thread) => plans(thread, "p2"),
    sends: ["mac settle"],
  },
  "put result away": {
    start: (thread) => ({ ...thread, visitedAt: 4 }),
    press: ({ entry }) => app.results.putHomeResultAway(entry as never),
    elsewhere: (thread) => ({ ...thread, visitedAt: 5 }),
    next: (thread) => ({ ...thread, finishedAt: 9 }),
    sends: ["mac visit"],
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
    "approve plan": [["mac mode default", "mac carry out p1"], "nothing", "nowhere"],
    "reply to plan": [["mac say words"], "nothing", "nowhere"],
    "put plan away": [["mac settle"], "nothing", "nowhere"],
    "put result away": [["mac visit"], "nothing", "nowhere"],
  },
  "was not connected when it was pressed": {
    approve: [[], "a1 asks", "nowhere"],
    decline: [[], "a1 asks", "reply: words"],
    answer: [[], "q1 asks", "reply: words"],
    "approve plan": [[], "p1 asks", "nowhere"],
    "reply to plan": [[], "p1 asks", "reply: words"],
    "put plan away": [[], "p1 asks", "nowhere"],
    "put result away": [[], "result there", "nowhere"],
  },
  "is refused by the machine": {
    approve: [["mac accept a1 (refused)"], "a1 failed", "nowhere"],
    decline: [["mac decline a1 words (refused)"], "a1 failed", "reply: words"],
    answer: [["mac answer q1 words (refused)"], "q1 failed", "reply: words"],
    "approve plan": [
      ["mac mode default", "mac carry out p1 (refused)", "mac mode plan"],
      "p1 failed",
      "nowhere",
    ],
    "reply to plan": [["mac say words (refused)"], "p1 failed", "reply: words"],
    "put plan away": [["mac settle (refused)"], "p1 failed", "nowhere"],
    "put result away": [["mac visit (refused)"], "result there", "nowhere"],
  },
  "was dealt with elsewhere before": {
    approve: [[], "nothing", "nowhere"],
    decline: [[], "nothing", "chat: words"],
    answer: [[], "nothing", "chat: words"],
    "approve plan": [[], "nothing", "nowhere"],
    "reply to plan": [[], "nothing", "chat: words"],
    "put plan away": [[], "nothing", "nowhere"],
    "put result away": [["mac visit"], "nothing", "nowhere"],
  },
  "is dealt with elsewhere on its way": {
    approve: [["mac accept a1 (refused)"], "nothing", "nowhere"],
    decline: [["mac decline a1 words (refused)"], "nothing", "chat: words"],
    answer: [["mac answer q1 words (refused)"], "nothing", "chat: words"],
    "approve plan": [["mac mode default", "mac carry out p1 (refused)"], "nothing", "nowhere"],
    "reply to plan": [["mac say words (refused)"], "nothing", "chat: words"],
    "put plan away": [["mac settle (refused)"], "nothing", "nowhere"],
    "put result away": [["mac visit (refused)"], "nothing", "nowhere"],
  },
  "belongs to a request the next one replaced": {
    approve: [[], "a2 asks", "nowhere"],
    decline: [[], "a2 asks", "chat: words"],
    answer: [[], "q2 asks", "chat: words"],
    "approve plan": [[], "p2 asks", "nowhere"],
    "reply to plan": [[], "p2 asks", "chat: words"],
    "put plan away": [[], "p2 asks", "nowhere"],
    "put result away": [["mac visit"], "result there", "nowhere"],
  },
  "comes after another client switched the mode": {
    approve: [["mac accept a1"], "nothing", "nowhere"],
    decline: [["mac decline a1 words"], "nothing", "nowhere"],
    answer: [["mac answer q1 words"], "nothing", "nowhere"],
    "approve plan": [[], "nothing", "nowhere"],
    "reply to plan": [[], "nothing", "chat: words"],
    "put plan away": [[], "nothing", "nowhere"],
    "put result away": [["mac visit"], "nothing", "nowhere"],
  },
  "loses the connection before it arrives": {
    approve: [[], "a1 failed", "nowhere"],
    decline: [[], "a1 failed", "reply: words"],
    answer: [[], "q1 failed", "reply: words"],
    "approve plan": [["mac mode default", "mac mode plan"], "p1 failed", "nowhere"],
    "reply to plan": [[], "p1 failed", "reply: words"],
    "put plan away": [[], "p1 failed", "nowhere"],
    "put result away": [[], "result there", "nowhere"],
  },
  "arrives, but the connection is lost before the phone knows": {
    approve: [["mac accept a1"], "nothing", "nowhere"],
    decline: [["mac decline a1 words"], "nothing", "nowhere"],
    answer: [["mac answer q1 words"], "nothing", "nowhere"],
    "approve plan": [["mac mode default", "mac carry out p1"], "nothing", "nowhere"],
    "reply to plan": [["mac say words"], "nothing", "nowhere"],
    "put plan away": [["mac settle"], "nothing", "nowhere"],
    "put result away": [["mac visit"], "nothing", "nowhere"],
  },
  "goes out while the sheet gets more text and closes": {
    approve: [["mac accept a1"], "nothing", "nowhere"],
    decline: [["mac decline a1 words"], "nothing", "chat: and more"],
    answer: [["mac answer q1 words"], "nothing", "chat: and more"],
    "approve plan": [["mac mode default", "mac carry out p1"], "nothing", "nowhere"],
    "reply to plan": [["mac say words"], "nothing", "chat: and more"],
    "put plan away": [["mac settle"], "nothing", "nowhere"],
    "put result away": [["mac visit"], "nothing", "nowhere"],
  },
  "fails while another screen covers Home": {
    approve: [["mac accept a1 (refused)"], "a1 failed", "nowhere"],
    decline: [["mac decline a1 words (refused)"], "a1 failed", "reply: words"],
    answer: [["mac answer q1 words (refused)"], "q1 failed", "reply: words"],
    "approve plan": [
      ["mac mode default", "mac carry out p1 (refused)", "mac mode plan"],
      "p1 failed",
      "nowhere",
    ],
    "reply to plan": [["mac say words (refused)"], "p1 failed", "reply: words"],
    "put plan away": [["mac settle (refused)"], "p1 failed", "nowhere"],
    "put result away": [["mac visit (refused)"], "result there", "nowhere"],
  },
  "is on its way when the system ends the app in the background": {
    approve: [[], "a1 asks", "nowhere"],
    decline: [[], "a1 asks", "reply: words"],
    answer: [[], "q1 asks", "reply: words"],
    "approve plan": [["mac mode default", "mac mode plan"], "p1 asks", "nowhere"],
    "reply to plan": [[], "p1 asks", "reply: words"],
    "put plan away": [[], "p1 asks", "nowhere"],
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
/** Presses, and holds the last command on its way until told how the machine takes it. */
const pressAndHold = async (action: Action, shown: Card) => {
  let land = (_reply: Reply) => {};
  const held = new Promise<string>((resolve) => {
    land = resolve;
  });
  world.replies = [...action.sends.slice(1).map(() => "ok"), held];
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
    expect(app.text()).toBe(action.text ? "reply: words" : "nowhere");
    await action.press(shown);
    app.closeSheet();
  },
  "is dealt with elsewhere on its way": async (action) => {
    const shown = await begin(action);
    const { land, done } = await pressAndHold(action, shown);
    change(action.elsewhere);
    land("refused");
    await done;
    app.closeSheet();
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
    const other = interactionMode === "plan" ? "default" : "plan";
    change((thread) => ({ ...inMode(thread, other), listedMode: interactionMode }));
    await action.press(shown);
    change((thread) => ({ ...thread, listedMode: undefined }));
    app.closeSheet();
  },
  "loses the connection before it arrives": async (action) => {
    const shown = await begin(action);
    const { land, done } = await pressAndHold(action, shown);
    connection(false);
    land("dropped");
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
      await becomes([[...sent, ...action.sends], "nothing", "nowhere"]);
    });
  },
);

it("asks again when an accepted answer never shows on its machine", async () => {
  const shown = await begin(ACTIONS.approve);
  vi.useFakeTimers();
  world.replies = ["silent"];
  await ACTIONS.approve.press(shown);
  expect(app.page()).toBe("a1 sending");
  await vi.advanceTimersByTimeAsync(15_000);
  expect(app.page()).toBe("a1 failed");
});

it("takes another answer when the plan waits again after a reply", async () => {
  const shown = await begin(ACTIONS["reply to plan"]);
  await ACTIONS["reply to plan"].press(shown);
  await becomes([["mac say words"], "nothing", "nowhere"]);
  change((thread) => ({ ...thread, running: false }));
  await vi.waitFor(() => expect(app.page()).toBe("p1 asks"));
  await ACTIONS["approve plan"].press(app.card()!);
  await becomes([["mac say words", "mac mode default", "mac carry out p1"], "nothing", "nowhere"]);
});

it("shows a result again once it is unread, here or anywhere", async () => {
  await begin(ACTIONS["put result away"]);
  const entry = app.result();
  await app.results.putHomeResultAway(entry);
  await becomes([["mac visit"], "nothing", "nowhere"]);
  expect(await app.results.bringHomeResultBack(entry)).toBe(true);
  await becomes([["mac visit", "mac mark unread"], "result there", "nowhere"]);
});

it("never sends a reply out of plan mode, even when an approval could not be taken back", async () => {
  const shown = await begin(ACTIONS["reply to plan"]);
  world.replies = ["ok", "refused", "refused"];
  await ACTIONS["approve plan"].press(shown);
  const tried = ["mac mode default", "mac carry out p1 (refused)", "mac mode plan (refused)"];
  await becomes([tried, "p1 failed", "reply: words"]);
  await ACTIONS["reply to plan"].press(shown);
  await becomes([[...tried, "mac mode plan", "mac say words"], "nothing", "nowhere"]);
});

it("keeps what is typed when the answer is changed or replaced in the conversation", async () => {
  await begin(ACTIONS.answer);
  app.closeSheet();
  app.typeInConversation("better words");
  expect(app.text()).toBe("reply: better words");
  change(ACTIONS.answer.elsewhere);
  expect(app.text()).toBe("chat: better words");
});

it("moves typed text to the conversation once when the agent stops asking", async () => {
  await begin(ACTIONS.answer);
  app.closeSheet();
  change((thread) => resolved(thread, "q1", {}));
  expect(app.text()).toBe("chat: words");
});
