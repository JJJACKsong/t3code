/**
 * Made-up machines, conversations, tasks and a room for looking at the Android phone pages. Every
 * reply is scripted and every name is invented: nothing here reads a real machine or account.
 */
import type { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ProviderInteractionMode } from "@t3tools/contracts/providerPolicy";
import type { RoomHandle } from "@t3tools/contracts/room";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { pullRequestDetail } from "../metrics/core/fixture.ts";
import { serveFakeGitHub } from "../metrics/core/forge.ts";
import { startEnvironment, type EvalEnvironment } from "../mobile-behavior/environment.ts";
import type { PlayStep } from "../mobile-behavior/fake-fx.ts";
import { run } from "../scenarios/shell.ts";

const tool = (
  id: string,
  title: string,
  kind: "execute" | "read" | "edit" | "search",
  rawInput: object,
  output?: string,
): ReadonlyArray<PlayStep> => [
  {
    update: {
      sessionUpdate: "tool_call",
      toolCallId: id,
      title,
      kind,
      status: "in_progress",
      rawInput,
    },
  },
  ...(output === undefined
    ? []
    : [
        {
          update: {
            sessionUpdate: "tool_call_update",
            toolCallId: id,
            status: "completed",
            content: [{ type: "content", content: { type: "text", text: output } }],
          },
        },
      ]),
];

const todos = (statuses: ReadonlyArray<"completed" | "in_progress" | "pending">): PlayStep => ({
  update: {
    sessionUpdate: "plan",
    entries: ["找出断线的地方", "每 5 MB 存一次进度", "重开后接着导", "补测试"].map(
      (content, index) => ({ content, priority: "medium", status: statuses[index] }),
    ),
  },
});

const approval = (command: string): PlayStep => ({
  request: {
    method: "session/request_permission",
    params: {
      toolCall: {
        toolCallId: `ask-${command}`,
        title: command,
        kind: "execute",
        status: "pending",
        rawInput: { command },
      },
      options: [
        { optionId: "once", name: "Allow once", kind: "allow_once" },
        { optionId: "always", name: "Allow always", kind: "allow_always" },
        { optionId: "reject", name: "Reject", kind: "reject_once" },
      ],
    },
  },
});

const PLAN = `# 导入断线后接着来

现在断一次就从头导。改成每 5 MB 记一次位置，重开后从记下的位置继续。

## 步骤

1. 导入时把位置写进 \`resume.json\`
2. 打开应用时看有没有没导完的，有就接着导
3. 文件变过就重新导，并说明原因

## 不做

- 不改文件格式
- 不加后台导入
`;

const ANSWER = `改好了，断线后会从上次记下的位置继续。

- 每导完 5 MB 记一次位置
- 重开应用时自动接着导
- 文件变过就从头来，页面上会写明

| 文件大小 | 以前重来 | 现在重来 |
| --- | ---: | ---: |
| 50 MB | 50 MB | 4 MB |
| 300 MB | 300 MB | 5 MB |

\`\`\`ts
export async function resume(file: ImportFile) {
  const saved = await readPosition(file.id);
  if (saved?.hash !== file.hash) return start(file, 0);
  return start(file, saved.offset);
}
\`\`\`

测试都过了，可以合。`;

