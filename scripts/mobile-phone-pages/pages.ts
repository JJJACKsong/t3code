/** Which pages are photographed, and how a user gets to each one. Labels are the Chinese ones. */
import type { MainFixture } from "./fixture.ts";

export type Step =
  /** An app link, without the scheme. */
  | { readonly link: string }
  /** The first element on screen whose text or label is this, or starts with it. */
  | { readonly tap: string; readonly starts?: boolean; readonly nth?: number }
  | { readonly scroll: "down" | "up" }
  | { readonly back: true };

export interface Page {
  readonly file: string;
  readonly title: string;
  readonly steps: ReadonlyArray<Step>;
  /** What the page leaves open that Back closes before the next one. */
  readonly closes?: number;
  /** Also photographed on an unfolded device. */
  readonly unfolded?: boolean;
}

const TAB = { now: "现在", chats: "聊天", tasks: "任务" } as const;
export const TAB_LABELS: ReadonlyArray<string> = Object.values(TAB);

const more = (label: string): ReadonlyArray<Step> => [
  { tap: TAB.now },
  { tap: "更多" },
  { tap: label },
];

export function phonePages(main: MainFixture): ReadonlyArray<Page> {
  const environment = main.env.environmentId;
  const project = main.env.projectId;
  const thread = (id: string, part = "") => ({ link: `threads/${environment}/${id}${part}` });
  const { threads } = main;
  const repository = encodeURIComponent("bench/project");
  return [
    { file: "now", title: "现在", steps: [{ tap: TAB.now }], unfolded: true },
    { file: "now-2", title: "现在，往下滚", steps: [{ tap: TAB.now }, { scroll: "down" }] },
    { file: "chats", title: "聊天", steps: [{ tap: TAB.chats }], unfolded: true },
    { file: "chats-2", title: "聊天，往下滚", steps: [{ tap: TAB.chats }, { scroll: "down" }] },
    { file: "tasks", title: "任务", steps: [{ tap: TAB.tasks }], unfolded: true },
    {
      file: "task-detail",
      title: "任务详情",
      steps: [{ link: `board?environmentId=${environment}&taskId=${main.taskId}` }],
      closes: 1,
      unfolded: true,
    },
    { file: "more", title: "更多", steps: [{ tap: TAB.now }, { tap: "更多" }], closes: 1 },
    { file: "filter", title: "筛选", steps: more("筛选"), closes: 1 },
    { file: "folders", title: "项目文件夹", steps: more("项目文件夹"), closes: 1 },
    {
      file: "thread-running",
      title: "对话，在跑",
      steps: [thread(threads.running)],
      unfolded: true,
    },
    { file: "thread-approval", title: "对话，等批准", steps: [thread(threads.approve)] },
    { file: "thread-question", title: "对话，问题", steps: [thread(threads.question)] },
    { file: "thread-plan", title: "对话，方案", steps: [thread(threads.plan)] },
    { file: "thread-done", title: "对话，做完能合", steps: [thread(threads.done)], unfolded: true },
    {
      file: "thread-done-up",
      title: "对话，做完后往上翻",
      steps: [thread(threads.done), { scroll: "up" }],
    },
    {
      file: "thread-menu",
      title: "对话，右上角菜单",
      steps: [thread(threads.done), { tap: "更多选项" }],
      closes: 1,
    },
    { file: "changes", title: "改动", steps: [thread(threads.done, "/review")] },
    { file: "files", title: "文件", steps: [thread(threads.done, "/files")] },
    { file: "file", title: "看一个文件", steps: [thread(threads.done, "/files/src/module1.ts")] },
    { file: "terminal", title: "终端", steps: [thread(threads.done, "/terminal")] },
    { file: "git", title: "Git 弹层", steps: [thread(threads.done, "/git")], closes: 1 },
    { file: "git-commit", title: "提交", steps: [thread(threads.done, "/git/commit")], closes: 1 },
    { file: "analytics", title: "对话用量", steps: [thread(threads.done, "/analytics")] },
    { file: "new", title: "新活", steps: [{ link: "new" }], unfolded: true },
    { file: "add-project", title: "添加项目", steps: [{ link: "new/add-project" }] },
    {
      file: "room",
      title: "群聊",
      steps: [{ link: `rooms/${environment}/${main.roomId}` }],
      unfolded: true,
    },
    { file: "prs", title: "PR 列表", steps: more("PR"), unfolded: true },
    {
      file: "pr",
      title: "PR 详情",
      steps: [{ link: `pull-requests/${environment}/${project}/${repository}/1` }],
      unfolded: true,
    },
    {
      file: "pr-2",
      title: "PR 详情，往下滚",
      steps: [
        { link: `pull-requests/${environment}/${project}/${repository}/1` },
        { scroll: "down" },
      ],
    },
    { file: "issues", title: "Issue 列表", steps: more("Issue") },
    {
      file: "issue",
      title: "Issue 详情",
      steps: [{ link: `issues/${environment}/${project}/github/${repository}/42?host=bench.test` }],
    },
    { file: "usage", title: "用量", steps: more("用量") },
    { file: "settings", title: "设置", steps: more("设置"), unfolded: true },
    { file: "settings-2", title: "设置，往下滚", steps: [...more("设置"), { scroll: "down" }] },
    ...(
      [
        ["environments", "设置：环境"],
        ["appearance", "设置：外观"],
        ["notifications", "设置：通知"],
        ["thread-preferences", "设置：对话"],
        ["thread-rows", "设置：对话行"],
        ["agent-behavior", "设置：助手怎么做事"],
        ["provider-accounts", "设置：助手账号"],
        ["scheduled-tasks", "设置：定时任务"],
        ["source-control", "设置：代码托管"],
        ["worktrees", "设置：工作树"],
        ["voice", "设置：语音"],
        ["language", "设置：语言"],
        ["tools", "设置：工具"],
        ["maintenance", "设置：维护"],
        ["diagnostics", "设置：诊断"],
        ["about", "设置：关于"],
      ] as const
    ).map(([path, title]) => ({
      file: `settings-${path}`,
      title,
      steps: [{ link: `settings/${path}` }],
    })),
    { file: "archive", title: "归档", steps: [{ link: "settings/archive" }] },
    { file: "machines", title: "机器", steps: [{ link: "machines" }] },
    {
      file: "connections-new",
      title: "连接一台机器",
      steps: [{ link: "connections/new" }],
      closes: 1,
    },
    { file: "not-found", title: "找不到页面", steps: [{ link: "nowhere/at/all" }] },
  ];
}

export const offlinePages = (
  main: MainFixture,
  second: { readonly environmentId: string; readonly thread: string },
): ReadonlyArray<Page> => {
  const names = ["now", "chats", "tasks", "thread-done", "prs", "machines"];
  return [
    ...phonePages(main)
      .filter((page) => names.includes(page.file))
      .map((page) => ({ ...page, file: `offline-${page.file}`, title: `断线：${page.title}` })),
    {
      file: "offline-thread-second",
      title: "断线：连不上的那台上的对话",
      steps: [{ link: `threads/${second.environmentId}/${second.thread}` }],
    },
  ];
};

export const emptyPages: ReadonlyArray<Page> = [
  { file: "empty-now", title: "空白：现在", steps: [{ tap: TAB.now }] },
  { file: "empty-chats", title: "空白：聊天", steps: [{ tap: TAB.chats }] },
  { file: "empty-tasks", title: "空白：任务", steps: [{ tap: TAB.tasks }] },
  { file: "empty-prs", title: "空白：PR", steps: more("PR") },
  { file: "empty-issues", title: "空白：Issue", steps: more("Issue") },
  { file: "empty-archive", title: "空白：归档", steps: [{ link: "settings/archive" }] },
];