const PLAYS: Readonly<Record<string, ReadonlyArray<PlayStep>>> = {
  断线后接着导: [
    todos(["completed", "in_progress", "pending", "pending"]),
    { say: "先看导入现在是怎么存进度的。" },
    ...tool("r1", "src/module1.ts", "read", { path: "src/module1.ts" }, "export function helper()"),
    ...tool("r2", "position", "search", { query: "position" }, "src/module1.ts:12"),
    ...tool("c1", "pnpm test import", "execute", { command: "pnpm test import" }, "12 passed"),
    { say: "进度只写在内存里，所以一断就没了。我改成每 5 MB 存一次。" },
    ...tool("c2", "pnpm test import --watch", "execute", { command: "pnpm test import --watch" }),
    { hold: true },
  ],
  清理旧的导出文件: [
    { say: "旧的导出文件一共 214 个，确认之后就删。" },
    approval("rm -rf build/exports/2025-* && pnpm build:exports --clean"),
  ],
  进度存在哪里: [
    { say: "两种都能做，差别在换手机之后还能不能接着导。" },
    {
      request: {
        method: "elicitation/create",
        params: {
          mode: "form",
          message: "进度存在哪里？",
          requestedSchema: {
            type: "object",
            properties: {
              place: {
                type: "string",
                title: "位置",
                description: "进度存在哪里？",
                oneOf: [
                  { const: "local", title: "只存在这台设备上" },
                  { const: "server", title: "存在服务端，换设备也能接着导，但是要多一次登录" },
                ],
              },
              every: {
                type: "string",
                title: "多久存一次",
                description: "多久存一次进度？",
                enum: ["每 1 MB", "每 5 MB", "每 20 MB"],
              },
            },
            required: ["place", "every"],
          },
        },
      },
    },
  ],
  给导入写个方案: [
    { say: "看完了，方案在下面。" },
    {
      update: {
        sessionUpdate: "plan_update",
        plan: { type: "markdown", planId: "resume", content: PLAN },
      },
    },
  ],
  把断线续传做完: [
    ...tool("e1", "src/module1.ts", "read", { path: "src/module1.ts" }, "export function helper()"),
    {
      write: {
        path: "src/import/resume.ts",
        text: "export const SAVE_EVERY = 5 * 1024 * 1024;\n\nexport function resume(offset: number) {\n  return Math.floor(offset / SAVE_EVERY) * SAVE_EVERY;\n}\n",
      },
    },
    { write: { path: "README.md", text: "# 示例项目\n\n导入断线后会接着来。\n" } },
    ...tool("e2", "pnpm test", "execute", { command: "pnpm test" }, "48 passed"),
    { say: ANSWER },
  ],
  深色下的图表: [{ say: "数字改成了跟着主题走的颜色，深色下能看清了。" }],
  每周摘要: [{ say: "摘要改成每周一早上发，没有新内容就不发。" }],
  升级依赖: [{ fail: "连不上包管理服务，三次都超时了。" }],
  看一下导入这一块: [{ say: "我负责导入：先把进度存下来，再处理重开。" }],
  进度现在能存了吗: [{ say: "能存了，每 5 MB 记一次。重开后接着导还差一步，我接着做。" }],
  看一下测试: [
    { say: "我负责测试，要先跑一次完整的导入。" },
    approval("pnpm test:import --large-file"),
  ],
};

/** No real agent may start: the server would otherwise look for one to write titles with. */
const REAL_PROVIDERS_OFF = Object.fromEntries(
  ["codex", "claudeAgent", "cursor", "muse", "pi", "opencode", "antigravity", "grok", "kiro"].map(
    (driver) => [driver, { driver, enabled: false }],
  ),
);

const machine = (label: string, kind: string) => ({
  T3CODE_ENVIRONMENT_LABEL: label,
  T3CODE_ENVIRONMENT_MACHINE_KIND: kind,
  T3CODE_AUTO_BOOTSTRAP_PROJECT_FROM_CWD: "0",
  T3CODE_TELEMETRY_ENABLED: "0",
});

const say = Effect.fn("phonePages.say")(function* (
  env: EvalEnvironment,
  title: string,
  prompt: string,
  project: ProjectId = env.projectId,
) {
  const threadId = yield* env.create(title, prompt, project);
  yield* env.settled(threadId);
  return threadId;
});

const waiting = Effect.fn("phonePages.waiting")(function* (
  env: EvalEnvironment,
  title: string,
  prompt: string,
  interactionMode: ProviderInteractionMode = "default",
) {
  const threadId = yield* env.create(title, prompt, env.projectId, {
    runtimeMode: "approval-required",
    interactionMode,
  });
  yield* env.waitForPendingInput(threadId);
  return threadId;
});

const seedTasks = Effect.fn("phonePages.seedTasks")(function* (
  env: EvalEnvironment,
  threads: { readonly running: ThreadId; readonly done: ThreadId },
) {
  const add = (
    title: string,
    extra: { readonly description?: string; readonly nextStep?: string } = {},
  ) =>
    env.client["taskboard.create"]({ title, repo: "示例项目", projectId: env.projectId, ...extra });
  const claimed = yield* add("导入断线后接着来", {
    description: "断线后不要从头导。每 5 MB 记一次位置，重开后从那里继续。",
    nextStep: "重开应用后自动接着导",
  });
  yield* env.client["taskboard.claim"]({
    id: claimed.task.id,
    threadId: threads.running,
    threadTitle: "导入断线后接着来",
    envId: env.environmentId,
  });
  yield* env.client["taskboard.note"]({
    id: claimed.task.id,
    actor: "agent",
    threadId: threads.running,
    message: "找到原因了：进度只写在内存里。",
  });
  yield* add("搜索支持拼音首字母", { nextStep: "先列出常用的联系人名字" });
  yield* add(
    "导出之前先预览每一页会怎么分，尤其是带很长表格和脚注的那几页，免得打印出来才发现断在中间",
  );
  yield* add("周报换成新的配色");
  const parked = yield* add("支持手写签名");
  yield* env.client["taskboard.park"]({ id: parked.task.id, reason: "等设计稿" });
  const closed = yield* add("深色下的图表看不清");
  yield* env.client["taskboard.close"]({
    id: closed.task.id,
    summary: "数字改成跟着主题走的颜色。",
    threadId: threads.done,
  });
  return claimed.task.id;
});

const seedRoom = Effect.fn("phonePages.seedRoom")(function* (env: EvalEnvironment) {
  const lead = yield* say(env, "导入小组", "深色下的图表");
  const created = yield* env.client["projectRoom.create"]({
    threadId: lead,
    title: "导入小组",
    leadHandle: "组长" as RoomHandle,
    whiteboard: "目标：断线后接着导。\n\n- 存进度：导入\n- 跑大文件：测试",
  });
  const roomId = created.room.id;
  // A seat that only reads has to ask for everything and stay in plan mode.
  const reader = yield* env.create("导入进度", "看一下导入这一块", env.projectId, {
    runtimeMode: "approval-required",
    interactionMode: "plan",
  });
  yield* env.settled(reader);
  const tester = yield* waiting(env, "大文件测试", "看一下测试", "plan");
  for (const [handle, threadId] of [
    ["导入", reader],
    ["测试", tester],
  ] as const) {
    yield* env.client["projectRoom.addSeat"]({
      roomId,
      handle: handle as RoomHandle,
      name: handle,
      threadId,
      workspaceMode: "read_only",
    });
  }
  yield* env.client["projectRoom.postMessage"]({
    roomId,
    text: "先把断线续传做完，测试用 300 MB 的文件跑一遍。",
  });
  yield* env.client["projectRoom.postMessage"]({
    roomId,
    text: "@导入 进度现在能存了吗？",
    toHandles: ["导入" as RoomHandle],
  });
  return roomId;
});

/** The first machine: every kind of conversation, tasks, a room, and a project with pull requests. */
const startMain = Effect.fn("phonePages.startMain")(function* (baseDir: string, host: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const forge = yield* serveFakeGitHub({
    detail: { ...pullRequestDetail(), comments: ["存进度的间隔能不能改成可以设置的？"] },
    settledChecks: true,
    titles: {
      1: "导入断线后接着来",
      2: "周报的图表跟着主题换颜色",
      3: "搜索支持拼音首字母，并且把最近打开过的排在前面，找不到时说明搜过哪些地方",
      4: "导出之前先预览分页",
      5: "升级依赖",
    },
  });
  const env = yield* startEnvironment({
    baseDir: path.join(baseDir, "main"),
    deviceHost: host,
    projectTitle: "示例项目",
    agentName: "小助手",
    plays: PLAYS,
    providerInstances: REAL_PROVIDERS_OFF,
    prepareWorkspace: Effect.fn("phonePages.prepareWorkspace")(
      function* (workspace: string) {
        yield* fs.makeDirectory(path.join(workspace, "src"), { recursive: true });
        for (let index = 0; index < 12; index++) {
          yield* fs.writeFileString(
            path.join(workspace, `src/module${index}.ts`),
            `export function helper${index}(input: ReadonlyArray<number>) {\n  return input.map((entry) => entry * ${index});\n}\n`,
          );
        }
        yield* run("git", ["branch", "-M", "main"], { cwd: workspace });
        yield* run("git", ["add", "."], { cwd: workspace });
        yield* run(
          "git",
          ["-c", "user.email=bench@t3.codes", "-c", "user.name=bench", "commit", "-qm", "模块"],
          { cwd: workspace },
        );
        yield* forge.setupProject(workspace);
      },
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
    ),
    serverEnv: {
      ...machine("书桌电脑", "desktop"),
      ...forge.env,
      NODE_OPTIONS: `--import=${path.join(import.meta.dirname, "fake-issues.ts")}`,
    },
  });
  const site = path.join(baseDir, "main/workspace/小网站");
  yield* fs.makeDirectory(site, { recursive: true });
  const siteProject = yield* env.createProject("小网站", site);

  const archived = yield* say(env, "去年的导出脚本", "每周摘要", siteProject);
  yield* env.archive(archived);
  const done = yield* say(env, "把断线续传做完", "把断线续传做完");
  yield* say(env, "深色下的图表看不清", "深色下的图表");
  yield* say(
    env,
    "每周摘要没有新内容的时候也发了一封空的，改成没有新内容就不发，并且说明上一次是什么时候发的",
    "每周摘要",
    siteProject,
  );
  yield* env.create("升级依赖", "升级依赖", siteProject);
  const plan = yield* env.create("给导入写个方案", "给导入写个方案", env.projectId, {
    interactionMode: "plan",
  });
  yield* env.settled(plan);
  const question = yield* waiting(env, "进度存在哪里", "进度存在哪里");
  const approve = yield* waiting(env, "清理旧的导出文件", "清理旧的导出文件");
  const running = yield* env.create("导入断线后接着来", "断线后接着导");
  const taskId = yield* seedTasks(env, { running, done });
  const roomId = yield* seedRoom(env);
  return { env, threads: { done, plan, question, approve, running }, taskId, roomId };
});

const startSecond = Effect.fn("phonePages.startSecond")(function* (baseDir: string, host: string) {
  const path = yield* Path.Path;
  const env = yield* startEnvironment({
    baseDir: path.join(baseDir, "second"),
    deviceHost: host,
    projectTitle: "照片整理",
    agentName: "小助手",
    plays: PLAYS,
    providerInstances: REAL_PROVIDERS_OFF,
    serverEnv: machine("客厅小主机", "server"),
  });
  const thread = yield* say(env, "按日期分相册", "每周摘要");
  yield* waiting(env, "删掉重复的照片", "清理旧的导出文件");
  yield* env.client["taskboard.create"]({ title: "重复的照片先放进待删", repo: "照片整理" });
  return { env, thread };
});

const startEmpty = Effect.fn("phonePages.startEmpty")(function* (baseDir: string, host: string) {
  const path = yield* Path.Path;
  return yield* startEnvironment({
    baseDir: path.join(baseDir, "empty"),
    deviceHost: host,
    projectTitle: "新项目",
    agentName: "小助手",
    providerInstances: REAL_PROVIDERS_OFF,
    serverEnv: machine("新电脑", "laptop"),
  });
});

export const fixtures = { startMain, startSecond, startEmpty };
export type MainFixture = Effect.Success<ReturnType<typeof startMain>>;
